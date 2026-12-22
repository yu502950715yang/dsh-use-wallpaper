export declare const WALLPAPER_PREFIX = "/wallpapers";
export declare const WALLPAPER_ROUTES: {
    readonly list: "/wallpapers/list";
    /** prefix */
    readonly media: "/wallpapers/media";
    /** prefix（自定义媒体：probe 校验 + <id>/file 读取） */
    readonly local: "/wallpapers/local";
    /** 打开壁纸所在目录（仅回环；id 查询参数，路径不接受） */
    readonly reveal: "/wallpapers/reveal";
    /** 弹系统对话框选路径（仅回环；mode=dir|file） */
    readonly pick: "/wallpapers/pick";
    /** prefix */
    readonly scene: "/wallpapers/scene";
    /** prefix */
    readonly frame: "/wallpapers/frame";
    /** prefix（wasm/quickjs 静态产物；也是 client 的 STATIC_BASE） */
    readonly static: "/wallpapers/static";
    /** prefix */
    readonly web: "/wallpapers/web";
    /** exact：桌面壳向插件领取 web 壁纸伴生源地址（经 DSH 认证转发）。 */
    readonly companionOrigin: "/wallpapers/companion-origin";
    readonly particleTexture: "/wallpapers/particle-texture";
    readonly probe: "/wallpapers/probe";
    readonly nowPlaying: "/wallpapers/now-playing";
    readonly nowPlayingThumbnail: "/wallpapers/now-playing/thumbnail";
    readonly properties: "/wallpapers/properties";
    readonly bootLocalVideo: "/wallpapers/boot/local-video";
    readonly bootProbe: "/wallpapers/boot/probe";
};
/** 全部注册路径（含 prefix 根）；`tests/route-contract.test.ts` 与 host 注册表比对。 */
export declare const WALLPAPER_ROUTE_PATHS: readonly string[];
export declare function wallpaperListUrl(refresh?: boolean): string;
export declare function bootLocalVideoUrl(path: string): string;
export declare function bootProbeUrl(path: string): string;
/** 场景素材：pkg 内条目名（asset）或 action（video-probe / embedded-video）。 */
export declare function sceneAssetUrl(id: string, name: string): string;
export declare function sceneActionUrl(id: string, action: 'video-probe' | 'embedded-video'): string;
/** 视频壁纸文件 / 预览图（prefix /media）。 */
export declare function mediaFileUrl(id: string): string;
export declare function mediaPreviewUrl(id: string): string;
/** 自定义媒体文件（prefix /local/<id>/file）。 */
export declare function localMediaFileUrl(id: string): string;
/** 自定义媒体路径校验（prefix /local 内的 probe 动作，只回环）。 */
export declare function localMediaProbeUrl(path: string): string;
/** 打开壁纸所在目录（只传 id，路径由 host 侧解析）。 */
export declare function wallpaperRevealUrl(id: string): string;
/** 打开自定义媒体配置路径本身（路径来自配置，不是请求参数）。 */
export declare function customMediaRevealUrl(): string;
/** 弹系统对话框选路径（dir = 文件夹，file = 单个媒体文件）。 */
export declare function wallpaperPickUrl(mode: 'dir' | 'file'): string;
/**
 * web 壁纸入口文件：`project.json.file` 未必是 index.html（实测 `3818900270` 荷塘观鱼 = wallpaper.html，
 * 与 §5.53 的 scene 入口同一类问题）。只放行壁纸目录内的相对路径——含 '..' 的段会被 WHATWG URL
 * 规范化折叠到宿主其它路由；非法/缺失回退 index.html（旧行为）。
 */
export declare function resolveWebEntryPath(file: unknown): string;
/** web 壁纸静态文件（prefix /web）。 */
export declare function webWallpaperUrl(id: string, file?: string): string;
/** 把当前相对 web 壁纸 URL 映射到伴生源的 `<id>/<entry>` 路径；不认识的 URL 返回 null。 */
export declare function companionWebAssetUrl(baseUrl: string, relativeWebUrl: string): string | null;
/** 首帧抓帧缓存（prefix /frame；GET 读、POST 写）。 */
export declare function frameUrl(id: string): string;
/** 引擎 assets 纹理（name 可带子目录；可选 id 用于限定壁纸包）。 */
export declare function particleTextureUrl(opts: {
    name: string;
    id?: string;
}): string;
export declare function nowPlayingUrl(pageTitle: string): string;
export declare function nowPlayingThumbnailUrl(rev: number): string;
declare const STATIC_FILES: Record<string, string>;
/** 静态产物（wasm / quickjs）的 URL；host 的 /static 前缀。 */
export declare function staticUrl(file: keyof typeof STATIC_FILES): string;
export {};
