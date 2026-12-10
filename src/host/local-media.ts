import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import type { LocalMediaProbe, WallpaperInfo } from '../shared/types.js';
import { localMediaFileUrl } from '../shared/routes.js';
import { probeMp4HasAudio } from './mp4-audio-probe.js';

// 本地媒体来源（只引用、不复制）：扫描用户指定的一条绝对路径（文件或文件夹，只扫一层），
// 产出与 workshop 壁纸同构的 WallpaperInfo；id = 规范化路径哈希，路由只按 id 查映射表。

/** 扩展名白名单 → 壁纸类型。必须与 routes.ts 的 MIME 表对齐，否则浏览器拿到 octet-stream 不渲染。 */
export const MEDIA_EXT_KIND: Readonly<Record<string, 'image' | 'video'>> = {
  '.jpg': 'image', '.jpeg': 'image', '.png': 'image', '.webp': 'image', '.gif': 'image', '.avif': 'image',
  '.mp4': 'video', '.webm': 'video', '.mov': 'video', '.m4v': 'video', '.ogv': 'video',
};

interface LocalMediaEntry { info: WallpaperInfo; absPath: string }

/** Windows 大小写不敏感：id 哈希用规范化（小写）路径，文件访问仍用原始大小写。 */
function idOf(absPath: string): string {
  const key = process.platform === 'win32' ? resolve(absPath).toLowerCase() : resolve(absPath);
  return 'local-' + createHash('sha1').update(key).digest('hex').slice(0, 12);
}

function entryOf(absPath: string): LocalMediaEntry | null {
  const file = basename(absPath);
  const ext = extname(file).toLowerCase();
  const kind = MEDIA_EXT_KIND[ext];
  if (!kind) return null;
  const id = idOf(absPath);
  const fileUrl = localMediaFileUrl(id);
  const info: WallpaperInfo = {
    id,
    title: file.slice(0, file.length - ext.length),
    type: kind,
    file,
    source: 'custom',
    fileUrl,
    previewUrl: kind === 'image' ? fileUrl : '',
    hasPreviewGif: false,
    hasScene: false,
  };
  // 音轨探测只对 mp4 有意义（其它容器不解析）；undefined = 未知，与既有行为一致。
  if (kind === 'video' && ext === '.mp4') {
    const hasAudio = probeMp4HasAudio(absPath);
    if (hasAudio !== null) info.hasAudio = hasAudio;
  }
  return { info, absPath };
}

// UNC / 网络路径（`\\host\share`、`//host/share` 及 `/\`、`\/` 混合变体）会让宿主发起
// SMB/NTLM 连接，对黑洞 UNC 的同步 stat 还会阻塞事件循环；判据与 routes.ts 的
// resolveBootVideoPath 一致（host 各入口自己校验自己的输入）。
function isLocalAbsolutePath(raw: string): boolean {
  if (!raw || raw.includes('\0')) return false;
  const twoSeps = raw.length >= 2 && (raw[0] === '/' || raw[0] === '\\') && (raw[1] === '/' || raw[1] === '\\');
  return !twoSeps && isAbsolute(raw);
}

/** 目录下一层的普通文件名（已排序）；读不到时回空数组。 */
function mediaNamesIn(abs: string): string[] {
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => d.name)
      // readdir 顺序因平台而异；不定序会让列表与轮播随机跳动。
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/** probe 专用计数：只按扩展名白名单数名字，不构造 WallpaperInfo、不碰文件内容。 */
function countMediaNames(names: string[]): { imageCount: number; videoCount: number; total: number } {
  let imageCount = 0;
  let videoCount = 0;
  for (const name of names) {
    const kind = MEDIA_EXT_KIND[extname(name).toLowerCase()];
    if (kind === 'image') imageCount++;
    else if (kind === 'video') videoCount++;
  }
  return { imageCount, videoCount, total: imageCount + videoCount };
}

function scanEntries(customPath: string): LocalMediaEntry[] {
  const raw = String(customPath ?? '').trim();
  if (!isLocalAbsolutePath(raw)) return [];
  let stats;
  try { stats = statSync(raw); } catch { return []; }
  const abs = resolve(raw);
  if (stats.isFile()) {
    const entry = entryOf(abs);
    return entry ? [entry] : [];
  }
  if (!stats.isDirectory()) return [];
  const names = mediaNamesIn(abs);
  const out: LocalMediaEntry[] = [];
  for (const name of names) {
    const entry = entryOf(join(abs, name));
    if (entry) out.push(entry);
  }
  return out;
}

/** 扫描一条路径（文件或文件夹）为壁纸条目；不可读/未配置/相对路径一律空数组。 */
export function scanLocalMedia(customPath: string): WallpaperInfo[] {
  return scanEntries(customPath).map((e) => e.info);
}

/** 路径校验：只回数量与结论，不回文件名；目录分支只数名字、不读文件内容（不探 mp4 音轨）。 */
export function probeLocalMedia(customPath: string): LocalMediaProbe {
  const raw = String(customPath ?? '').trim();
  if (!isLocalAbsolutePath(raw)) return { ok: false, error: 'not-absolute' };
  let stats;
  try { stats = statSync(raw); } catch { return { ok: false, error: 'not-found' }; }
  const abs = resolve(raw);
  if (stats.isFile()) {
    const file = basename(abs);
    const ext = extname(file).toLowerCase();
    const kind = MEDIA_EXT_KIND[ext];
    if (!kind) return { ok: false, error: 'empty' };
    return { ok: true, isDir: false, kind, ext };
  }
  if (!stats.isDirectory()) return { ok: false, error: 'not-found' };
  // 只数名字：probe 承诺不读文件内容（扫描路径会为 .mp4 解析 moov 音轨）。
  const counts = countMediaNames(mediaNamesIn(abs));
  if (counts.total === 0) return { ok: false, error: 'empty' };
  return { ok: true, isDir: true, ...counts };
}

export interface LocalMediaIndex {
  scan(customPath: string): WallpaperInfo[];
  /** id → 绝对路径；未配置/未知 id 回 null。映射按路径 mtime 缓存。 */
  resolve(customPath: string, id: string): string | null;
}

/** id → 路径映射表：/local/<id>/file 的唯一路径来源（请求里的路径参数一概不收）。 */
export function createLocalMediaIndex(): LocalMediaIndex {
  let cached: { key: string; byId: Map<string, string> } | null = null;
  function build(customPath: string): Map<string, string> {
    const raw = String(customPath ?? '').trim();
    // UNC / 网络路径在 stat 之前就拒绝：statSync 会发起 SMB/NTLM 连接并阻塞事件循环，且不入缓存。
    if (!isLocalAbsolutePath(raw)) return new Map();
    let key = `${raw}\u0000missing`;
    try { key = `${raw}\u0000${statSync(raw).mtimeMs}`; } catch { /* 缺失/不可读保持 missing */ }
    if (cached && cached.key === key) return cached.byId;
    const byId = new Map<string, string>();
    for (const entry of scanEntries(raw)) byId.set(entry.info.id, entry.absPath);
    cached = { key, byId };
    return byId;
  }
  return {
    scan: (customPath) => scanLocalMedia(customPath),
    resolve: (customPath, id) => build(customPath).get(id) ?? null,
  };
}
