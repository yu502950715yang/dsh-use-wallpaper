import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MEDIA_EXT_KIND, createLocalMediaIndex, probeLocalMedia, scanLocalMedia,
} from '../src/host/local-media.js';

// 音轨探测替身：probe 的目录分支必须完全不碰它（结构断言，与文件内容无关）。
const probeMp4HasAudio = vi.hoisted(() => vi.fn((): boolean | null => null));
vi.mock('../src/host/mp4-audio-probe.js', () => ({ probeMp4HasAudio }));

// 本地媒体扫描：只扫一层、白名单过滤、id = 规范化路径哈希、probe 只回数量与结论。

const FIXED = new Date('2026-01-02T03:04:05.000Z');
let roots: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wp-local-media-'));
  roots.push(dir);
  return dir;
}
function touch(path: string): void {
  try { utimesSync(path, FIXED, FIXED); } catch { /* 已删除 */ }
}
function write(dir: string, name: string, body = 'x'): string {
  const p = join(dir, name);
  writeFileSync(p, body);
  return p;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('scanLocalMedia', () => {
  it('文件夹只扫一层：子目录里的文件不算，白名单外的扩展名跳过', () => {
    const dir = makeDir();
    write(dir, 'b.jpg');
    write(dir, 'a.mp4');
    write(dir, 'note.txt');
    write(dir, 'movie.mkv');
    mkdirSync(join(dir, 'sub'));
    write(join(dir, 'sub'), 'deep.png');
    const list = scanLocalMedia(dir);
    expect(list.map((w) => w.title)).toEqual(['a', 'b']);
    expect(list.map((w) => w.type)).toEqual(['video', 'image']);
  });

  it('扩展名大小写不敏感', () => {
    const dir = makeDir();
    write(dir, 'UPPER.JPG');
    write(dir, 'CLIP.MP4');
    const list = scanLocalMedia(dir);
    expect(list.map((w) => w.type).sort()).toEqual(['image', 'video']);
  });

  it('单文件路径 → 一个条目', () => {
    const dir = makeDir();
    const file = write(dir, 'one.png');
    const list = scanLocalMedia(file);
    expect(list).toHaveLength(1);
    expect(list[0]!.type).toBe('image');
  });

  it('自定义条目字段：source/fileUrl/previewUrl/hasScene', () => {
    const dir = makeDir();
    write(dir, 'pic.png');
    write(dir, 'clip.mp4');
    // 扫描结果按文件名排序（clip.mp4 在 pic.png 前），按类型取而不是按下标。
    const list = scanLocalMedia(dir);
    const img = list.find((w) => w.type === 'image');
    const vid = list.find((w) => w.type === 'video');
    expect(img).toMatchObject({ source: 'custom', type: 'image', hasScene: false, hasPreviewGif: false });
    expect(img!.fileUrl).toBe(`/wallpapers/local/${img!.id}/file`);
    expect(img!.previewUrl).toBe(img!.fileUrl); // 图片原图直接当预览
    expect(vid!.previewUrl).toBe('');            // 视频没有封面
  });

  it('非 mp4 视频不探测音轨（hasAudio 缺席）', () => {
    const dir = makeDir();
    write(dir, 'clip.webm');
    expect('hasAudio' in scanLocalMedia(dir)[0]!).toBe(false);
  });

  it('路径不存在 / 相对路径 / 空串 → 空数组，不抛', () => {
    expect(scanLocalMedia('')).toEqual([]);
    expect(scanLocalMedia('relative/dir')).toEqual([]);
    expect(scanLocalMedia(join(makeDir(), 'nope'))).toEqual([]);
  });

  it('id 稳定：同路径两次扫描一致；尾斜杠与大小写差异归一', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    const first = scanLocalMedia(dir)[0]!.id;
    expect(scanLocalMedia(dir)[0]!.id).toBe(first);
    expect(scanLocalMedia(dir + '/')[0]!.id).toBe(first);
    // Windows 路径大小写不敏感：哈希必须按小写规范化，否则同一文件会有两个 id
    if (process.platform === 'win32') expect(scanLocalMedia(dir.toUpperCase())[0]!.id).toBe(first);
    expect(first.startsWith('local-')).toBe(true);
    expect(first).toMatch(/^[A-Za-z0-9._-]+$/); // isSafeToken 契约
  });

  it('中文与空格文件名 → 标题保留原文', () => {
    const dir = makeDir();
    write(dir, '风景 01.jpg');
    expect(scanLocalMedia(dir)[0]!.title).toBe('风景 01');
  });
});

describe('probeLocalMedia', () => {
  it('文件夹：回图片/视频数量', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    write(dir, 'b.webp');
    write(dir, 'c.mp4');
    expect(probeLocalMedia(dir)).toEqual({ ok: true, isDir: true, imageCount: 2, videoCount: 1, total: 3 });
  });

  it('文件夹计数只数文件名：含 mp4 也不触发音轨探测（不读文件内容）', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    write(dir, 'b.webp');
    write(dir, 'clip.mp4');
    probeMp4HasAudio.mockClear();
    expect(probeLocalMedia(dir)).toEqual({ ok: true, isDir: true, imageCount: 2, videoCount: 1, total: 3 });
    expect(probeMp4HasAudio).not.toHaveBeenCalled();
    scanLocalMedia(dir); // 对照：扫描路径仍会探测，证明替身确实挂在模块图上
    expect(probeMp4HasAudio).toHaveBeenCalledTimes(1);
  });

  it('单文件：回 kind 与 ext（小写）', () => {
    const dir = makeDir();
    const file = write(dir, 'CLIP.MP4');
    expect(probeLocalMedia(file)).toEqual({ ok: true, isDir: false, kind: 'video', ext: '.mp4' });
  });

  it('相对路径 / 不存在 / 空目录分别回 not-absolute / not-found / empty', () => {
    expect(probeLocalMedia('tmp/x')).toEqual({ ok: false, error: 'not-absolute' });
    expect(probeLocalMedia(join(makeDir(), 'nope'))).toEqual({ ok: false, error: 'not-found' });
    expect(probeLocalMedia(makeDir())).toEqual({ ok: false, error: 'empty' });
  });

  it('白名单外的单文件算 empty', () => {
    const dir = makeDir();
    const file = write(dir, 'a.txt');
    expect(probeLocalMedia(file)).toEqual({ ok: false, error: 'empty' });
  });
});

describe('本地路径输入校验', () => {
  it('UNC 与网络绝对路径被拒（防宿主发起 SMB/NTLM 连接）', () => {
    for (const bad of ['\\\\host\\share', '//host/share', '/\\host/share', '\\/host/share']) {
      expect(scanLocalMedia(bad)).toEqual([]);
      expect(probeLocalMedia(bad)).toEqual({ ok: false, error: 'not-absolute' });
    }
  });
});

describe('createLocalMediaIndex', () => {
  it('resolve 能按 id 取回绝对路径；未知 id 回 null', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    const index = createLocalMediaIndex();
    const info = index.scan(dir)[0]!;
    expect(index.resolve(dir, info.id)).toBe(join(dir, 'a.png'));
    expect(index.resolve(dir, 'local-deadbeef0000')).toBeNull();
  });

  it('目录 mtime 变化后重建映射（新增文件可被解析）', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    const index = createLocalMediaIndex();
    const before = index.scan(dir)[0]!.id;
    index.resolve(dir, before);
    write(dir, 'b.png');
    touch(dir);
    const list = index.scan(dir);
    expect(list).toHaveLength(2);
    for (const item of list) expect(index.resolve(dir, item.id)).not.toBeNull();
  });

  it('未配置路径时 resolve 恒 null', () => {
    expect(createLocalMediaIndex().resolve('', 'local-x')).toBeNull();
  });

  it('UNC / 网络路径不 stat 即回 null（不抛、不发起 SMB 连接）', () => {
    expect(createLocalMediaIndex().resolve('\\\\host\\share', 'local-aaaaaaaaaaaa')).toBeNull();
  });
});

describe('MEDIA_EXT_KIND', () => {
  it('只收浏览器能解的扩展名，且不含 svg / mkv / avi', () => {
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.mp4', '.webm', '.mov', '.m4v', '.ogv']) {
      expect(MEDIA_EXT_KIND[ext]).toBeTruthy();
    }
    for (const ext of ['.svg', '.mkv', '.avi', '.bmp', '.txt']) {
      expect(MEDIA_EXT_KIND[ext]).toBeUndefined();
    }
  });
});
