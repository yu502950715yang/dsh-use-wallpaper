import type { WallpaperInfo } from '../shared/types.js';
import type { BackgroundPlan, FitMode } from './types.js';
import { type VideoHealthSnapshot } from './video-health.js';
export declare function resolveBackground(info: WallpaperInfo): BackgroundPlan;
export declare function applyKenBurns(el: HTMLElement, enabled: boolean): void;
export interface WebFrameLocation {
    protocol: string;
    hostname: string;
    port: string;
}
export interface WebFrameSpec {
    url: string;
    sandbox: string;
}
export declare function alternateLoopbackOrigin(loc: WebFrameLocation): string | null;
export interface TransportGlobals {
    __DSH_TRANSPORT__?: {
        streamBaseUrl?: unknown;
    };
}
export declare function readTransportOrigin(globals?: TransportGlobals): string | null;
export type WebFrameOriginPlan = {
    kind: 'transport';
    origin: string;
} | {
    kind: 'probe';
    alternate: string;
} | {
    kind: 'fallback';
};
export declare function planWebFrameOrigin(loc: WebFrameLocation, transportOrigin: string | null): WebFrameOriginPlan;
export declare function webFrameSpec(wallpaperPath: string, loc: WebFrameLocation, altOrigin: string | null): WebFrameSpec;
export declare const WEB_ORIGIN_FETCH_TIMEOUT_MS = 1500;
/** 桌面伴生源健康复核间隔：DSH 0.4 宿主 HMR 重载后端口与 capability 会变，需重新领取地址自愈。 */
export declare const WEB_COMPANION_RECHECK_MS = 2000;
/** 只接受 v1 控制响应的 IPv4 回环伴生源；不接受凭据、query/hash 或额外路径。 */
export declare function parseCompanionOrigin(value: unknown): string | null;
/** 由伴生源 baseUrl 组装 iframe 规格；非 web 素材路径返回 null。 */
export declare function companionWebFrameSpec(baseUrl: string, wallpaperPath: string): WebFrameSpec | null;
export declare const WEB_RESIZE_RELOAD_DELAY_MS = 300;
export declare const WEB_RESIZE_RELOAD_TIMEOUT_MS = 8000;
export declare const VIDEO_LOAD_TIMEOUT_MS = 1500;
export type VideoLoadResult = 'ok' | 'unsupported' | 'timeout';
/** 视频壁纸的播放选项（声音策略）。 */
export interface VideoPlayOptions {
    /** false = 素材已探测为无音轨（不解锁声音）；undefined = 未知，按可能有音轨处理。 */
    hasAudio?: boolean;
    /** true = 强制静音：scene 降级链的内嵌视频不播放声音（WE 视频纹理无声，保持既有行为）。 */
    silent?: boolean;
}
/** 背景层创建选项（测试可注入；缺省按真实宿主判断）。 */
export interface BackgroundLayerOptions {
    /** 壁纸声音总开关（scene 音效 + 视频壁纸音轨），缺省 true。 */
    soundEnabled?: boolean;
    /** 视频壁纸音量 0-1，缺省 1。 */
    volume?: number;
    /** 桌面壳（dsh-app://）：Electron 默认允许有声自动播放；缺省按 location.protocol 判断。 */
    desktopShell?: boolean;
}
export interface BackgroundLayer {
    root: HTMLElement;
    showImage(url: string, kenBurns: boolean): void;
    /** 加载视频并等首帧：error → unsupported，1.5s 无 loadeddata → timeout。 */
    showVideo(url: string, opts?: VideoPlayOptions): Promise<VideoLoadResult>;
    showWeb(url: string): void;
    showSceneCanvas(canvas: HTMLCanvasElement, blurCanvas?: HTMLCanvasElement): void;
    showNone(): void;
    setOverlayOpacity(v: number): void;
    setBlur(enabled: boolean, radius: number): void;
    /** 内容区毛玻璃：写 body[data-we-glass] 与 --wp-glass-* / --wp-page-*（关闭时移除并让文字色回主题）。 */
    setChatGlass(enabled: boolean, strength: number): void;
    /** 设置 Ken Burns 开关状态并即时应用到当前图片（不重建元素）。 */
    setKenBurns(enabled: boolean): void;
    /** 运行期切换画面适配模式（当前图片/视频即时生效）。 */
    setFitMode(mode: FitMode): void;
    setChatFg(color: string): void;
    /** 文字描边（对立色阴影）：level 0 或空颜色 = 移除变量（无描边，既有观感）。 */
    setChatOutline(color: string, level: number): void;
    /** 省电：暂停/恢复视频壁纸播放（scene 由渲染器负责；web 壁纸在 iframe 里无法受控）。 */
    setPaused(paused: boolean): void;
    /** 壁纸声音总开关：关 → 视频壁纸立即静音（画面继续）；开 → 有音轨则按宿主策略恢复。 */
    setSoundEnabled(enabled: boolean): void;
    /** 视频壁纸音量 0-1（运行期即时生效）。 */
    setVolume(volume: number): void;
    /** 视频壁纸健康快照（FPS/丢帧/循环停顿）；当前不是视频壁纸时返回 null。 */
    getVideoHealth(): VideoHealthSnapshot | null;
}
export declare function createBackgroundLayer(root: HTMLElement, opts?: BackgroundLayerOptions): BackgroundLayer;
