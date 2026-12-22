import { type MediaSessionService } from './media-session.js';
import { PkgReader } from './pkg-reader.js';
import { type RevealResult } from './reveal.js';
import { type PickMode, type PickResult } from './pick.js';
import { type WebOriginServer } from './web-origin.js';
export interface WallpaperRoutesOptions {
    /** 兼容旧调用：静态 wallpaperDir（无 state 时使用） */
    wallpaperDir?: string;
    staticDir?: string;
    /** 兼容旧调用：静态 weAssetsDir（无 state 时使用） */
    weAssetsDir?: string;
    /** 可变运行状态：每次请求读取实时值（host/index.ts 维护，settings 热更新） */
    state?: {
        wallpaperDir: string;
        weAssetsDir: string;
        bootAnimationLocalPath?: string;
        customMediaPath?: string;
    };
    /** 插件数据目录（抓帧 PNG 落 <dataDir>/frames）；缺省时抓帧写接口 500。 */
    dataDir?: string;
    /** 场景素材流式阈值（测试可调小；缺省 STREAM_ASSET_BYTES） */
    streamAssetBytes?: number;
    /** 测试注入；缺省 MAX_WEB_ASSET_BYTES / MAX_PREVIEW_BYTES（file-limits.ts）。 */
    maxWebAssetBytes?: number;
    maxPreviewBytes?: number;
    /** 媒体集成开关（设置热更新；缺省视为 true）。 */
    mediaIntegrationEnabled?: () => boolean;
    /** 测试注入；缺省在路由闭包里懒创建。 */
    mediaSession?: MediaSessionService;
    /** 测试注入；缺省创建并拥有一个惰性回环伴生源。 */
    webOrigin?: WebOriginServer;
    /** 测试注入「打开目录」执行器（缺省 explorer.exe；单测绝不能真弹窗口）。 */
    reveal?: (dir: string) => RevealResult;
    /** 测试注入「选择路径」执行器（缺省弹 PowerShell 对话框；单测绝不能真弹窗）。 */
    pick?: (mode: PickMode) => Promise<PickResult>;
}
export declare const STREAM_ASSET_BYTES: number;
export declare function createPkgReaderCache(opts?: {
    maxEntries?: number;
    maxBytes?: number;
}): {
    get(pkgPath: string): PkgReader;
    stats: () => {
        entries: number;
        bytes: number;
    };
};
export declare function getPkgReader(pkgPath: string): PkgReader;
export declare function isSafeAssetName(name: string): boolean;
/** 解析「引擎目录 + VFS 相对路径」，并证明结果没有跳出 `<weAssetsDir>/assets`（resolve + 前缀比较，
 *  与本文件其它路由同一手法）。越界 / 不存在 / 不是文件 → null（调用方按未命中继续）。 */
export declare function resolveEngineAsset(weAssetsDir: string, name: string): string | null;
export declare function isLoopbackRemote(remoteAddress: string | undefined | null): boolean;
export declare function isLoopbackHostHeader(host: unknown): boolean;
export declare function isLoopbackRequest(req: any): boolean;
export declare function resolveBootVideoPath(raw: string | null | undefined): {
    ok: true;
    file: string;
    size: number;
} | {
    ok: false;
    code: 400 | 404;
};
export declare function registerWallpaperRoutes(ctx: any, opts: WallpaperRoutesOptions): void;
