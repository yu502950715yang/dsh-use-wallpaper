import type { LocalMediaProbe, WallpaperInfo } from '../shared/types.js';
/** 扩展名白名单 → 壁纸类型。必须与 routes.ts 的 MIME 表对齐，否则浏览器拿到 octet-stream 不渲染。 */
export declare const MEDIA_EXT_KIND: Readonly<Record<string, 'image' | 'video'>>;
/** 扫描一条路径（文件或文件夹）为壁纸条目；不可读/未配置/相对路径一律空数组。 */
export declare function scanLocalMedia(customPath: string): WallpaperInfo[];
/** 路径校验：只回数量与结论，不回文件名；目录分支只数名字、不读文件内容（不探 mp4 音轨）。 */
export declare function probeLocalMedia(customPath: string): LocalMediaProbe;
export interface LocalMediaIndex {
    scan(customPath: string): WallpaperInfo[];
    /** id → 绝对路径；未配置/未知 id 回 null。映射按路径 mtime 缓存。 */
    resolve(customPath: string, id: string): string | null;
}
/** id → 路径映射表：/local/<id>/file 的唯一路径来源（请求里的路径参数一概不收）。 */
export declare function createLocalMediaIndex(): LocalMediaIndex;
