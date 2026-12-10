import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { scanWallpapers } from './scanner.js';
import { scanLocalMedia } from './local-media.js';
import type { WallpaperInfo } from '../shared/types.js';

/** 一次列表读取的结果：列表 + 弱 ETag。 */
export interface WallpaperListResult {
  list: WallpaperInfo[];
  etag: string;
}

export interface WallpaperListGetOptions {
  /** 强制重扫（「刷新」按钮用） */
  refresh?: boolean;
  /** 自定义媒体路径（文件或文件夹）；未配置传 '' / undefined。 */
  customMediaPath?: string;
}

export interface WallpaperListCache {
  get(dir: string, opts?: WallpaperListGetOptions): Promise<WallpaperListResult>;
}

const CACHE_MAX = 4;
/** 目录不可读且无任何条目时的稳定 etag（无指纹可算）。 */
const EMPTY_ETAG = 'W/"0-0"';

/** 内容指纹 etag：refresh 改了内容而 mtime 不变时也必须变，否则旧 If-None-Match 会被误判 304。 */
function etagOf(list: WallpaperInfo[]): string {
  const hash = createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 12);
  return `W/"${list.length}-${hash}"`;
}

// 两个来源的 mtime 组成签名：任一根目录变化都要重扫（只看 workshop 会漏掉自定义文件夹的增删）。
function stampOf(dir: string, customMediaPath: string): string {
  const mtimeOf = (p: string): string => {
    if (!p) return '0';
    try {
      return String(statSync(p).mtimeMs);
    } catch {
      return '0';
    }
  };
  return `${mtimeOf(dir)}|${mtimeOf(customMediaPath)}`;
}

// 按（壁纸目录 + 自定义来源）的 mtimeMs 缓存扫描结果；Map 超上限淘汰最旧（同 getPkgReader 的手法）。
export function createWallpaperListCache(): WallpaperListCache {
  const cache = new Map<string, { stamp: string; list: WallpaperInfo[]; etag: string }>();
  return {
    async get(dir, opts = {}) {
      // 与 scanLocalMedia 同口径 trim：否则「带空白但能被扫到」的路径 mtime 恒为 0，缓存永不失效。
      const customMediaPath = (opts.customMediaPath ?? '').trim();
      // 缓存键必须含自定义路径：两个目录 mtime 相同时只能靠键区分。
      const key = `${dir}\u0000${customMediaPath}`;
      let dirReadable = true;
      try {
        statSync(dir);
      } catch {
        dirReadable = false;
      }
      const stamp = stampOf(dir, customMediaPath);
      const hit = cache.get(key);
      if (!opts.refresh && hit && hit.stamp === stamp) return { list: hit.list, etag: hit.etag };
      // workshop 在前、自定义追加尾部：既有壁纸位置不变（默认排序保持入参顺序）。
      const list = [...(await scanWallpapers(dir)), ...scanLocalMedia(customMediaPath)];
      // 既有契约（tests/list-cache.test.ts:116-124）：壁纸目录不存在/不可读且没有任何条目的 ETag
      // 恒为 W/"0-0"、且不写缓存。自定义条目存在时不能再走这条，否则内容变化会被 304 吞掉。
      if (!dirReadable && list.length === 0) return { list, etag: EMPTY_ETAG };
      const etag = etagOf(list);
      cache.set(key, { stamp, list, etag });
      if (cache.size > CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      return { list, etag };
    },
  };
}
