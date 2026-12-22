import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { injectWebShims } from '../shared/web-audio-shim.js';
import { MAX_WEB_ASSET_BYTES } from './file-limits.js';

export const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  // 开机动画白名单的其余视频扩展名（浏览器对 MIME 严格，不能回 octet-stream）
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac', // T3.4：壁纸 sound 条目（如 2937346640 的 30MB flac）走场景资源路由取原始字节
  '.json': 'application/json',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.tex': 'application/octet-stream',
};

export function isSafeToken(s: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(s) && !s.includes('..');
}

export type WebAsset = { ok: true; filePath: string; rel: string; size: number };
export type WebAssetResolution = WebAsset | { ok: false; status: 400 | 404 | 413; error: string };

export function resolveWebAsset(
  rootDir: string,
  id: string,
  rest: string[],
  maxBytes: number = MAX_WEB_ASSET_BYTES,
): WebAssetResolution {
  const root = rootDir.trim();
  if (!root) return { ok: false, status: 404, error: 'wallpaper dir not configured' };
  if (!isSafeToken(id)) return { ok: false, status: 400, error: 'bad id' };
  if (rest.some((s) => !s || s === '..' || s.includes('..') || s.includes('/') || s.includes('\\') || s.includes(':') || s.includes('\0'))) {
    return { ok: false, status: 400, error: 'bad path' };
  }
  const base = resolve(root, id);
  const rel = rest.length === 0 ? 'index.html' : rest.join('/');
  const candidate = resolve(base, rel);
  if (candidate !== base && !candidate.startsWith(base + sep)) {
    return { ok: false, status: 400, error: 'bad path' };
  }
  try {
    const realRoot = realpathSync(root);
    const realBase = realpathSync(base);
    if (realBase !== realRoot && !realBase.startsWith(realRoot + sep)) {
      return { ok: false, status: 404, error: 'no such file' };
    }
    const filePath = realpathSync(candidate);
    if (filePath !== realBase && !filePath.startsWith(realBase + sep)) {
      return { ok: false, status: 404, error: 'no such file' };
    }
    const st = statSync(filePath);
    if (!st.isFile()) return { ok: false, status: 404, error: 'no such file' };
    if (st.size > maxBytes) return { ok: false, status: 413, error: 'asset too large' };
    return { ok: true, filePath, rel, size: st.size };
  } catch {
    return { ok: false, status: 404, error: 'no such file' };
  }
}

export function isWebHtmlPath(name: string): boolean {
  const ext = '.' + (name.split('.').pop() ?? '').toLowerCase();
  return ext === '.html' || ext === '.htm';
}

export function webAssetContentType(name: string): string {
  const ext = '.' + (name.split('.').pop() ?? '').toLowerCase();
  return MIME[ext] ?? 'application/octet-stream';
}

export function renderWebAssetBody(asset: WebAsset): Buffer {
  const body = readFileSync(asset.filePath);
  if (!isWebHtmlPath(asset.rel)) return body;
  const patched = injectWebShims(body.toString('utf8'));
  return patched === null ? body : Buffer.from(patched, 'utf8');
}
