// src/client/settings-section.tsx —— DSH 设置对话框 "壁纸" section。
// 通过 ctx.slots.register('settings.section', ...) 挂载（见 client/index.ts），
// 提供：壁纸网格切换 / 取消壁纸 / 壁纸目录与引擎目录配置（手动输入 + 自动探测）。
// 数据与动作经 props 注入（默认走真实 API），便于 jsdom 单测。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClientSettings, FitMode, RotationOrder } from './types.js';
import type {
  WallpaperInfo, WallpaperKind, ProbeResult, WallpaperUserProperty, UserPropertyValue,
} from '../shared/types.js';
import { readClientSettings, writeClientSettings } from './settings.js';
import {
  fetchWallpaperProperties, readUserProperty, resetUserProperty, writeUserProperty,
  type WallpaperPropertiesResponse,
} from './wallpaper-properties.js';
import type { SystemAudioFailure } from './system-audio.js';
import { parseColorTriplet, propertyConditionMet } from './user-bindings.js';
import { TEXT_OUTLINE_MAX, normalizeHexColor, normalizeMode, normalizeOutlineLevel, outlineLabel } from './text-color.js';
import { formatHealthLine } from './render-health.js';
import type { HealthSnapshot } from './render-health.js';
import type { MediaIntegrationStatus } from '../shared/media.js';
import type { MediaFailure, MediaFailureKind, MediaFallback } from './media-health.js';
import type { VideoHealthSnapshot } from './video-health.js';
import { filterLibrary, loadLibraryState, toggleFavorite, toggleHidden } from './library-view.js';
import type { LibraryFilter, LibraryState } from './library-view.js';
import { ROTATION_INTERVAL_OPTIONS, buildRotationPool, formatRotationInterval, normalizeRotationOrder } from './rotation.js';
import { PLUGIN_VERSION } from './version.js';
import { buildDiagnosticsText, copyText } from './diagnostics.js';
import { checkEnvironment, detectWebGL2 } from './env-check.js';
import { WALLPAPER_ROUTES, wallpaperListUrl, wallpaperRevealUrl, wallpaperPickUrl, customMediaRevealUrl } from '../shared/routes.js';
import { SETTINGS_DEFAULTS, SETTINGS_SPEC } from '../shared/settings-spec.js';

export interface WallpaperSettingsSectionProps {
  /** 读取当前设置（默认 RPC settings.describe） */
  fetchSettings?: () => Promise<ClientSettings>;
  /** 持久化设置（默认 RPC settings.update）；返回 false = 未写入（服务端拒绝/无可用命名空间） */
  writeSettings?: (patch: Partial<ClientSettings>) => Promise<boolean | void>;
  /** 拉取壁纸列表（refresh 时带 ?refresh=1 强制重扫） */
  fetchWallpapers?: (opts?: { refresh?: boolean }) => Promise<WallpaperInfo[]>;
  /** 自动探测候选路径（默认 GET /wallpapers/probe） */
  fetchProbe?: () => Promise<ProbeResult>;
  /** 打开目录（默认 GET /wallpapers/reveal）：{id} = 某张壁纸，'custom' = 配置的自定义媒体路径 */
  revealDir?: (target: RevealTarget) => Promise<RevealOutcome>;
  /** 弹系统对话框选路径（默认 GET /wallpapers/pick?mode=）；取消/超时按结果码返回 */
  pickPath?: (mode: 'dir' | 'file') => Promise<PickOutcome>;
  /** 拉取当前 scene 壁纸的用户属性（默认 GET /wallpapers/properties） */
  fetchProperties?: (id: string) => Promise<WallpaperPropertiesResponse>;
  /** 切换/取消壁纸（index.ts 注入 controller.select，空 id = 取消） */
  onSelect?: (id: string) => void;
  /** 用户属性切换后重装配当前壁纸（默认走共享 handler 的 controller.select） */
  onReselect?: (id: string) => void;
  /** 运行期设置（光晕参数/暂停/画质档位）变更：index.ts 注入后立即下发给渲染器，无需重选壁纸 */
  onRuntimeSettings?: (patch: Partial<ClientSettings>) => void;
  /** 当前壁纸的渲染健康快照（由 index.ts 经 subscribeWallpaperHealth 推送；null = 还没选壁纸） */
  health?: HealthSnapshot | null;
  /** 重试实时渲染（默认走共享 handler 的 retry） */
  onRetryLive?: () => void;
  /** 清空失败记忆（默认走共享 handler 的 clearFailures） */
  onClearRenderFailures?: () => void;
}

async function defaultFetchWallpapers(opts?: { refresh?: boolean }): Promise<WallpaperInfo[]> {
  return (await fetch(wallpaperListUrl(opts?.refresh))).json();
}

async function defaultFetchProbe(): Promise<ProbeResult> {
  return (await fetch(WALLPAPER_ROUTES.probe)).json();
}

/** 「打开目录」的结果码：面板文案只认这四种，实现细节不外泄。 */
export type RevealOutcome = 'ok' | 'unsupported' | 'not-found' | 'failed';

/** 要打开谁的目录：某张壁纸，或「我的媒体」里配置的那条路径本身。 */
export type RevealTarget = { id: string } | 'custom';

async function defaultRevealDir(target: RevealTarget): Promise<RevealOutcome> {
  try {
    const url = target === 'custom' ? customMediaRevealUrl() : wallpaperRevealUrl(target.id);
    const resp = await fetch(url);
    const body: any = await resp.json().catch(() => null);
    if (resp.ok && body?.ok) return 'ok';
    if (resp.status === 501 || body?.error === 'unsupported') return 'unsupported';
    if (resp.status === 404 || body?.error === 'not-found') return 'not-found';
    return 'failed';
  } catch {
    return 'failed';
  }
}

/** 「选择路径」的结果：取消/超时是正常动作，要和失败区分开。 */
export type PickOutcome =
  | { ok: true; path: string }
  | { ok: false; error: 'cancelled' | 'unsupported' | 'timeout' | 'failed' };

async function defaultPickPath(mode: 'dir' | 'file'): Promise<PickOutcome> {
  try {
    const resp = await fetch(wallpaperPickUrl(mode));
    const body: any = await resp.json().catch(() => null);
    if (resp.ok && body?.ok) return { ok: true, path: String(body.path ?? '') };
    if (resp.status === 501 || body?.error === 'unsupported') return { ok: false, error: 'unsupported' };
    if (body?.error === 'timeout') return { ok: false, error: 'timeout' };
    if (body?.error === 'cancelled') return { ok: false, error: 'cancelled' };
    return { ok: false, error: 'failed' };
  } catch {
    return { ok: false, error: 'failed' };
  }
}

// 面板总线（P0-10）：8 个共享处理器槽位与健康/媒体订阅收口到可注入的 PanelBus 实例
// （index.ts 创建注入；测试可注入隔离实例）。组件经下列薄委托访问，不再有散落模块级变量。
import { PanelBus } from './panel-bus.js';
import type {
  SystemAudioHandlers, WallpaperHealthHandler, WallpaperMediaHandler,
  WallpaperMediaIntegrationHandler, WallpaperVideoHealthHandler,
} from './panel-bus.js';
export type {
  SystemAudioHandlers, WallpaperHealthHandler, WallpaperMediaHandler,
  WallpaperMediaIntegrationHandler, WallpaperVideoHealthHandler,
} from './panel-bus.js';

let currentBus: PanelBus | null = null;

/** 注入面板总线（null = 卸载；下次访问自动建临时实例，保证组件不崩）。 */
export function setPanelBus(bus: PanelBus | null): void { currentBus = bus; }
/** 当前总线（未注入时懒建临时实例——仅测试/异常路径会遇到）。 */
export function getPanelBus(): PanelBus { currentBus ??= new PanelBus(); return currentBus; }

// 失败原因文案（失败开放：不支持的宿主给明确指引，不假装成功）。
function systemAudioErrorMessage(failure: SystemAudioFailure): string {
  switch (failure) {
    case 'unsupported':
      return '当前环境不支持捕获系统音频（桌面版 App 禁用了该权限，请用浏览器打开本 GUI 地址再试）';
    case 'denied':
      return '未授权：请在弹窗中选择共享并勾选「共享音频」；拒绝后不会自动重试。';
    case 'cancelled':
      return '已停止：授权等待期间点击了停止（未开始采集）';
    case 'no-audio-track':
      return '没有捕获到音频轨：请重新选择并勾选「共享音频」（只共享画面不会出声）。';
    case 'no-web-audio':
      return '当前浏览器缺少 Web Audio 支持，无法分析系统音频。';
    default:
      return '捕获系统音频失败（未知原因），已保持静音。';
  }
}

export function setWallpaperSelectHandler(fn: ((id: string) => void) | null): void { getPanelBus().setHandlers({ onSelect: fn }); }
export function setWallpaperRuntimeHandler(fn: ((patch: Partial<ClientSettings>) => void) | null): void { getPanelBus().setHandlers({ onRuntimeSettings: fn }); }
export function setWallpaperReselectHandler(handler: ((id: string) => void) | null): void { getPanelBus().setHandlers({ onReselect: handler }); }
export function setWallpaperSystemAudioHandlers(handlers: SystemAudioHandlers | null): void { getPanelBus().setHandlers({ systemAudio: handlers }); }
export function setWallpaperHealthHandler(handler: WallpaperHealthHandler | null): void { getPanelBus().setHandlers({ health: handler }); }
export function subscribeWallpaperHealth(cb: (s: HealthSnapshot | null) => void): () => void { return getPanelBus().subscribeHealth(cb); }
export function notifyWallpaperHealth(snap: HealthSnapshot | null): void { getPanelBus().notifyHealth(snap); }
export function setWallpaperMediaHandler(handler: WallpaperMediaHandler | null): void { getPanelBus().setHandlers({ media: handler }); }
export function subscribeWallpaperMedia(cb: (failure: MediaFailure | null) => void): () => void { return getPanelBus().subscribeMedia(cb); }
export function notifyWallpaperMedia(failure: MediaFailure | null): void { getPanelBus().notifyMedia(failure); }
export function setWallpaperMediaIntegrationHandler(handler: WallpaperMediaIntegrationHandler | null): void { getPanelBus().setHandlers({ mediaIntegration: handler }); }
export function setWallpaperVideoHealthHandler(handler: WallpaperVideoHealthHandler | null): void { getPanelBus().setHandlers({ videoHealth: handler }); }

/** 状态行文案：分辨率 · 实测帧率 · 近 1s 丢帧 · 最近循环停顿 · 状态。 */
export function formatVideoHealthLine(h: VideoHealthSnapshot): string {
  const res = h.videoWidth > 0 && h.videoHeight > 0 ? `${h.videoWidth}×${h.videoHeight}` : '分辨率未知';
  const parts = [`${res} · 实测 ${h.fps.toFixed(1)}fps`];
  if (h.droppedRecent > 0) parts.push(`近 1s 丢帧 ${h.droppedRecent}`);
  const lastStall = h.loopStallsMs[h.loopStallsMs.length - 1];
  if (lastStall !== undefined) parts.push(`最近循环停顿 ${Math.round(lastStall)}ms`);
  if (h.state === 'paused') parts.push('已暂停');
  else if (h.state === 'lost') parts.push('解码失败');
  else if (h.state === 'stalled') parts.push('缓冲中');
  return parts.join(' · ');
}

/** 面板状态行文案：启用时给隐私说明；失败 reason 给明确原因（不显示曲目信息）。 */
export function mediaIntegrationHint(enabled: boolean, status: MediaIntegrationStatus | null): string {
  if (!enabled) return '媒体集成已关闭：不读取系统媒体会话，也不启动媒体进程。';
  switch (status?.reason) {
    case 'unsupported-platform':
      return '当前系统不支持系统媒体会话（仅 Windows）：媒体图层保持隐藏，壁纸照常渲染。';
    case 'no-powershell':
      return '未找到可用的 PowerShell：读不到系统媒体会话，媒体图层保持隐藏，壁纸照常渲染。';
    case 'watcher-failed':
      return '媒体会话读取失败（已降级）：媒体图层保持隐藏，壁纸照常渲染。';
    default:
      return '本机读取系统媒体会话（仅 Windows）；曲名/封面仅内存、不落盘、不上传。';
  }
}

// 本文件文案是中文硬编码（无 i18n 层）：formatHealthLine 要求传入翻译函数，这里透传。
const weT = (s: string): string => s;
// 还没选壁纸 / 还没推送过：状态行按「尚未渲染」呈现，不给 formatHealthLine 造一个假壁纸 id。
const EMPTY_HEALTH: HealthSnapshot = { wallpaperId: '', ok: null, failure: null, timing: null };
// 按 kind × fallback 分档：只有真的显示了预览图才能说「已回退到预览图」；timeout 与 unsupported 仍需可区分。
const MEDIA_FAILURE_TEXT: Record<MediaFailureKind, Record<MediaFallback, string>> = {
  unsupported: {
    preview: '该视频壁纸解码失败（可能是 HEVC/H.265），已回退到预览图；建议改用 Chrome 或转换编码。',
    none: '该视频壁纸解码失败（可能是 HEVC/H.265），且没有可用的预览图；建议改用 Chrome 或转换编码。',
  },
  timeout: {
    preview: '视频壁纸加载超时：1.5 秒内没有出现首帧，已回退到预览图；建议改用 Chrome 或检查视频文件。',
    none: '视频壁纸加载超时：1.5 秒内没有出现首帧，且没有可用的预览图；建议改用 Chrome 或检查视频文件。',
  },
};

// ── 四类型用户属性控件的小工具（纯函数；类型/颜色/精度语义见 spec §6） ──
type SliderProperty = Extract<WallpaperUserProperty, { type: 'slider' }>;
const KNOWN_USERPROP_TYPES: ReadonlySet<string> = new Set(['bool', 'slider', 'color', 'combo']);

function isKnownUserProperty(property: WallpaperUserProperty): boolean {
  return KNOWN_USERPROP_TYPES.has(property.type);
}

/** 初值：localStorage 覆盖值（按类型校验）优先，否则壁纸默认值。 */
function initialPropertyValue(property: WallpaperUserProperty, wallpaperId: string): UserPropertyValue {
  const stored = readUserProperty(property.key, wallpaperId);
  switch (property.type) {
    case 'bool':
      return typeof stored === 'boolean' ? stored : property.value;
    case 'slider':
      return typeof stored === 'number' && Number.isFinite(stored)
        ? Math.min(property.max, Math.max(property.min, stored))
        : property.value;
    case 'color':
      return typeof stored === 'string' && parseColorTriplet(stored) ? stored : property.value;
    case 'combo':
      return typeof stored === 'string' && property.options.some((o) => o.value === stored)
        ? stored
        : property.value;
    default:
      return false; // text/未知类型不渲染，这里只为类型收窄
  }
}

function sliderStep(property: SliderProperty): number {
  return typeof property.step === 'number' && Number.isFinite(property.step) && property.step > 0
    ? property.step
    : (property.fraction === false ? 1 : 0.01);
}

function sliderDecimals(property: SliderProperty): number {
  if (typeof property.precision === 'number' && Number.isFinite(property.precision)) {
    return Math.min(10, Math.max(0, Math.floor(property.precision)));
  }
  const text = String(sliderStep(property));
  const exp = /e-(\d+)$/i.exec(text);
  if (exp) return Math.min(10, Number(exp[1]));
  const dot = text.indexOf('.');
  return dot >= 0 ? Math.min(10, text.length - dot - 1) : 0;
}

/** 显示值：fraction=false 取整；否则按 precision（缺省由 step 推导）补零。 */
function formatSliderValue(value: number, property: SliderProperty): string {
  return property.fraction === false ? String(Math.round(value)) : value.toFixed(sliderDecimals(property));
}

/** WE "r g b"（0-1）→ #rrggbb；非法值回退黑色。 */
function colorTripletToHex(value: string): string {
  const rgb = parseColorTriplet(value) ?? [0, 0, 0];
  return '#' + rgb
    .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'))
    .join('');
}

/** #rrggbb → WE "r g b"（0-1，4 位小数足够 8-bit 往返）。 */
function hexToColorTriplet(hex: string): string {
  const normalized = normalizeHexColor(hex, '#000000');
  const full = normalized.length === 4
    ? `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`
    : normalized;
  const component = (index: number) => {
    const n = parseInt(full.slice(1 + index * 2, 3 + index * 2), 16) / 255;
    return String(Number(n.toFixed(4)));
  };
  return `${component(0)} ${component(1)} ${component(2)}`;
}

/**
 * 本地视频卡片的缩略图：让浏览器自己解码到第 1 秒显示首帧。
 * 只给「进入视口附近」的卡片真正加载（IntersectionObserver），否则上百个视频会同时解码。
 * 无 IntersectionObserver 的环境直接加载（失败开放：宁可多解一张，也不要空白格子）。
 */
function LazyVideoThumb({ src, title }: { src: string; title: string }): JSX.Element {
  const holder = useRef<HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: '120px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <span className="wss-thumb-video" ref={holder} data-title={title}>
      {visible && <video src={`${src}#t=1`} muted playsInline preload="metadata" />}
    </span>
  );
}

export function WallpaperSettingsSection(props: WallpaperSettingsSectionProps): JSX.Element {
  const fetchSettings = props.fetchSettings ?? readClientSettings;
  const writeSettings = props.writeSettings ?? writeClientSettings;
  const fetchWallpapers = props.fetchWallpapers ?? defaultFetchWallpapers;
  const fetchProbe = props.fetchProbe ?? defaultFetchProbe;
  const revealDir = props.revealDir ?? defaultRevealDir;
  const pickPathFn = props.pickPath ?? defaultPickPath;
  const fetchProperties = props.fetchProperties ?? fetchWallpaperProperties;
  const onSelect = props.onSelect ?? getPanelBus().get().onSelect ?? (() => {});
  const onReselect = props.onReselect ?? getPanelBus().get().onReselect ?? (() => {});
  const onRuntimeSettings = props.onRuntimeSettings ?? getPanelBus().get().onRuntimeSettings ?? (() => {});

  const [settings, setSettings] = useState<ClientSettings | null>(null);
  const [wallpapers, setWallpapers] = useState<WallpaperInfo[]>([]);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  // 素材目录卡展开状态：未配置时默认展开（首屏可见），用户手动切换后以用户为准。
  const [dirsOpen, setDirsOpen] = useState(false);
  const dirsInitialized = useRef(false);
  const [wallpaperDir, setWallpaperDir] = useState('');
  const [weAssetsDir, setWeAssetsDir] = useState('');
  const [customMediaPath, setCustomMediaPath] = useState('');
  // 正在等待哪一个系统对话框（'dir' | 'file' | null）：对话框可能开很久，按钮要进等待态。
  const [picking, setPicking] = useState<'dir' | 'file' | null>(null);
  const [message, setMessage] = useState('');
  const [health, setHealth] = useState<HealthSnapshot | null>(props.health ?? null);
  // 媒体失败（视频解码）：handler 由 index.ts 注册，提示条在其卡片下方显示。
  const [mediaFailure, setMediaFailure] = useState<MediaFailure | null>(getPanelBus().get().media?.get() ?? null);
  // 媒体集成状态（面板状态行）：无推送通道，挂载时读一次 + 面板打开期间 1s 轮询（任务允许的最简口径）。
  const [mediaStatus, setMediaStatus] = useState<MediaIntegrationStatus | null>(
    () => getPanelBus().get().mediaIntegration?.get() ?? null,
  );
  // 视频壁纸播放状态（FPS/丢帧/循环停顿）：同样挂载时读一次 + 1s 轮询。
  const [videoHealth, setVideoHealth] = useState<VideoHealthSnapshot | null>(null);
  // 壁纸库筛选状态：收藏/隐藏/最近使用来自 localStorage（挂载时读一次，操作后即时落盘）。
  const [libState, setLibState] = useState<LibraryState>(loadLibraryState);
  // 壁纸用户属性（v0.9 四类型）：只对当前选中的 scene 壁纸拉取一次。
  const [properties, setProperties] = useState<WallpaperUserProperty[]>([]);
  // 系统音频（v0.9 P1）：audioProcessing = project.json supportsaudioprocessing；采集状态由共享 handler 驱动。
  const [audioProcessing, setAudioProcessing] = useState(false);
  const [systemAudioState, setSystemAudioState] = useState<'idle' | 'starting' | 'active'>('idle');
  const [systemAudioError, setSystemAudioError] = useState<SystemAudioFailure | null>(null);
  const [propValues, setPropValues] = useState<Record<string, UserPropertyValue>>({});
  // 属性提交防抖（slider/color）：每键一个定时器 + 待提交值；切壁纸/卸载时清理（避免写回上一张）。
  const commitTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const commitPending = useRef(new Map<string, UserPropertyValue>());
  const [filter, setFilter] = useState<LibraryFilter>({
    query: '', types: [], favoritesOnly: false, customOnly: false, showHidden: false, sort: 'default',
  });
  const visibleWallpapers = filterLibrary(wallpapers, filter, libState);
  const dirsConfigured = !!(settings?.wallpaperDir || settings?.weAssetsDir);
  // 「我的媒体」统计：直接数列表里 source='custom' 的条目，不另发请求。
  const customWallpapers = wallpapers.filter((w) => w.source === 'custom');
  const customImageCount = customWallpapers.filter((w) => w.type === 'image').length;
  const customVideoCount = customWallpapers.length - customImageCount;
  const selectedId = settings?.selectedWallpaperId ?? '';
  const selectedIsScene = !!selectedId && wallpapers.some((w) => w.id === selectedId && (w.type === 'scene' || w.type === 'preset'));
  // 开关以面板持久化值为准（renderer 状态可能晚 1s 轮询才回来）；状态行的 reason 用渲染器实时值。
  const mediaEnabled = settings?.mediaIntegrationEnabled ?? false;

  // 取消全部未提交的防抖（切壁纸/卸载/属性重拉时调用）。
  const clearCommitTimers = useCallback(() => {
    for (const timer of commitTimers.current.values()) clearTimeout(timer);
    commitTimers.current.clear();
    commitPending.current.clear();
  }, []);

  // 挂载时先取一次当前值（打开面板即显示状态），再订阅后续推送；卸载时退订。
  useEffect(() => {
    setHealth(props.health ?? getPanelBus().get().health?.get() ?? null);
    return subscribeWallpaperHealth((s) => setHealth(s));
  }, [props.health]);

  useEffect(() => {
    setMediaFailure(getPanelBus().get().media?.get() ?? null);
    return subscribeWallpaperMedia((f) => setMediaFailure(f));
  }, []);

  useEffect(() => {
    const read = () => setMediaStatus(getPanelBus().get().mediaIntegration?.get() ?? null);
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const read = () => setVideoHealth(getPanelBus().get().videoHealth?.get() ?? null);
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [s, list] = await Promise.all([
        fetchSettings(),
        fetchWallpapers().catch(() => [] as WallpaperInfo[]),
      ]);
      if (!alive) return;
      setSettings(s);
      setWallpapers(list);
      setWallpaperDir(s.wallpaperDir || '');
      setWeAssetsDir(s.weAssetsDir || '');
      setCustomMediaPath(s.customMediaPath || '');
    })();
    return () => { alive = false; };
  }, [fetchSettings, fetchWallpapers]);

  // 目录卡展开只在设置首次加载后决定一次：未配置展开、已配置折叠。
  // 之后不因其它设置变化重置用户手动切换的展开状态。
  useEffect(() => {
    if (!settings || dirsInitialized.current) return;
    dirsInitialized.current = true;
    setDirsOpen(!(settings.wallpaperDir || settings.weAssetsDir));
  }, [settings]);

  // 切换壁纸时重新拉取属性；控件初值 = localStorage 覆盖值，否则壁纸默认 value。
  useEffect(() => {
    if (!selectedIsScene) {
      setProperties([]);
      setPropValues({});
      setAudioProcessing(false);
      setSystemAudioState('idle');
      setSystemAudioError(null);
      return;
    }
    let alive = true;
    void fetchProperties(selectedId)
      .then((res) => {
        if (!alive) return;
        const items = Array.isArray(res?.properties) ? res.properties : [];
        setAudioProcessing(res?.audioProcessing === true);
        setProperties(items);
        const values: Record<string, UserPropertyValue> = {};
        for (const p of items) {
          // text/未知类型不进面板；其余仍初始化（condition 可能引用未渲染的属性）。
          if (isKnownUserProperty(p)) values[p.key] = initialPropertyValue(p, selectedId);
        }
        setPropValues(values);
      })
      .catch(() => {
        if (!alive) return;
        setProperties([]);
        setPropValues({});
        setAudioProcessing(false);
      });
    return () => {
      alive = false;
      clearCommitTimers();
    };
  }, [selectedId, selectedIsScene, fetchProperties, clearCommitTimers]);

  // 卸载兜底：防抖定时器不得在组件消失后继续提交。
  useEffect(() => () => clearCommitTimers(), [clearCommitTimers]);

  // 系统音频（v0.9 P1）：启动需要用户手势 + 浏览器授权；失败原因回显到面板（不静默）。
  const startSystemAudio = useCallback(async () => {
    if (!getPanelBus().get().systemAudio) {
      setSystemAudioError('unsupported');
      return;
    }
    setSystemAudioState('starting');
    setSystemAudioError(null);
    try {
      const result = await getPanelBus().get().systemAudio!.start();
      if (result === 'ok') setSystemAudioState('active');
      else {
        setSystemAudioState('idle');
        setSystemAudioError(result);
      }
    } catch {
      setSystemAudioState('idle');
      setSystemAudioError('error');
    }
  }, []);

  const stopSystemAudio = useCallback(() => {
    getPanelBus().get().systemAudio?.stop();
    setSystemAudioState('idle');
  }, []);

  // 选择/取消壁纸：同步回调（controller 立即生效）+ 持久化
  const select = useCallback((id: string) => {
    onSelect(id);
    setSettings((prev) => (prev ? { ...prev, selectedWallpaperId: id } : prev));
    void writeSettings({ selectedWallpaperId: id }).then((ok) => setMessage(ok === false
      ? '保存失败：选择未持久化（详见控制台）'
      : (id ? '壁纸已切换' : '已取消壁纸')));
  }, [onSelect, writeSettings]);

  // 刷新壁纸列表：重新从壁纸目录拉取最新列表（壁纸目录变更后手动刷新用）
  const refreshWallpapers = useCallback(() => {
    setMessage('');
    void fetchWallpapers({ refresh: true })
      .then((list) => {
        setWallpapers(list);
        setMessage('壁纸列表已刷新');
      })
      .catch(() => setMessage('刷新壁纸失败'));
  }, [fetchWallpapers]);

  // 省电 / 画质档位 / 光晕参数：本地即时生效（经共享 handler 下发渲染器）+ 持久化（不必重选壁纸）
  const applyRuntime = useCallback((patch: Partial<ClientSettings>) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    onRuntimeSettings(patch);
    void writeSettings(patch);
  }, [onRuntimeSettings, writeSettings]);

  // 用户属性提交：写 per-wallpaper 覆盖值后重装配当前壁纸（渲染器装配时读取）。
  const setPropertyValue = useCallback((key: string, value: UserPropertyValue) => {
    setPropValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const commitProperty = useCallback((key: string, value: UserPropertyValue) => {
    writeUserProperty(key, value, selectedId);
    onReselect(selectedId);
  }, [onReselect, selectedId]);

  // 属性防抖：300ms 内无新输入才提交一次；pointerup/blur 走 flush 立即提交（slider/color）。
  const cancelCommit = useCallback((key: string) => {
    const timer = commitTimers.current.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      commitTimers.current.delete(key);
    }
    commitPending.current.delete(key);
  }, []);

  const flushCommit = useCallback((key: string) => {
    const pending = commitPending.current.get(key);
    cancelCommit(key);
    if (pending === undefined) return;
    commitProperty(key, pending);
  }, [cancelCommit, commitProperty]);

  const scheduleCommit = useCallback((key: string, value: UserPropertyValue) => {
    commitPending.current.set(key, value);
    const timer = commitTimers.current.get(key);
    if (timer !== undefined) clearTimeout(timer);
    commitTimers.current.set(key, setTimeout(() => {
      commitTimers.current.delete(key);
      flushCommit(key);
    }, 300));
  }, [flushCommit]);

  // 恢复默认：删 per-id 覆盖键（必须带 id）→ 控件回默认值 → 重装配。
  const resetProperty = useCallback((property: WallpaperUserProperty) => {
    cancelCommit(property.key); // 取消未提交的防抖，旧值不回写
    resetUserProperty(property.key, selectedId);
    setPropertyValue(property.key, property.value);
    onReselect(selectedId);
  }, [cancelCommit, onReselect, selectedId, setPropertyValue]);

  // 保存 Steam 的两个目录（自定义媒体路径由「我的媒体」条单独管理，不在这里覆盖）
  const saveDirs = useCallback(() => {
    void writeSettings({
      wallpaperDir: wallpaperDir.trim(),
      weAssetsDir: weAssetsDir.trim(),
    }).then((ok) => setMessage(ok === false ? '保存失败：设置未写入（详见控制台）' : '路径已保存'));
  }, [wallpaperDir, weAssetsDir, writeSettings]);

  // 「我的媒体」→ 移除：清空路径并刷新列表（原文件不动）。
  const clearCustomMedia = useCallback(() => {
    void writeSettings({ customMediaPath: '' }).then(async (ok) => {
      if (ok === false) { setMessage('保存失败：设置未写入（详见控制台）'); return; }
      setCustomMediaPath('');
      setSettings((prev) => (prev ? { ...prev, customMediaPath: '' } : prev));
      const list = await fetchWallpapers({ refresh: true }).catch(() => null);
      if (list) setWallpapers(list);
      setMessage('已移除自定义媒体（原文件未改动）');
    });
  }, [writeSettings, fetchWallpapers]);

  const runProbe = useCallback(() => {
    setMessage('');
    setProbing(true);
    void fetchProbe()
      .then(setProbe)
      .catch(() => setMessage('自动探测失败'))
      .finally(() => setProbing(false));
  }, [fetchProbe]);

  // 打开目录：『我的媒体』条用 'custom'，卡片路径可传某张壁纸的 id；结果只回消息区。
  const reveal = useCallback((target: RevealTarget) => {
    void revealDir(target).then((outcome) => {
      if (outcome === 'ok') setMessage('已在资源管理器中打开目录');
      else if (outcome === 'unsupported') setMessage('当前平台不支持打开目录（仅 Windows）');
      else if (outcome === 'not-found') setMessage('目录不存在了：文件可能已被移动或删除');
      else setMessage('打开目录失败');
    });
  }, [revealDir]);

  // 壁纸库里的「＋ 文件夹 / ＋ 文件」：选到路径后写入配置并强制刷新列表（不自动切壁纸）。
  const pickAndAdd = useCallback((mode: 'dir' | 'file') => {
    if (picking) return;
    setPicking(mode);
    setMessage('');
    void pickPathFn(mode)
      .then(async (r) => {
        if (!r.ok) {
          if (r.error === 'cancelled') { setMessage('已取消选择'); return; }
          setMessage(r.error === 'unsupported' ? '当前平台不支持选择对话框（仅 Windows）'
            : r.error === 'timeout' ? '选择超时，请重试'
              : '打开选择对话框失败');
          return;
        }
        const written = await writeSettings({ customMediaPath: r.path });
        if (written === false) { setMessage('保存失败：设置未写入（详见控制台）'); return; }
        // 同步输入框与 settings：hint 与「素材目录」卡立即跟上，不必再手填一次。
        setCustomMediaPath(r.path);
        setSettings((prev) => (prev ? { ...prev, customMediaPath: r.path } : prev));
        const list = await fetchWallpapers({ refresh: true }).catch(() => null);
        if (!list) { setMessage('路径已保存，但刷新壁纸列表失败'); return; }
        setWallpapers(list);
        const count = list.filter((w) => w.source === 'custom').length;
        setMessage(count > 0
          ? `已添加：${r.path}（找到 ${count} 张）`
          : `路径已保存，但没扫描到支持的图片/视频：${r.path}`);
      })
      .finally(() => setPicking(null));
  }, [picking, pickPathFn, writeSettings, fetchWallpapers]);

  const adopt = useCallback((path: string, key: 'wallpaperDir' | 'weAssetsDir') => {
    void writeSettings({ [key]: path } as Partial<ClientSettings>)
      .then((ok) => {
        if (ok === false) { setMessage('保存失败：设置未写入（详见控制台）'); return; }
        // 同步 settings 状态：hint（已配置/未配置）与「第一次使用」引导说明立即跟上。
        // 只改输入框会让卡片停留在「未配置」（真机反馈：输入框已有值、hint 仍是未配置）。
        setSettings((prev) => (prev ? { ...prev, [key]: path } : prev));
        if (key === 'wallpaperDir') {
          setWallpaperDir(path);
          setMessage('已采用壁纸目录，正在扫描…');
          // 采用壁纸目录后自动刷新列表：新用户不必再自己找「刷新」按钮；
          // 扫描结果为空时给明确原因，而不是静默 0 张。
          void fetchWallpapers({ refresh: true })
            .then((list) => {
              setWallpapers(list);
              setMessage(list.length === 0
                ? '路径已保存，但没扫描到壁纸：确认它指向 steamapps/workshop/content/431960'
                : `路径已保存，找到 ${list.length} 张壁纸`);
            })
            .catch(() => setMessage('路径已保存，但刷新壁纸列表失败'));
        } else {
          setWeAssetsDir(path);
          setMessage('已采用引擎目录');
        }
      });
  }, [writeSettings, fetchWallpapers]);

  const currentTitle = settings
    ? (wallpapers.find((w) => w.id === settings.selectedWallpaperId)?.title ?? '无（默认背景）')
    : '';

  // 实时渲染状态：ok（最近一次装配结果）与 failure（失败记忆）可并存 ⇒ 主行讲「现在怎么样」、
  // 次级行讲「曾经失败过什么」；只按其中一个渲染会自相矛盾（现在正常时只剩失败文案）。
  const live = health ?? EMPTY_HEALTH;
  const liveCurrent = live.ok === true
    ? formatHealthLine({ ...live, failure: null }, weT)
    : formatHealthLine(live, weT);
  const liveMemory = live.ok === true && live.failure
    ? formatHealthLine({ ...live, ok: null, timing: null }, weT)
    : '';
  const liveState = live.ok === true ? 'ok' : (live.failure ? 'failed' : 'idle');

  // 当前壁纸元信息（Hero）：预览/类型/状态直接从列表与健康快照推导，不额外请求。
  const currentWallpaper = settings
    ? wallpapers.find((w) => w.id === settings.selectedWallpaperId)
    : undefined;
  const heroStatus = !settings?.selectedWallpaperId
    ? { tone: 'idle', text: '未选择壁纸' }
    : liveState === 'ok'
      ? { tone: 'ok', text: '实时渲染中' }
      : liveState === 'failed'
        ? { tone: 'danger', text: '实时渲染失败' }
        : { tone: 'idle', text: '待渲染' };
  // 快捷导航只做滚动定位（jsdom 没有 scrollIntoView 时静默跳过）。
  const jumpTo = (id: string) => {
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // 环境自检（1.0 可观测性）：WebGL2 / WE 引擎目录 / web 壁纸跨源回退 —— 只提示，不修复。
  // WebGL2 探测是浏览器能力、整个会话不变 ⇒ 只算一次。
  const webgl2 = useMemo(() => detectWebGL2(), []);
  const envIssues = useMemo(() => {
    if (!settings) return [];
    return checkEnvironment({
      hasWebGL2: webgl2,
      weAssetsDir: settings.weAssetsDir,
      currentKind: currentWallpaper?.type ?? null,
    });
  }, [settings, webgl2, currentWallpaper?.type]);

  // 诊断信息复制：只含「是否已配置」布尔，不含真实路径/曲目/封面（隐私边界见 diagnostics.ts）。
  const copyDiagnostics = useCallback(async () => {
    if (!settings) { setMessage('设置尚未加载，稍后再试'); return; }
    const text = buildDiagnosticsText({
      pluginVersion: PLUGIN_VERSION,
      ua: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      hasWebGL2: webgl2,
      health,
      videoHealth: videoHealth ?? null,
      wallpaper: currentWallpaper
        ? { id: currentWallpaper.id, kind: currentWallpaper.type, title: currentWallpaper.title }
        : null,
      wallpaperDirConfigured: !!settings.wallpaperDir,
      weAssetsDirConfigured: !!settings.weAssetsDir,
      mediaIntegrationEnabled: settings.mediaIntegrationEnabled,
    });
    const ok = await copyText(text);
    setMessage(ok ? '诊断信息已复制，可直接粘贴到 Issue' : '复制失败：请手动记录面板状态后反馈');
  }, [settings, webgl2, health, videoHealth, currentWallpaper]);

  // 轮播状态行：可轮播池按当前列表 + 收藏/隐藏实时算（池 <2 张时明确提示原因，不静默）。
  const rotationPoolSize = buildRotationPool(wallpapers, libState).length;
  const rotationStatus = rotationPoolSize < 2
    ? '至少保留 2 张可轮播壁纸，或收藏 2 张以上'
    : `每 ${formatRotationInterval(settings?.rotationIntervalMs)} · ${normalizeRotationOrder(settings?.rotationOrder) === 'sequential' ? '顺序' : '随机'} · 可轮播 ${rotationPoolSize} 张`;

  // 只渲染 scene 真正引用（usedBy 非空）的已知类型属性；text 等不渲染。
  const visibleProperties = properties.filter(
    (p) => isKnownUserProperty(p) && Array.isArray(p.usedBy) && p.usedBy.length > 0,
  );

  // 两个入口：props 优先（可嵌入/可测），否则走 index.ts 注册的共享 handler；
  // 都没有时不谎报「已重试/已清除」（插件尚未挂载时是这种情况）。
  const retryLive = () => {
    if (props.onRetryLive) props.onRetryLive();
    else {
      const health = getPanelBus().get().health;
      if (!health) return;
      health.retry();
    }
    setMessage('已重试实时渲染');
  };
  const forgetFailures = () => {
    if (props.onClearRenderFailures) props.onClearRenderFailures();
    else {
      const health = getPanelBus().get().health;
      if (!health) return;
      health.clearFailures();
    }
    setMessage('已清除失败记忆');
  };
  const dismissMediaFailure = () => {
    getPanelBus().get().media?.clear();
    setMediaFailure(null); // 立即隐藏；真实 handler 也会经订阅推送 null
  };

  return (
    <div className="wss-root">
      {/* Hero：大预览 + 标题/类型/渲染状态 + 主操作，作为面板视觉锚点 */}
      <section className="wss-section wss-hero" aria-label="当前壁纸">
        <div className="wss-hero-media" data-empty={!currentWallpaper?.previewUrl}>
          {currentWallpaper?.previewUrl
            ? <img src={currentWallpaper.previewUrl} alt={currentTitle} />
            : <span className="wss-hero-empty">还没有选择壁纸</span>}
        </div>
        <div className="wss-hero-info">
          <div className="wss-current">
            <div className="wss-current-info">
              <span className="wss-current-label">当前壁纸</span>
              <span className="wss-current-name" title={currentTitle}>{currentTitle}</span>
            </div>
            <div className="wss-current-actions">
              <button type="button" className="wss-refresh" onClick={refreshWallpapers}>刷新</button>
              <button type="button" className="wss-cancel" onClick={() => select('')}>取消壁纸</button>
            </div>
          </div>
          <div className="wss-hero-meta">
            {currentWallpaper && <span className="wss-type-badge">{currentWallpaper.type.toUpperCase()}</span>}
            <span className="wss-hero-status" data-tone={heroStatus.tone}><i aria-hidden="true" />{heroStatus.text}</span>
            {currentWallpaper?.hasScene && <span className="wss-chip">scene.pkg</span>}
            <span className="wss-chip">{wallpapers.length} 张可用</span>
          </div>
        </div>
      </section>
      {/* 视频编码兜底：失败后在此告知原因与自救方式（只提示最近一条） */}
      {mediaFailure && (
        <section className="wss-alert wss-media-failure" data-kind={mediaFailure.kind} role="status">
          <p>{MEDIA_FAILURE_TEXT[mediaFailure.kind][mediaFailure.fallback]}</p>
          <button type="button" className="wss-media-dismiss" onClick={dismissMediaFailure}>知道了</button>
        </section>
      )}
      {/* 快捷导航：五组锚点，点击滚动定位（素材目录排在壁纸库后：首次配置就在首屏） */}
      <nav className="wss-nav" aria-label="壁纸设置快速定位">
        {[
          ['wss-anchor-library', '壁纸库'],
          ['wss-anchor-dirs', '素材目录'],
          ['wss-anchor-appearance', '外观'],
          ['wss-anchor-playback', '播放'],
          ['wss-anchor-advanced', '高级'],
        ].map(([id, label]) => (
          <button key={id} type="button" className="wss-nav-item" onClick={() => jumpTo(id)}>{label}</button>
        ))}
      </nav>
      <div className="wss-group" id="wss-anchor-library">

      {/* 壁纸库：工具栏（搜索/类型/收藏/隐藏/排序）+ 16:9 缩略图卡片（类型 chip 左下、选中 ✓ 右上） */}
      <section className="wss-section">
        <header className="wss-section-head">
          <h4 className="wss-section-title">壁纸库</h4>
          <span className="wss-section-hint">{wallpapers.length} 张</span>
        </header>
        {/* 我的媒体：自己的图片/视频（只引用不复制）。一处配置、一处状态、操作齐全，
            不再往「素材目录」卡里塞第二个路径。 */}
        <div className="wss-my-media" data-configured={customMediaPath ? 'true' : 'false'}>
          <div className="wss-my-media-info">
            <span className="wss-my-media-title">我的媒体</span>
            {customMediaPath ? (
              <>
                <span className="wss-my-media-path" title={customMediaPath}>{customMediaPath}</span>
                {customImageCount + customVideoCount > 0
                  ? <span className="wss-my-media-stat">{customImageCount} 张图片 · {customVideoCount} 个视频</span>
                  : <span className="wss-my-media-stat" data-tone="danger">没扫描到支持的图片/视频</span>}
              </>
            ) : (
              <span className="wss-my-media-path">还没有添加，用自己的图片或视频当壁纸（不复制文件）</span>
            )}
          </div>
          <div className="wss-my-media-actions">
            <button
              type="button"
              className="wss-pick-dir"
              onClick={() => pickAndAdd('dir')}
              disabled={picking !== null}
              title="选择一个文件夹（只扫描一层）"
            >
              {picking === 'dir' ? '等待选择…' : customMediaPath ? '更换文件夹' : '添加文件夹'}
            </button>
            <button
              type="button"
              className="wss-pick-file"
              onClick={() => pickAndAdd('file')}
              disabled={picking !== null}
              title="选择一个图片或视频文件"
            >
              {picking === 'file' ? '等待选择…' : '添加文件'}
            </button>
            {customMediaPath && (
              <>
                <button type="button" className="wss-media-reveal" onClick={() => reveal('custom')}>打开目录</button>
                <button type="button" className="wss-media-clear" onClick={clearCustomMedia}>移除</button>
              </>
            )}
          </div>
        </div>
        {/* 壁纸库为空时工具栏（搜索/筛选）没有可操作对象，直接隐藏，把首屏留给素材目录卡 */}
        {wallpapers.length > 0 && (
        <div className="wss-library-tools">
          <div className="wss-search-row">
            <input
              type="search"
              className="wss-search"
              placeholder="搜索壁纸标题"
              aria-label="搜索壁纸标题"
              value={filter.query}
              onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
            />
            <select
              className="wss-sort"
              aria-label="排序方式"
              value={filter.sort}
              onChange={(e) => {
                const sort = e.target.value as LibraryFilter['sort'];
                setFilter((f) => ({ ...f, sort }));
                // 面板开着时选中壁纸由 index.ts 写入最近使用；切到该排序时只重读 recent（保留会话内收藏/隐藏）。
                if (sort === 'recent') setLibState((prev) => ({ ...prev, recent: loadLibraryState().recent }));
              }}
            >
              <option value="default">默认排序</option>
              <option value="recent">最近使用</option>
              <option value="title">标题排序</option>
            </select>
          </div>
          <div className="wss-filter-row">
            <select
              className="wss-type-filter"
              aria-label="按类型筛选"
              value={filter.types[0] ?? 'all'}
              onChange={(e) => setFilter((f) => ({
                ...f,
                types: e.target.value === 'all' ? [] : [e.target.value as WallpaperKind],
              }))}
            >
              <option value="all">全部类型</option>
              <option value="scene">SCENE</option>
              <option value="video">VIDEO</option>
              <option value="web">WEB</option>
              <option value="image">IMAGE</option>
              <option value="preset">PRESET</option>
            </select>
            <label className="wss-tool">
              <input
                type="checkbox"
                className="wss-fav-only"
                checked={filter.favoritesOnly}
                onChange={(e) => setFilter((f) => ({ ...f, favoritesOnly: e.target.checked }))}
              />
              仅收藏
            </label>
            <label className="wss-tool" title="只显示自己添加的图片/视频">
              <input
                type="checkbox"
                className="wss-custom-only"
                checked={filter.customOnly}
                onChange={(e) => setFilter((f) => ({ ...f, customOnly: e.target.checked }))}
              />
              仅本地
            </label>
            <label className="wss-tool">
              <input
                type="checkbox"
                className="wss-show-hidden"
                checked={filter.showHidden}
                onChange={(e) => setFilter((f) => ({ ...f, showHidden: e.target.checked }))}
              />
              显示已隐藏
            </label>
          </div>
        </div>
        )}
        <div className="wss-grid">
          {visibleWallpapers.map((w) => {
            const selected = settings?.selectedWallpaperId === w.id;
            const favorite = libState.favorites.has(w.id);
            const hidden = libState.hidden.has(w.id);
            return (
              <div key={w.id} className="wss-thumb-wrap">
                <button
                  type="button"
                  className={'wss-thumb' + (selected ? ' wss-selected' : '')}
                  data-id={w.id}
                  title={w.title}
                  aria-pressed={selected}
                  onClick={() => select(w.id)}
                >
                  <span className="wss-thumb-media">
                    {w.previewUrl
                      ? <img src={w.previewUrl} alt={w.title} loading="lazy" />
                      : w.type === 'video' && w.fileUrl
                        ? <LazyVideoThumb src={w.fileUrl} title={w.title} />
                        : <span className="wss-no-preview">无预览</span>}
                    <span className="wss-badge">{w.type.toUpperCase()}</span>
                    {w.source === 'custom' && <span className="wss-local-tag">本地</span>}
                    {selected && <span className="wss-check" aria-hidden="true">✓</span>}
                  </span>
                  <span className="wss-thumb-title">{w.title}</span>
                </button>
                {/* 收藏/隐藏是卡片的兄弟节点（避免按钮嵌套）；stopPropagation 兜底不触发选壁纸 */}
                <span className="wss-thumb-actions">
                  <button
                    type="button"
                    className={'wss-fav' + (favorite ? ' wss-fav-on' : '')}
                    data-id={w.id}
                    title={favorite ? '取消收藏' : '收藏'}
                    aria-label={favorite ? '取消收藏' : '收藏'}
                    aria-pressed={favorite}
                    onClick={(e) => {
                      e.stopPropagation();
                      setLibState((prev) => toggleFavorite(w.id, prev));
                    }}
                  >
                    {favorite ? '★' : '☆'}
                  </button>
                  <button
                    type="button"
                    className={'wss-hide' + (hidden ? ' wss-hide-on' : '')}
                    data-id={w.id}
                    title={hidden ? '取消隐藏' : '隐藏这张壁纸'}
                    aria-label={hidden ? '取消隐藏' : '隐藏这张壁纸'}
                    onClick={(e) => {
                      e.stopPropagation();
                      setLibState((prev) => toggleHidden(w.id, prev));
                    }}
                  >
                    {hidden ? '↺' : '✕'}
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        {wallpapers.length === 0 && dirsConfigured && (
          <p className="wss-empty">目录里没有找到壁纸：确认路径正确后点「刷新」。</p>
        )}
        {wallpapers.length > 0 && visibleWallpapers.length === 0 && (
          <p className="wss-empty">没有匹配的壁纸（隐藏 {libState.hidden.size} 张）</p>
        )}
        {/* 素材目录：从「高级」提到壁纸库内（首次安装最需要的就是它）。
            未配置时默认展开；输入框 / 保存 / 自动探测 / 候选列表的 wss-* 契约保持不变。 */}
        <details
          className="wss-details wss-dirs"
          id="wss-anchor-dirs"
          open={dirsOpen}
          onToggle={(e) => setDirsOpen((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary className="wss-details-head">
            <span className="wss-details-title">素材目录</span>
            <span className="wss-details-hint">{dirsConfigured ? '已配置' : '未配置'}</span>
          </summary>
          <div className="wss-details-body">
          {/* 首次安装（空库 + 未配置）时这张卡就是引导卡：说明 + 探测/手填一站式。
              不再另起一张「首次配置」卡——同一件事拆成两个部分会让探测结果与输入框重复。 */}
          {!dirsConfigured && (
            <p className="wss-dirs-lead">
              第一次使用：插件不会自己找到 Steam 里的壁纸。先指定 Wallpaper Engine 的素材目录
              （workshop，AppID 431960）——点「自动探测」，或按下面「怎么找」手动填写。
            </p>
          )}
          <p className="wss-section-desc">填 Wallpaper Engine 的两个目录；留空 = 未配置；也可以直接点「自动探测」采用探测结果。</p>
          <label className="wss-field">
            <span className="wss-field-label">壁纸目录（workshop）</span>
            <input
              className="wss-dir-workshop"
              value={wallpaperDir}
              placeholder="例如 D:/Steam/steamapps/workshop/content/431960"
              onChange={(e) => setWallpaperDir(e.target.value)}
            />
            <span className="wss-field-hint">steamapps/workshop/content/431960（431960 = Wallpaper Engine 的 AppID）</span>
          </label>
          <label className="wss-field">
            <span className="wss-field-label">引擎目录（particle 纹理）</span>
            <input
              className="wss-dir-assets"
              value={weAssetsDir}
              placeholder="例如 D:/Steam/steamapps/common/wallpaper_engine"
              onChange={(e) => setWeAssetsDir(e.target.value)}
            />
            <span className="wss-field-hint">steamapps/common/wallpaper_engine（读 WE 内置纹理；可先留空）</span>
          </label>
          <div className="wss-dir-actions">
            <button type="button" className="wss-save-dirs" onClick={saveDirs}>保存路径</button>
            <button type="button" className="wss-probe" onClick={runProbe} disabled={probing}>{probing ? '探测中…' : '自动探测'}</button>
          </div>
          {probe && (
            <div className="wss-probe-result">
              <h5 className="wss-subtitle">探测到的壁纸目录</h5>
              {probe.workshop.map((c) => (
                <div key={c.path} className="wss-candidate" data-kind="workshop">
                  <span className="wss-candidate-path" title={c.path}>{c.path}</span>
                  <span className={c.exists ? 'wss-exists' : 'wss-missing'}>{c.exists ? '存在' : '不存在'}</span>
                  <button type="button" className="wss-adopt" data-path={c.path} onClick={() => adopt(c.path, 'wallpaperDir')}>采用</button>
                </div>
              ))}
              <h5 className="wss-subtitle">探测到的引擎目录</h5>
              {probe.assets.map((c) => (
                <div key={c.path} className="wss-candidate" data-kind="assets">
                  <span className="wss-candidate-path" title={c.path}>{c.path}</span>
                  <span className={c.exists ? 'wss-exists' : 'wss-missing'}>{c.exists ? '存在' : '不存在'}</span>
                  <button type="button" className="wss-adopt" data-path={c.path} onClick={() => adopt(c.path, 'weAssetsDir')}>采用</button>
                </div>
              ))}
            </div>
          )}
          <details className="wss-setup-help">
            <summary className="wss-setup-help-head">怎么找这两个目录？</summary>
            <ul className="wss-setup-help-list">
              <li>
                壁纸目录：Steam 库 → 右键 Wallpaper Engine →「管理」→「浏览本地文件」；
                workshop 路径形如 <code>steamapps/workshop/content/431960</code>。
              </li>
              <li>
                引擎目录：Wallpaper Engine 安装目录（例如{' '}
                <code>D:/Steam/steamapps/common/wallpaper_engine</code>），用来读粒子 / 效果纹理；
                只填壁纸目录也能先选壁纸。
              </li>
            </ul>
          </details>
          </div>
        </details>
      </section>
      {/* 壁纸属性（v0.9 四类型）：bool/slider/color/combo；slider/color 防抖提交，bool/combo 即时；
          提交后写 localStorage 并重装配当前壁纸（渲染器装配时读取属性值）。 */}
      {selectedIsScene && visibleProperties.length > 0 && (
        <section className="wss-section wss-userprops">
          <header className="wss-section-head">
            <h4 className="wss-section-title">壁纸属性</h4>
            <span className="wss-section-hint">当前壁纸</span>
          </header>
          <p className="wss-section-desc">切换后生效（会重新装配当前壁纸）。</p>
          <div className="wss-userprops-list">
            {visibleProperties.map((property) => {
              // condition 依赖其它属性的当前值；不满足时控件禁用并标灰。
              const enabled = propertyConditionMet(property.condition, propValues);
              const disabledTitle = enabled ? undefined : '条件不满足，此属性暂不可用';
              const labelNode = (
                <span className="wss-userprop-label">
                  {property.label}
                  {!enabled && <span className="wss-userprop-hint">（条件不满足）</span>}
                </span>
              );
              const resetNode = (
                <button
                  type="button"
                  className="wss-userprop-reset"
                  data-key={property.key}
                  disabled={!enabled}
                  title={disabledTitle}
                  onClick={() => resetProperty(property)}
                >
                  恢复默认
                </button>
              );
              const current = propValues[property.key] ?? property.value;
              if (property.type === 'bool') {
                const checked = typeof current === 'boolean' ? current : property.value;
                return (
                  <div key={property.key} className="wss-userprop-item" data-key={property.key} data-disabled={enabled ? undefined : 'true'}>
                    <label className="wss-row wss-userprop-main">
                      {labelNode}
                      <input
                        type="checkbox"
                        className="wss-userprop"
                        data-key={property.key}
                        checked={checked}
                        disabled={!enabled}
                        title={disabledTitle}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setPropertyValue(property.key, next);
                          commitProperty(property.key, next);
                        }}
                      />
                    </label>
                    {resetNode}
                  </div>
                );
              }
              if (property.type === 'slider') {
                const value = typeof current === 'number' && Number.isFinite(current) ? current : property.value;
                return (
                  <div key={property.key} className="wss-userprop-item" data-key={property.key} data-disabled={enabled ? undefined : 'true'}>
                    <label className="wss-slider wss-userprop-main">
                      <span className="wss-slider-head">
                        {labelNode}
                        <span className="wss-userprop-value">{formatSliderValue(value, property)}</span>
                      </span>
                      <input
                        type="range"
                        className="wss-userprop"
                        data-key={property.key}
                        min={property.min}
                        max={property.max}
                        step={sliderStep(property)}
                        value={value}
                        disabled={!enabled}
                        title={disabledTitle}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setPropertyValue(property.key, next);
                          scheduleCommit(property.key, next);
                        }}
                        onPointerUp={() => flushCommit(property.key)}
                        onBlur={() => flushCommit(property.key)}
                      />
                    </label>
                    {resetNode}
                  </div>
                );
              }
              if (property.type === 'color') {
                const value = typeof current === 'string' ? current : property.value;
                return (
                  <div key={property.key} className="wss-userprop-item" data-key={property.key} data-disabled={enabled ? undefined : 'true'}>
                    <label className="wss-row wss-userprop-main">
                      {labelNode}
                      <input
                        type="color"
                        className="wss-userprop"
                        data-key={property.key}
                        value={colorTripletToHex(value)}
                        disabled={!enabled}
                        title={disabledTitle}
                        onChange={(e) => {
                          const next = hexToColorTriplet(e.target.value);
                          setPropertyValue(property.key, next);
                          scheduleCommit(property.key, next);
                        }}
                        onPointerUp={() => flushCommit(property.key)}
                        onBlur={() => flushCommit(property.key)}
                      />
                    </label>
                    {resetNode}
                  </div>
                );
              }
              const value = typeof current === 'string' ? current : property.value;
              return (
                <div key={property.key} className="wss-userprop-item" data-key={property.key} data-disabled={enabled ? undefined : 'true'}>
                  <label className="wss-row wss-userprop-main">
                    {labelNode}
                    <select
                      className="wss-userprop wss-userprop-select"
                      data-key={property.key}
                      value={value}
                      disabled={!enabled}
                      title={disabledTitle}
                      onChange={(e) => {
                        const next = e.target.value;
                        setPropertyValue(property.key, next);
                        commitProperty(property.key, next);
                      }}
                    >
                      {property.options.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  {resetNode}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {/* 系统音频（v0.9 P1）：仅 supportsaudioprocessing 的 scene 壁纸；浏览器授权后驱动音频可视化。 */}
      {selectedIsScene && audioProcessing && (
        <section className="wss-section wss-sysaudio">
          <header className="wss-section-head">
            <h4 className="wss-section-title">系统音频</h4>
            <span className="wss-section-hint">仅浏览器</span>
          </header>
          <p className="wss-section-desc">
            用系统播放的声音驱动壁纸的音频可视化。点下面按钮后，在浏览器弹窗里选择「整个屏幕」并勾选「共享音频」；
            共享期间会持续采集系统声音（不上传、不落盘），可随时停止。桌面版 App 受宿主权限限制不可用，
            请用浏览器打开本 GUI 地址后使用。
          </p>
          <div className="wss-row">
            {systemAudioState === 'active' ? (
              <button className="wss-sysaudio-stop" onClick={stopSystemAudio}>停止系统音频</button>
            ) : (
              <button
                className="wss-sysaudio-start"
                disabled={systemAudioState === 'starting'}
                onClick={() => { void startSystemAudio(); }}
              >
                {systemAudioState === 'starting' ? '等待授权…' : '启用系统音频（需授权）'}
              </button>
            )}
          </div>
          {systemAudioError && <p className="wss-section-desc wss-sysaudio-error">{systemAudioErrorMessage(systemAudioError)}</p>}
        </section>
      )}
      </div>
      <div className="wss-group">
      {/* 显示效果拆成四张同级卡片（2026-11-17 统一「一张卡 = 一个主题」）：壁纸画面 / 对话区 / 光晕 / 媒体集成 */}
      {settings && (
        <>
        <section className="wss-section" id="wss-anchor-appearance">
          <header className="wss-section-head">
            <h4 className="wss-section-title">壁纸画面</h4>
            <span className="wss-section-hint">整张壁纸</span>
          </header>
          <div className="wss-effects">
              <label className="wss-slider">
                <span className="wss-slider-head">
                  <span>遮罩不透明度</span>
                  <span className="wss-effect-value">{settings.overlayOpacity.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  className="wss-overlay-opacity"
                  min={SETTINGS_SPEC.overlayOpacity.min}
                  max={SETTINGS_SPEC.overlayOpacity.max}
                  step={0.01}
                  value={settings.overlayOpacity}
                  onChange={(e) => applyRuntime({ overlayOpacity: Number(e.target.value) })}
                />
              </label>
              <label className="wss-row">
                <input
                  type="checkbox"
                  className="wss-blur-enabled"
                  checked={settings.blurEnabled}
                  onChange={(e) => {
                    const on = e.target.checked;
                    // 半径 0 时打开没有视觉效果：补默认 12（2026-11-17）
                    if (on && settings.blurRadius < 1) applyRuntime({ blurEnabled: true, blurRadius: SETTINGS_DEFAULTS.blurRadius });
                    else applyRuntime({ blurEnabled: on });
                  }}
                />
                背景模糊
              </label>
              <label className="wss-slider">
                <span className="wss-slider-head">
                  <span>模糊半径</span>
                  <span className="wss-effect-value">{settings.blurRadius} px</span>
                </span>
                <input
                  type="range"
                  className="wss-blur-radius"
                  min={SETTINGS_SPEC.blurRadius.min}
                  max={SETTINGS_SPEC.blurRadius.max}
                  step={1}
                  value={settings.blurRadius}
                  disabled={!settings.blurEnabled}
                  onChange={(e) => {
                    const radius = Number(e.target.value);
                    // 拖到 0 = 关闭整张壁纸模糊（避免「开着但 0px」的死状态）
                    if (radius < 1) applyRuntime({ blurRadius: 0, blurEnabled: false });
                    else applyRuntime({ blurRadius: radius });
                  }}
                />
              </label>
              <label className="wss-row">
                <span>画面适配</span>
                <select
                  className="wss-fit-mode"
                  value={settings.fitMode}
                  onChange={(e) => applyRuntime({ fitMode: e.target.value as FitMode })}
                >
                  <option value="cover">裁剪铺满</option>
                  <option value="contain">完整显示（可能留边）</option>
                  <option value="stretch">拉伸铺满</option>
                </select>
              </label>
              <label className="wss-row">
                <input
                  type="checkbox"
                  className="wss-kenburns"
                  checked={settings.kenBurns}
                  onChange={(e) => applyRuntime({ kenBurns: e.target.checked })}
                />
                Ken Burns 缓慢缩放
              </label>
            </div>
        </section>
        {/* 内容区：会话列 + 面板页内容列，不压暗壁纸（与上面的「整张壁纸模糊」是两件事） */}
        <section className="wss-section wss-section-accent">
          <header className="wss-section-head">
            <h4 className="wss-section-title">内容区</h4>
            <span className="wss-section-hint">会话列 + 面板页</span>
          </header>
          <div className="wss-effects">
              <label className="wss-row">
                <input
                  type="checkbox"
                  className="wss-chat-glass"
                  checked={settings.chatGlassEnabled}
                  onChange={(e) => {
                    const on = e.target.checked;
                    // 强度 ≤5% 几乎不可见：打开时补默认 45（2026-11-17）
                    if (on && settings.chatGlassStrength <= 5) applyRuntime({ chatGlassEnabled: true, chatGlassStrength: SETTINGS_DEFAULTS.chatGlassStrength });
                    else applyRuntime({ chatGlassEnabled: on });
                  }}
                />
                内容区毛玻璃
              </label>
              <label className="wss-slider">
                <span className="wss-slider-head">
                  <span>毛玻璃强度</span>
                  <span className="wss-effect-value">{settings.chatGlassStrength}%</span>
                </span>
                <input
                  type="range"
                  className="wss-chat-glass-strength"
                  min={SETTINGS_SPEC.chatGlassStrength.min}
                  max={SETTINGS_SPEC.chatGlassStrength.max}
                  step={1}
                  value={settings.chatGlassStrength}
                  disabled={!settings.chatGlassEnabled}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    // 强度 ≤5% 视为关（避免「开着但看不见」的死状态）
                    if (v <= 5) applyRuntime({ chatGlassStrength: v, chatGlassEnabled: false });
                    else applyRuntime({ chatGlassStrength: v });
                  }}
                />
              </label>
              {settings.chatGlassEnabled && (
                <p className="wss-section-desc wss-glass-hint">
                  {settings.overlayOpacity > 0 ? (
                    <>
                      毛玻璃负责内容列（会话列与自动化任务等面板页）的可读性，面板页最低按 45% 计；上面的「遮罩不透明度」压暗的是<b>整张壁纸</b>，想让壁纸恢复原亮度可以
                      <button
                        type="button"
                        className="wss-glass-scrim-zero"
                        onClick={() => applyRuntime({ overlayOpacity: 0 })}
                      >
                        设为 0
                      </button>
                      。
                    </>
                  ) : (
                    <>毛玻璃已开启，遮罩为 0 —— 壁纸保持原亮度。</>
                  )}
                </p>
              )}
            </div>
        </section>
        <section className="wss-section">
          <header className="wss-section-head">
            <h4 className="wss-section-title">光晕</h4>
            <span className="wss-section-hint">仅 scene 壁纸</span>
          </header>
          <div className="wss-effects">
            <label className="wss-glow-row">
              <input
                type="checkbox"
                checked={settings.glowEnabled}
                onChange={(e) => applyRuntime({ glowEnabled: e.target.checked })}
              />
              光晕（立即生效）
            </label>
            {/* 阈值：bright-pass 的亮度门槛（0–0.99）；强度：辉光回叠倍率（0–4） */}
            <label className="wss-slider">
              <span className="wss-slider-head">
                <span>阈值</span>
                <span className="wss-value">{settings.glowThreshold.toFixed(2)}</span>
              </span>
              <input
                type="range"
                className="wss-glow-threshold"
                min={SETTINGS_SPEC.glowThreshold.min}
                max={SETTINGS_SPEC.glowThreshold.max}
                step={0.01}
                value={settings.glowThreshold}
                onChange={(e) => applyRuntime({ glowThreshold: Number(e.target.value) })}
              />
            </label>
            <label className="wss-slider">
              <span className="wss-slider-head">
                <span>强度</span>
                <span className="wss-value">{settings.glowStrength.toFixed(2)}</span>
              </span>
              <input
                type="range"
                className="wss-glow-strength"
                min={SETTINGS_SPEC.glowStrength.min}
                max={SETTINGS_SPEC.glowStrength.max}
                step={0.05}
                value={settings.glowStrength}
                onChange={(e) => applyRuntime({ glowStrength: Number(e.target.value) })}
              />
            </label>
            </div>
        </section>
        {/* 媒体集成（spec §4.5：显示效果组）：开关 + 状态/隐私说明。状态行在未选壁纸时也可读；
            失败 reason（非 Windows / 无 PowerShell / watcher 失败）换成对应提示，不显示曲目信息。 */}
        <section className="wss-section">
          <header className="wss-section-head">
            <h4 className="wss-section-title">媒体集成</h4>
            <span className="wss-section-hint">Windows · 只读</span>
          </header>
          <div className="wss-media-block">
            <label className="wss-glow-row">
              <input
                type="checkbox"
                className="wss-media-integration"
                checked={settings.mediaIntegrationEnabled}
                onChange={(e) => applyRuntime({ mediaIntegrationEnabled: e.target.checked })}
              />
              媒体集成（显示本机播放的歌曲封面/歌名）
            </label>
            <p
              className="wss-section-desc wss-media-status"
              data-state={!mediaEnabled ? 'disabled' : (mediaStatus?.reason ?? 'no-session')}
            >
              {mediaIntegrationHint(mediaEnabled, mediaStatus)}
            </p>
          </div>
        </section>
        </>
      )}
      {/* 自动轮播（v0.8）：开启后按间隔自动切换；收藏 ≥2 张时只轮播收藏，池不足 2 张时明示原因。 */}
      {settings && (
        <section className="wss-section" id="wss-anchor-playback">
          <header className="wss-section-head">
            <h4 className="wss-section-title">轮播</h4>
            <span className="wss-section-hint">自动切换</span>
          </header>
          <div className="wss-rotation">
            <label className="wss-glow-row">
              <input
                type="checkbox"
                className="wss-rotation-enabled"
                checked={settings.rotationEnabled}
                onChange={(e) => applyRuntime({ rotationEnabled: e.target.checked })}
              />
              自动轮播
            </label>
            <label className="wss-row">
              <span>切换间隔</span>
              <select
                className="wss-rotation-interval"
                value={String(settings.rotationIntervalMs)}
                onChange={(e) => applyRuntime({ rotationIntervalMs: Number(e.target.value) })}
              >
                {/* 非面板写入的自定义间隔也如实显示（不静默归一到最近档位） */}
                {!ROTATION_INTERVAL_OPTIONS.some((o) => o.ms === settings.rotationIntervalMs) && (
                  <option value={String(settings.rotationIntervalMs)}>
                    {formatRotationInterval(settings.rotationIntervalMs)}
                  </option>
                )}
                {ROTATION_INTERVAL_OPTIONS.map((o) => (
                  <option key={o.ms} value={String(o.ms)}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="wss-row">
              <span>切换顺序</span>
              <select
                className="wss-rotation-order"
                value={normalizeRotationOrder(settings.rotationOrder)}
                onChange={(e) => applyRuntime({ rotationOrder: e.target.value as RotationOrder })}
              >
                <option value="sequential">顺序</option>
                <option value="random">随机</option>
              </select>
            </label>
            <p className="wss-section-desc wss-rotation-status" data-state={rotationPoolSize < 2 ? 'empty' : 'ready'}>
              {rotationStatus}
            </p>
          </div>
        </section>
      )}
      </div>
      <div className="wss-advanced" id="wss-anchor-advanced">
      {/* 声音（2026-11-04）：壁纸音效从「性能与省电」移出独立成卡；视频壁纸音轨复用同一开关，
          无音轨素材给提示（hasAudio 由 host 扫描 mp4 探测）。开机动画声音在「开机动画」页单独设置。 */}
      {settings && (
        <details className="wss-details">
          <summary className="wss-details-head">
            <span className="wss-details-title">声音</span>
            <span className="wss-details-hint">音效 · 视频</span>
          </summary>
          <div className="wss-details-body">
          <p className="wss-section-desc">壁纸音效包含 scene 壁纸的音效对象、视频壁纸音轨与 web 壁纸页内媒体；关掉即静音（画面照常播放）。</p>
          <div className="wss-sound-row">
            <label className="wss-glow-row">
              <input
                type="checkbox"
                className="wss-sound"
                checked={settings.soundEnabled}
                onChange={(e) => applyRuntime({ soundEnabled: e.target.checked })}
              />
              壁纸音效
            </label>
          </div>
          <label className="wss-slider">
            <span className="wss-slider-head">
              <span>音量</span>
              <span className="wss-effect-value">{Math.round((settings.soundVolume ?? SETTINGS_DEFAULTS.soundVolume) * 100)}%</span>
            </span>
            <input
              type="range"
              className="wss-sound-volume"
              min={SETTINGS_SPEC.soundVolume.min}
              max={SETTINGS_SPEC.soundVolume.max}
              step={0.05}
              value={settings.soundVolume ?? SETTINGS_DEFAULTS.soundVolume}
              onChange={(e) => applyRuntime({ soundVolume: Number(e.target.value) })}
            />
          </label>
          {currentWallpaper?.type === 'video' && currentWallpaper.hasAudio === false && (
            <p className="wss-section-desc wss-sound-hint">当前视频壁纸没有音轨，开启声音也不会出声。</p>
          )}
          </div>
        </details>
      )}
      {/* 性能与省电：同一张卡片；wss-power 仍只含两个复选框（画质档位是 select） */}
      {settings && (
        <details className="wss-details">
          <summary className="wss-details-head">
            <span className="wss-details-title">性能与省电</span>
            <span className="wss-details-hint">暂停 · 画质</span>
          </summary>
          <div className="wss-details-body">
          <div className="wss-power">
            <label className="wss-glow-row">
              <input
                type="checkbox"
                checked={settings.paused}
                onChange={(e) => applyRuntime({ paused: e.target.checked })}
              />
              暂停壁纸（省电）
            </label>
            <label className="wss-glow-row">
              <input
                type="checkbox"
                checked={settings.pauseOnHidden}
                onChange={(e) => applyRuntime({ pauseOnHidden: e.target.checked })}
              />
              切到后台时自动暂停
            </label>
            <label className="wss-row">
              <span>画质档位</span>
              <select
                className="wss-quality"
                value={String(settings.qualityScale)}
                onChange={(e) => applyRuntime({ qualityScale: Number(e.target.value) })}
              >
                <option value="1">原生（1×）</option>
                <option value="0.75">省显存（0.75×）</option>
                <option value="0.5">最省（0.5×）</option>
              </select>
            </label>
          </div>
          </div>
        </details>
      )}
      {/* 文字可读性（2026-10-01，用户报告「某些壁纸文字看不清」）：贴壁纸的文字可手动指定颜色
          （自动跟随壁纸亮度 / 白 / 黑 / 自定义），并可选描边（对立色阴影，背景花哨时最有效）。
          改动经 applyRuntime → onRuntimeSettings 立即下发（index.ts 转 controller.applyTextStyle），
          不必重选壁纸；被描边作用的只有贴壁纸的透明文字，实底气泡/卡片不受影响。 */}
      {settings && (
        <details className="wss-details">
          <summary className="wss-details-head">
            <span className="wss-details-title">文字可读性</span>
            <span className="wss-details-hint">颜色 · 描边</span>
          </summary>
          <div className="wss-details-body">
          <p className="wss-section-desc">贴壁纸的文字（消息正文、标题、链接、聊天栏）看不清时，可固定文字颜色；背景花哨时开一点描边最有效。</p>
          <div className="wss-textcolor">
            <label className="wss-row">
              <span>文字颜色</span>
              <select
                className="wss-textcolor-mode"
                value={normalizeMode(settings.textColorMode)}
                onChange={(e) => applyRuntime({ textColorMode: e.target.value })}
              >
                <option value="auto">自动（跟随壁纸亮度）</option>
                <option value="white">白色</option>
                <option value="black">黑色</option>
                <option value="custom">自定义…</option>
              </select>
            </label>
            {normalizeMode(settings.textColorMode) === 'custom' && (
              <label className="wss-row">
                <span>自定义颜色</span>
                <input
                  type="color"
                  className="wss-textcolor-custom"
                  value={normalizeHexColor(settings.textColor)}
                  onChange={(e) => applyRuntime({ textColor: e.target.value })}
                />
              </label>
            )}
            <label className="wss-slider">
              <span className="wss-slider-head">
                <span>文字描边</span>
                <span className="wss-value">{outlineLabel(settings.textOutline)}</span>
              </span>
              <input
                type="range"
                className="wss-textcolor-outline"
                min={0}
                max={TEXT_OUTLINE_MAX}
                step={1}
                value={normalizeOutlineLevel(settings.textOutline)}
                onChange={(e) => applyRuntime({ textOutline: Number(e.target.value) })}
              />
            </label>
          </div>
          </div>
        </details>
      )}
      {/* 实时渲染：状态行 + 重试/清除入口。—— 放在面板最末：它不是日常操作，
          只在「scene 壁纸渲染不出来」时才是用户唯一的自救入口。 */}
      <details className="wss-details" data-tone={liveState}>
        <summary className="wss-details-head">
          <span className="wss-details-title">实时渲染</span>
          <span className="wss-details-hint" data-tone={liveState}>{liveState === 'ok' ? '正常' : liveState === 'failed' ? '需要处理' : '待机'}</span>
        </summary>
        <div className="wss-details-body">
        <div className="wss-live-status" data-state={liveState}>
          <p className="wss-section-desc wss-live-current">{liveCurrent}</p>
          {liveMemory && <p className="wss-section-desc wss-live-memory">{liveMemory}</p>}
        </div>
        {envIssues.map((issue) => (
          <p
            key={issue.key}
            className="wss-section-desc wss-env-issue"
            data-tone={issue.tone}
            data-issue={issue.key}
          >
            {issue.text}
          </p>
        ))}
        {videoHealth && (
          <p className="wss-section-desc wss-video-health" data-state={videoHealth.state}>
            视频壁纸：{formatVideoHealthLine(videoHealth)}
          </p>
        )}
        <div className="wss-row">
          <button type="button" className="wss-live-retry" onClick={retryLive}>重试实时渲染</button>
          <button type="button" className="wss-live-forget" onClick={forgetFailures}>清除失败记忆</button>
        </div>
        </div>
      </details>
      {/* 关于：常驻的 Star / 反馈 / 文档入口。放面板最末，不打扰日常操作。 */}
      <section className="wss-section wss-about" aria-label="关于">
        <header className="wss-section-head">
          <h4 className="wss-section-title">关于</h4>
          <span className="wss-section-hint">MIT · 开源</span>
        </header>
        <p className="wss-section-desc">
          MIT 开源。如果它让你的界面好看了，点个 Star 就是最大的支持；哪张壁纸渲染不正常，带 Workshop ID 提个 Issue 即可。
        </p>
        <p className="wss-section-desc wss-about-version">版本 v{PLUGIN_VERSION}</p>
        <div className="wss-row">
          <button type="button" className="wss-diagnostics-copy" onClick={() => void copyDiagnostics()}>复制诊断信息</button>
        </div>
        <div className="wss-about-links">
          <a className="wss-about-link" data-primary="true" href="https://github.com/yu502950715yang/dsh-use-wallpaper" target="_blank" rel="noreferrer">⭐ Star 项目</a>
          <a className="wss-about-link" href="https://github.com/yu502950715yang/dsh-use-wallpaper/issues/new" target="_blank" rel="noreferrer">反馈问题</a>
          <a className="wss-about-link" href="https://github.com/yu502950715yang/dsh-use-wallpaper#readme" target="_blank" rel="noreferrer">使用文档</a>
        </div>
      </section>
      </div>
      {message && <p className="wss-message" role="status">{message}</p>}
    </div>
  );
}
