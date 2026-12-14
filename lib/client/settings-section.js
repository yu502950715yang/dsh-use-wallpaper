import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
// src/client/settings-section.tsx —— DSH 设置对话框 "壁纸" section。
// 通过 ctx.slots.register('settings.section', ...) 挂载（见 client/index.ts），
// 提供：壁纸网格切换 / 取消壁纸 / 壁纸目录与引擎目录配置（手动输入 + 自动探测）。
// 数据与动作经 props 注入（默认走真实 API），便于 jsdom 单测。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readClientSettings, writeClientSettings } from './settings.js';
import { fetchWallpaperProperties, readUserProperty, resetUserProperty, writeUserProperty, } from './wallpaper-properties.js';
import { parseColorTriplet, propertyConditionMet } from './user-bindings.js';
import { TEXT_OUTLINE_MAX, normalizeHexColor, normalizeMode, normalizeOutlineLevel, outlineLabel } from './text-color.js';
import { formatHealthLine } from './render-health.js';
import { filterLibrary, loadLibraryState, toggleFavorite, toggleHidden } from './library-view.js';
import { ROTATION_INTERVAL_OPTIONS, buildRotationPool, formatRotationInterval, normalizeRotationOrder } from './rotation.js';
import { PLUGIN_VERSION } from './version.js';
import { buildDiagnosticsText, copyText } from './diagnostics.js';
import { checkEnvironment, detectWebGL2 } from './env-check.js';
import { WALLPAPER_ROUTES, wallpaperListUrl, wallpaperRevealUrl, wallpaperPickUrl, customMediaRevealUrl } from '../shared/routes.js';
import { SETTINGS_DEFAULTS, SETTINGS_SPEC } from '../shared/settings-spec.js';
async function defaultFetchWallpapers(opts) {
    return (await fetch(wallpaperListUrl(opts?.refresh))).json();
}
async function defaultFetchProbe() {
    return (await fetch(WALLPAPER_ROUTES.probe)).json();
}
async function defaultRevealDir(target) {
    try {
        const url = target === 'custom' ? customMediaRevealUrl() : wallpaperRevealUrl(target.id);
        const resp = await fetch(url);
        const body = await resp.json().catch(() => null);
        if (resp.ok && body?.ok)
            return 'ok';
        if (resp.status === 501 || body?.error === 'unsupported')
            return 'unsupported';
        if (resp.status === 404 || body?.error === 'not-found')
            return 'not-found';
        return 'failed';
    }
    catch {
        return 'failed';
    }
}
async function defaultPickPath(mode) {
    try {
        const resp = await fetch(wallpaperPickUrl(mode));
        const body = await resp.json().catch(() => null);
        if (resp.ok && body?.ok)
            return { ok: true, path: String(body.path ?? '') };
        if (resp.status === 501 || body?.error === 'unsupported')
            return { ok: false, error: 'unsupported' };
        if (body?.error === 'timeout')
            return { ok: false, error: 'timeout' };
        if (body?.error === 'cancelled')
            return { ok: false, error: 'cancelled' };
        return { ok: false, error: 'failed' };
    }
    catch {
        return { ok: false, error: 'failed' };
    }
}
// 面板总线（P0-10）：8 个共享处理器槽位与健康/媒体订阅收口到可注入的 PanelBus 实例
// （index.ts 创建注入；测试可注入隔离实例）。组件经下列薄委托访问，不再有散落模块级变量。
import { PanelBus } from './panel-bus.js';
let currentBus = null;
/** 注入面板总线（null = 卸载；下次访问自动建临时实例，保证组件不崩）。 */
export function setPanelBus(bus) { currentBus = bus; }
/** 当前总线（未注入时懒建临时实例——仅测试/异常路径会遇到）。 */
export function getPanelBus() { currentBus ??= new PanelBus(); return currentBus; }
// 失败原因文案（失败开放：不支持的宿主给明确指引，不假装成功）。
function systemAudioErrorMessage(failure) {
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
export function setWallpaperSelectHandler(fn) { getPanelBus().setHandlers({ onSelect: fn }); }
export function setWallpaperRuntimeHandler(fn) { getPanelBus().setHandlers({ onRuntimeSettings: fn }); }
export function setWallpaperReselectHandler(handler) { getPanelBus().setHandlers({ onReselect: handler }); }
export function setWallpaperSystemAudioHandlers(handlers) { getPanelBus().setHandlers({ systemAudio: handlers }); }
export function setWallpaperHealthHandler(handler) { getPanelBus().setHandlers({ health: handler }); }
export function subscribeWallpaperHealth(cb) { return getPanelBus().subscribeHealth(cb); }
export function notifyWallpaperHealth(snap) { getPanelBus().notifyHealth(snap); }
export function setWallpaperMediaHandler(handler) { getPanelBus().setHandlers({ media: handler }); }
export function subscribeWallpaperMedia(cb) { return getPanelBus().subscribeMedia(cb); }
export function notifyWallpaperMedia(failure) { getPanelBus().notifyMedia(failure); }
export function setWallpaperMediaIntegrationHandler(handler) { getPanelBus().setHandlers({ mediaIntegration: handler }); }
export function setWallpaperVideoHealthHandler(handler) { getPanelBus().setHandlers({ videoHealth: handler }); }
/** 状态行文案：分辨率 · 实测帧率 · 近 1s 丢帧 · 最近循环停顿 · 状态。 */
export function formatVideoHealthLine(h) {
    const res = h.videoWidth > 0 && h.videoHeight > 0 ? `${h.videoWidth}×${h.videoHeight}` : '分辨率未知';
    const parts = [`${res} · 实测 ${h.fps.toFixed(1)}fps`];
    if (h.droppedRecent > 0)
        parts.push(`近 1s 丢帧 ${h.droppedRecent}`);
    const lastStall = h.loopStallsMs[h.loopStallsMs.length - 1];
    if (lastStall !== undefined)
        parts.push(`最近循环停顿 ${Math.round(lastStall)}ms`);
    if (h.state === 'paused')
        parts.push('已暂停');
    else if (h.state === 'lost')
        parts.push('解码失败');
    else if (h.state === 'stalled')
        parts.push('缓冲中');
    return parts.join(' · ');
}
/** 面板状态行文案：启用时给隐私说明；失败 reason 给明确原因（不显示曲目信息）。 */
export function mediaIntegrationHint(enabled, status) {
    if (!enabled)
        return '媒体集成已关闭：不读取系统媒体会话，也不启动媒体进程。';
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
const weT = (s) => s;
// 还没选壁纸 / 还没推送过：状态行按「尚未渲染」呈现，不给 formatHealthLine 造一个假壁纸 id。
const EMPTY_HEALTH = { wallpaperId: '', ok: null, failure: null, timing: null };
// 按 kind × fallback 分档：只有真的显示了预览图才能说「已回退到预览图」；timeout 与 unsupported 仍需可区分。
const MEDIA_FAILURE_TEXT = {
    unsupported: {
        preview: '该视频壁纸解码失败（可能是 HEVC/H.265），已回退到预览图；建议改用 Chrome 或转换编码。',
        none: '该视频壁纸解码失败（可能是 HEVC/H.265），且没有可用的预览图；建议改用 Chrome 或转换编码。',
    },
    timeout: {
        preview: '视频壁纸加载超时：1.5 秒内没有出现首帧，已回退到预览图；建议改用 Chrome 或检查视频文件。',
        none: '视频壁纸加载超时：1.5 秒内没有出现首帧，且没有可用的预览图；建议改用 Chrome 或检查视频文件。',
    },
};
const KNOWN_USERPROP_TYPES = new Set(['bool', 'slider', 'color', 'combo']);
function isKnownUserProperty(property) {
    return KNOWN_USERPROP_TYPES.has(property.type);
}
/** 初值：localStorage 覆盖值（按类型校验）优先，否则壁纸默认值。 */
function initialPropertyValue(property, wallpaperId) {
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
function sliderStep(property) {
    return typeof property.step === 'number' && Number.isFinite(property.step) && property.step > 0
        ? property.step
        : (property.fraction === false ? 1 : 0.01);
}
function sliderDecimals(property) {
    if (typeof property.precision === 'number' && Number.isFinite(property.precision)) {
        return Math.min(10, Math.max(0, Math.floor(property.precision)));
    }
    const text = String(sliderStep(property));
    const exp = /e-(\d+)$/i.exec(text);
    if (exp)
        return Math.min(10, Number(exp[1]));
    const dot = text.indexOf('.');
    return dot >= 0 ? Math.min(10, text.length - dot - 1) : 0;
}
/** 显示值：fraction=false 取整；否则按 precision（缺省由 step 推导）补零。 */
function formatSliderValue(value, property) {
    return property.fraction === false ? String(Math.round(value)) : value.toFixed(sliderDecimals(property));
}
/** WE "r g b"（0-1）→ #rrggbb；非法值回退黑色。 */
function colorTripletToHex(value) {
    const rgb = parseColorTriplet(value) ?? [0, 0, 0];
    return '#' + rgb
        .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'))
        .join('');
}
/** #rrggbb → WE "r g b"（0-1，4 位小数足够 8-bit 往返）。 */
function hexToColorTriplet(hex) {
    const normalized = normalizeHexColor(hex, '#000000');
    const full = normalized.length === 4
        ? `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`
        : normalized;
    const component = (index) => {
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
function LazyVideoThumb({ src, title }) {
    const holder = useRef(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const el = holder.current;
        if (!el)
            return;
        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true);
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            if (!entries.some((e) => e.isIntersecting))
                return;
            setVisible(true);
            observer.disconnect();
        }, { rootMargin: '120px' });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    return (_jsx("span", { className: "wss-thumb-video", ref: holder, "data-title": title, children: visible && _jsx("video", { src: `${src}#t=1`, muted: true, playsInline: true, preload: "metadata" }) }));
}
export function WallpaperSettingsSection(props) {
    const fetchSettings = props.fetchSettings ?? readClientSettings;
    const writeSettings = props.writeSettings ?? writeClientSettings;
    const fetchWallpapers = props.fetchWallpapers ?? defaultFetchWallpapers;
    const fetchProbe = props.fetchProbe ?? defaultFetchProbe;
    const revealDir = props.revealDir ?? defaultRevealDir;
    const pickPathFn = props.pickPath ?? defaultPickPath;
    const fetchProperties = props.fetchProperties ?? fetchWallpaperProperties;
    const onSelect = props.onSelect ?? getPanelBus().get().onSelect ?? (() => { });
    const onReselect = props.onReselect ?? getPanelBus().get().onReselect ?? (() => { });
    const onRuntimeSettings = props.onRuntimeSettings ?? getPanelBus().get().onRuntimeSettings ?? (() => { });
    const [settings, setSettings] = useState(null);
    const [wallpapers, setWallpapers] = useState([]);
    const [probe, setProbe] = useState(null);
    const [probing, setProbing] = useState(false);
    // 素材目录卡展开状态：未配置时默认展开（首屏可见），用户手动切换后以用户为准。
    const [dirsOpen, setDirsOpen] = useState(false);
    const dirsInitialized = useRef(false);
    const [wallpaperDir, setWallpaperDir] = useState('');
    const [weAssetsDir, setWeAssetsDir] = useState('');
    const [customMediaPath, setCustomMediaPath] = useState('');
    // 正在等待哪一个系统对话框（'dir' | 'file' | null）：对话框可能开很久，按钮要进等待态。
    const [picking, setPicking] = useState(null);
    const [message, setMessage] = useState('');
    const [health, setHealth] = useState(props.health ?? null);
    // 媒体失败（视频解码）：handler 由 index.ts 注册，提示条在其卡片下方显示。
    const [mediaFailure, setMediaFailure] = useState(getPanelBus().get().media?.get() ?? null);
    // 媒体集成状态（面板状态行）：无推送通道，挂载时读一次 + 面板打开期间 1s 轮询（任务允许的最简口径）。
    const [mediaStatus, setMediaStatus] = useState(() => getPanelBus().get().mediaIntegration?.get() ?? null);
    // 视频壁纸播放状态（FPS/丢帧/循环停顿）：同样挂载时读一次 + 1s 轮询。
    const [videoHealth, setVideoHealth] = useState(null);
    // 壁纸库筛选状态：收藏/隐藏/最近使用来自 localStorage（挂载时读一次，操作后即时落盘）。
    const [libState, setLibState] = useState(loadLibraryState);
    // 壁纸用户属性（v0.9 四类型）：只对当前选中的 scene 壁纸拉取一次。
    const [properties, setProperties] = useState([]);
    // 系统音频（v0.9 P1）：audioProcessing = project.json supportsaudioprocessing；采集状态由共享 handler 驱动。
    const [audioProcessing, setAudioProcessing] = useState(false);
    const [systemAudioState, setSystemAudioState] = useState('idle');
    const [systemAudioError, setSystemAudioError] = useState(null);
    const [propValues, setPropValues] = useState({});
    // 属性提交防抖（slider/color）：每键一个定时器 + 待提交值；切壁纸/卸载时清理（避免写回上一张）。
    const commitTimers = useRef(new Map());
    const commitPending = useRef(new Map());
    const [filter, setFilter] = useState({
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
        for (const timer of commitTimers.current.values())
            clearTimeout(timer);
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
                fetchWallpapers().catch(() => []),
            ]);
            if (!alive)
                return;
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
        if (!settings || dirsInitialized.current)
            return;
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
            if (!alive)
                return;
            const items = Array.isArray(res?.properties) ? res.properties : [];
            setAudioProcessing(res?.audioProcessing === true);
            setProperties(items);
            const values = {};
            for (const p of items) {
                // text/未知类型不进面板；其余仍初始化（condition 可能引用未渲染的属性）。
                if (isKnownUserProperty(p))
                    values[p.key] = initialPropertyValue(p, selectedId);
            }
            setPropValues(values);
        })
            .catch(() => {
            if (!alive)
                return;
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
            const result = await getPanelBus().get().systemAudio.start();
            if (result === 'ok')
                setSystemAudioState('active');
            else {
                setSystemAudioState('idle');
                setSystemAudioError(result);
            }
        }
        catch {
            setSystemAudioState('idle');
            setSystemAudioError('error');
        }
    }, []);
    const stopSystemAudio = useCallback(() => {
        getPanelBus().get().systemAudio?.stop();
        setSystemAudioState('idle');
    }, []);
    // 选择/取消壁纸：同步回调（controller 立即生效）+ 持久化
    const select = useCallback((id) => {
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
    const applyRuntime = useCallback((patch) => {
        setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
        onRuntimeSettings(patch);
        void writeSettings(patch);
    }, [onRuntimeSettings, writeSettings]);
    // 用户属性提交：写 per-wallpaper 覆盖值后重装配当前壁纸（渲染器装配时读取）。
    const setPropertyValue = useCallback((key, value) => {
        setPropValues((prev) => ({ ...prev, [key]: value }));
    }, []);
    const commitProperty = useCallback((key, value) => {
        writeUserProperty(key, value, selectedId);
        onReselect(selectedId);
    }, [onReselect, selectedId]);
    // 属性防抖：300ms 内无新输入才提交一次；pointerup/blur 走 flush 立即提交（slider/color）。
    const cancelCommit = useCallback((key) => {
        const timer = commitTimers.current.get(key);
        if (timer !== undefined) {
            clearTimeout(timer);
            commitTimers.current.delete(key);
        }
        commitPending.current.delete(key);
    }, []);
    const flushCommit = useCallback((key) => {
        const pending = commitPending.current.get(key);
        cancelCommit(key);
        if (pending === undefined)
            return;
        commitProperty(key, pending);
    }, [cancelCommit, commitProperty]);
    const scheduleCommit = useCallback((key, value) => {
        commitPending.current.set(key, value);
        const timer = commitTimers.current.get(key);
        if (timer !== undefined)
            clearTimeout(timer);
        commitTimers.current.set(key, setTimeout(() => {
            commitTimers.current.delete(key);
            flushCommit(key);
        }, 300));
    }, [flushCommit]);
    // 恢复默认：删 per-id 覆盖键（必须带 id）→ 控件回默认值 → 重装配。
    const resetProperty = useCallback((property) => {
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
            if (ok === false) {
                setMessage('保存失败：设置未写入（详见控制台）');
                return;
            }
            setCustomMediaPath('');
            setSettings((prev) => (prev ? { ...prev, customMediaPath: '' } : prev));
            const list = await fetchWallpapers({ refresh: true }).catch(() => null);
            if (list)
                setWallpapers(list);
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
    const reveal = useCallback((target) => {
        void revealDir(target).then((outcome) => {
            if (outcome === 'ok')
                setMessage('已在资源管理器中打开目录');
            else if (outcome === 'unsupported')
                setMessage('当前平台不支持打开目录（仅 Windows）');
            else if (outcome === 'not-found')
                setMessage('目录不存在了：文件可能已被移动或删除');
            else
                setMessage('打开目录失败');
        });
    }, [revealDir]);
    // 壁纸库里的「＋ 文件夹 / ＋ 文件」：选到路径后写入配置并强制刷新列表（不自动切壁纸）。
    const pickAndAdd = useCallback((mode) => {
        if (picking)
            return;
        setPicking(mode);
        setMessage('');
        void pickPathFn(mode)
            .then(async (r) => {
            if (!r.ok) {
                if (r.error === 'cancelled') {
                    setMessage('已取消选择');
                    return;
                }
                setMessage(r.error === 'unsupported' ? '当前平台不支持选择对话框（仅 Windows）'
                    : r.error === 'timeout' ? '选择超时，请重试'
                        : '打开选择对话框失败');
                return;
            }
            const written = await writeSettings({ customMediaPath: r.path });
            if (written === false) {
                setMessage('保存失败：设置未写入（详见控制台）');
                return;
            }
            // 同步输入框与 settings：hint 与「素材目录」卡立即跟上，不必再手填一次。
            setCustomMediaPath(r.path);
            setSettings((prev) => (prev ? { ...prev, customMediaPath: r.path } : prev));
            const list = await fetchWallpapers({ refresh: true }).catch(() => null);
            if (!list) {
                setMessage('路径已保存，但刷新壁纸列表失败');
                return;
            }
            setWallpapers(list);
            const count = list.filter((w) => w.source === 'custom').length;
            setMessage(count > 0
                ? `已添加：${r.path}（找到 ${count} 张）`
                : `路径已保存，但没扫描到支持的图片/视频：${r.path}`);
        })
            .finally(() => setPicking(null));
    }, [picking, pickPathFn, writeSettings, fetchWallpapers]);
    const adopt = useCallback((path, key) => {
        void writeSettings({ [key]: path })
            .then((ok) => {
            if (ok === false) {
                setMessage('保存失败：设置未写入（详见控制台）');
                return;
            }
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
            }
            else {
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
    const jumpTo = (id) => {
        const el = document.getElementById(id);
        if (el && typeof el.scrollIntoView === 'function')
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    // 环境自检（1.0 可观测性）：WebGL2 / WE 引擎目录 / web 壁纸跨源回退 —— 只提示，不修复。
    // WebGL2 探测是浏览器能力、整个会话不变 ⇒ 只算一次。
    const webgl2 = useMemo(() => detectWebGL2(), []);
    const envIssues = useMemo(() => {
        if (!settings)
            return [];
        return checkEnvironment({
            hasWebGL2: webgl2,
            weAssetsDir: settings.weAssetsDir,
            currentKind: currentWallpaper?.type ?? null,
        });
    }, [settings, webgl2, currentWallpaper?.type]);
    // 诊断信息复制：只含「是否已配置」布尔，不含真实路径/曲目/封面（隐私边界见 diagnostics.ts）。
    const copyDiagnostics = useCallback(async () => {
        if (!settings) {
            setMessage('设置尚未加载，稍后再试');
            return;
        }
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
    const visibleProperties = properties.filter((p) => isKnownUserProperty(p) && Array.isArray(p.usedBy) && p.usedBy.length > 0);
    // 两个入口：props 优先（可嵌入/可测），否则走 index.ts 注册的共享 handler；
    // 都没有时不谎报「已重试/已清除」（插件尚未挂载时是这种情况）。
    const retryLive = () => {
        if (props.onRetryLive)
            props.onRetryLive();
        else {
            const health = getPanelBus().get().health;
            if (!health)
                return;
            health.retry();
        }
        setMessage('已重试实时渲染');
    };
    const forgetFailures = () => {
        if (props.onClearRenderFailures)
            props.onClearRenderFailures();
        else {
            const health = getPanelBus().get().health;
            if (!health)
                return;
            health.clearFailures();
        }
        setMessage('已清除失败记忆');
    };
    const dismissMediaFailure = () => {
        getPanelBus().get().media?.clear();
        setMediaFailure(null); // 立即隐藏；真实 handler 也会经订阅推送 null
    };
    return (_jsxs("div", { className: "wss-root", children: [_jsxs("section", { className: "wss-section wss-hero", "aria-label": "\u5F53\u524D\u58C1\u7EB8", children: [_jsx("div", { className: "wss-hero-media", "data-empty": !currentWallpaper?.previewUrl, children: currentWallpaper?.previewUrl
                            ? _jsx("img", { src: currentWallpaper.previewUrl, alt: currentTitle })
                            : _jsx("span", { className: "wss-hero-empty", children: "\u8FD8\u6CA1\u6709\u9009\u62E9\u58C1\u7EB8" }) }), _jsxs("div", { className: "wss-hero-info", children: [_jsxs("div", { className: "wss-current", children: [_jsxs("div", { className: "wss-current-info", children: [_jsx("span", { className: "wss-current-label", children: "\u5F53\u524D\u58C1\u7EB8" }), _jsx("span", { className: "wss-current-name", title: currentTitle, children: currentTitle })] }), _jsxs("div", { className: "wss-current-actions", children: [_jsx("button", { type: "button", className: "wss-refresh", onClick: refreshWallpapers, children: "\u5237\u65B0" }), _jsx("button", { type: "button", className: "wss-cancel", onClick: () => select(''), children: "\u53D6\u6D88\u58C1\u7EB8" })] })] }), _jsxs("div", { className: "wss-hero-meta", children: [currentWallpaper && _jsx("span", { className: "wss-type-badge", children: currentWallpaper.type.toUpperCase() }), _jsxs("span", { className: "wss-hero-status", "data-tone": heroStatus.tone, children: [_jsx("i", { "aria-hidden": "true" }), heroStatus.text] }), currentWallpaper?.hasScene && _jsx("span", { className: "wss-chip", children: "scene.pkg" }), _jsxs("span", { className: "wss-chip", children: [wallpapers.length, " \u5F20\u53EF\u7528"] })] })] })] }), mediaFailure && (_jsxs("section", { className: "wss-alert wss-media-failure", "data-kind": mediaFailure.kind, role: "status", children: [_jsx("p", { children: MEDIA_FAILURE_TEXT[mediaFailure.kind][mediaFailure.fallback] }), _jsx("button", { type: "button", className: "wss-media-dismiss", onClick: dismissMediaFailure, children: "\u77E5\u9053\u4E86" })] })), _jsx("nav", { className: "wss-nav", "aria-label": "\u58C1\u7EB8\u8BBE\u7F6E\u5FEB\u901F\u5B9A\u4F4D", children: [
                    ['wss-anchor-library', '壁纸库'],
                    ['wss-anchor-dirs', '素材目录'],
                    ['wss-anchor-appearance', '外观'],
                    ['wss-anchor-playback', '播放'],
                    ['wss-anchor-advanced', '高级'],
                ].map(([id, label]) => (_jsx("button", { type: "button", className: "wss-nav-item", onClick: () => jumpTo(id), children: label }, id))) }), _jsxs("div", { className: "wss-group", id: "wss-anchor-library", children: [_jsxs("section", { className: "wss-section", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u58C1\u7EB8\u5E93" }), _jsxs("span", { className: "wss-section-hint", children: [wallpapers.length, " \u5F20"] })] }), _jsxs("div", { className: "wss-my-media", "data-configured": customMediaPath ? 'true' : 'false', children: [_jsxs("div", { className: "wss-my-media-info", children: [_jsx("span", { className: "wss-my-media-title", children: "\u6211\u7684\u5A92\u4F53" }), customMediaPath ? (_jsxs(_Fragment, { children: [_jsx("span", { className: "wss-my-media-path", title: customMediaPath, children: customMediaPath }), customImageCount + customVideoCount > 0
                                                        ? _jsxs("span", { className: "wss-my-media-stat", children: [customImageCount, " \u5F20\u56FE\u7247 \u00B7 ", customVideoCount, " \u4E2A\u89C6\u9891"] })
                                                        : _jsx("span", { className: "wss-my-media-stat", "data-tone": "danger", children: "\u6CA1\u626B\u63CF\u5230\u652F\u6301\u7684\u56FE\u7247/\u89C6\u9891" })] })) : (_jsx("span", { className: "wss-my-media-path", children: "\u8FD8\u6CA1\u6709\u6DFB\u52A0\uFF0C\u7528\u81EA\u5DF1\u7684\u56FE\u7247\u6216\u89C6\u9891\u5F53\u58C1\u7EB8\uFF08\u4E0D\u590D\u5236\u6587\u4EF6\uFF09" }))] }), _jsxs("div", { className: "wss-my-media-actions", children: [_jsx("button", { type: "button", className: "wss-pick-dir", onClick: () => pickAndAdd('dir'), disabled: picking !== null, title: "\u9009\u62E9\u4E00\u4E2A\u6587\u4EF6\u5939\uFF08\u53EA\u626B\u63CF\u4E00\u5C42\uFF09", children: picking === 'dir' ? '等待选择…' : customMediaPath ? '更换文件夹' : '添加文件夹' }), _jsx("button", { type: "button", className: "wss-pick-file", onClick: () => pickAndAdd('file'), disabled: picking !== null, title: "\u9009\u62E9\u4E00\u4E2A\u56FE\u7247\u6216\u89C6\u9891\u6587\u4EF6", children: picking === 'file' ? '等待选择…' : '添加文件' }), customMediaPath && (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "wss-media-reveal", onClick: () => reveal('custom'), children: "\u6253\u5F00\u76EE\u5F55" }), _jsx("button", { type: "button", className: "wss-media-clear", onClick: clearCustomMedia, children: "\u79FB\u9664" })] }))] })] }), wallpapers.length > 0 && (_jsxs("div", { className: "wss-library-tools", children: [_jsxs("div", { className: "wss-search-row", children: [_jsx("input", { type: "search", className: "wss-search", placeholder: "\u641C\u7D22\u58C1\u7EB8\u6807\u9898", "aria-label": "\u641C\u7D22\u58C1\u7EB8\u6807\u9898", value: filter.query, onChange: (e) => setFilter((f) => ({ ...f, query: e.target.value })) }), _jsxs("select", { className: "wss-sort", "aria-label": "\u6392\u5E8F\u65B9\u5F0F", value: filter.sort, onChange: (e) => {
                                                    const sort = e.target.value;
                                                    setFilter((f) => ({ ...f, sort }));
                                                    // 面板开着时选中壁纸由 index.ts 写入最近使用；切到该排序时只重读 recent（保留会话内收藏/隐藏）。
                                                    if (sort === 'recent')
                                                        setLibState((prev) => ({ ...prev, recent: loadLibraryState().recent }));
                                                }, children: [_jsx("option", { value: "default", children: "\u9ED8\u8BA4\u6392\u5E8F" }), _jsx("option", { value: "recent", children: "\u6700\u8FD1\u4F7F\u7528" }), _jsx("option", { value: "title", children: "\u6807\u9898\u6392\u5E8F" })] })] }), _jsxs("div", { className: "wss-filter-row", children: [_jsxs("select", { className: "wss-type-filter", "aria-label": "\u6309\u7C7B\u578B\u7B5B\u9009", value: filter.types[0] ?? 'all', onChange: (e) => setFilter((f) => ({
                                                    ...f,
                                                    types: e.target.value === 'all' ? [] : [e.target.value],
                                                })), children: [_jsx("option", { value: "all", children: "\u5168\u90E8\u7C7B\u578B" }), _jsx("option", { value: "scene", children: "SCENE" }), _jsx("option", { value: "video", children: "VIDEO" }), _jsx("option", { value: "web", children: "WEB" }), _jsx("option", { value: "image", children: "IMAGE" }), _jsx("option", { value: "preset", children: "PRESET" })] }), _jsxs("label", { className: "wss-tool", children: [_jsx("input", { type: "checkbox", className: "wss-fav-only", checked: filter.favoritesOnly, onChange: (e) => setFilter((f) => ({ ...f, favoritesOnly: e.target.checked })) }), "\u4EC5\u6536\u85CF"] }), _jsxs("label", { className: "wss-tool", title: "\u53EA\u663E\u793A\u81EA\u5DF1\u6DFB\u52A0\u7684\u56FE\u7247/\u89C6\u9891", children: [_jsx("input", { type: "checkbox", className: "wss-custom-only", checked: filter.customOnly, onChange: (e) => setFilter((f) => ({ ...f, customOnly: e.target.checked })) }), "\u4EC5\u672C\u5730"] }), _jsxs("label", { className: "wss-tool", children: [_jsx("input", { type: "checkbox", className: "wss-show-hidden", checked: filter.showHidden, onChange: (e) => setFilter((f) => ({ ...f, showHidden: e.target.checked })) }), "\u663E\u793A\u5DF2\u9690\u85CF"] })] })] })), _jsx("div", { className: "wss-grid", children: visibleWallpapers.map((w) => {
                                    const selected = settings?.selectedWallpaperId === w.id;
                                    const favorite = libState.favorites.has(w.id);
                                    const hidden = libState.hidden.has(w.id);
                                    return (_jsxs("div", { className: "wss-thumb-wrap", children: [_jsxs("button", { type: "button", className: 'wss-thumb' + (selected ? ' wss-selected' : ''), "data-id": w.id, title: w.title, "aria-pressed": selected, onClick: () => select(w.id), children: [_jsxs("span", { className: "wss-thumb-media", children: [w.previewUrl
                                                                ? _jsx("img", { src: w.previewUrl, alt: w.title, loading: "lazy" })
                                                                : w.type === 'video' && w.fileUrl
                                                                    ? _jsx(LazyVideoThumb, { src: w.fileUrl, title: w.title })
                                                                    : _jsx("span", { className: "wss-no-preview", children: "\u65E0\u9884\u89C8" }), _jsx("span", { className: "wss-badge", children: w.type.toUpperCase() }), w.source === 'custom' && _jsx("span", { className: "wss-local-tag", children: "\u672C\u5730" }), selected && _jsx("span", { className: "wss-check", "aria-hidden": "true", children: "\u2713" })] }), _jsx("span", { className: "wss-thumb-title", children: w.title })] }), _jsxs("span", { className: "wss-thumb-actions", children: [_jsx("button", { type: "button", className: 'wss-fav' + (favorite ? ' wss-fav-on' : ''), "data-id": w.id, title: favorite ? '取消收藏' : '收藏', "aria-label": favorite ? '取消收藏' : '收藏', "aria-pressed": favorite, onClick: (e) => {
                                                            e.stopPropagation();
                                                            setLibState((prev) => toggleFavorite(w.id, prev));
                                                        }, children: favorite ? '★' : '☆' }), _jsx("button", { type: "button", className: 'wss-hide' + (hidden ? ' wss-hide-on' : ''), "data-id": w.id, title: hidden ? '取消隐藏' : '隐藏这张壁纸', "aria-label": hidden ? '取消隐藏' : '隐藏这张壁纸', onClick: (e) => {
                                                            e.stopPropagation();
                                                            setLibState((prev) => toggleHidden(w.id, prev));
                                                        }, children: hidden ? '↺' : '✕' })] })] }, w.id));
                                }) }), wallpapers.length === 0 && dirsConfigured && (_jsx("p", { className: "wss-empty", children: "\u76EE\u5F55\u91CC\u6CA1\u6709\u627E\u5230\u58C1\u7EB8\uFF1A\u786E\u8BA4\u8DEF\u5F84\u6B63\u786E\u540E\u70B9\u300C\u5237\u65B0\u300D\u3002" })), wallpapers.length > 0 && visibleWallpapers.length === 0 && (_jsxs("p", { className: "wss-empty", children: ["\u6CA1\u6709\u5339\u914D\u7684\u58C1\u7EB8\uFF08\u9690\u85CF ", libState.hidden.size, " \u5F20\uFF09"] })), _jsxs("details", { className: "wss-details wss-dirs", id: "wss-anchor-dirs", open: dirsOpen, onToggle: (e) => setDirsOpen(e.currentTarget.open), children: [_jsxs("summary", { className: "wss-details-head", children: [_jsx("span", { className: "wss-details-title", children: "\u7D20\u6750\u76EE\u5F55" }), _jsx("span", { className: "wss-details-hint", children: dirsConfigured ? '已配置' : '未配置' })] }), _jsxs("div", { className: "wss-details-body", children: [!dirsConfigured && (_jsx("p", { className: "wss-dirs-lead", children: "\u7B2C\u4E00\u6B21\u4F7F\u7528\uFF1A\u63D2\u4EF6\u4E0D\u4F1A\u81EA\u5DF1\u627E\u5230 Steam \u91CC\u7684\u58C1\u7EB8\u3002\u5148\u6307\u5B9A Wallpaper Engine \u7684\u7D20\u6750\u76EE\u5F55 \uFF08workshop\uFF0CAppID 431960\uFF09\u2014\u2014\u70B9\u300C\u81EA\u52A8\u63A2\u6D4B\u300D\uFF0C\u6216\u6309\u4E0B\u9762\u300C\u600E\u4E48\u627E\u300D\u624B\u52A8\u586B\u5199\u3002" })), _jsx("p", { className: "wss-section-desc", children: "\u586B Wallpaper Engine \u7684\u4E24\u4E2A\u76EE\u5F55\uFF1B\u7559\u7A7A = \u672A\u914D\u7F6E\uFF1B\u4E5F\u53EF\u4EE5\u76F4\u63A5\u70B9\u300C\u81EA\u52A8\u63A2\u6D4B\u300D\u91C7\u7528\u63A2\u6D4B\u7ED3\u679C\u3002" }), _jsxs("label", { className: "wss-field", children: [_jsx("span", { className: "wss-field-label", children: "\u58C1\u7EB8\u76EE\u5F55\uFF08workshop\uFF09" }), _jsx("input", { className: "wss-dir-workshop", value: wallpaperDir, placeholder: "\u4F8B\u5982 D:/Steam/steamapps/workshop/content/431960", onChange: (e) => setWallpaperDir(e.target.value) }), _jsx("span", { className: "wss-field-hint", children: "steamapps/workshop/content/431960\uFF08431960 = Wallpaper Engine \u7684 AppID\uFF09" })] }), _jsxs("label", { className: "wss-field", children: [_jsx("span", { className: "wss-field-label", children: "\u5F15\u64CE\u76EE\u5F55\uFF08particle \u7EB9\u7406\uFF09" }), _jsx("input", { className: "wss-dir-assets", value: weAssetsDir, placeholder: "\u4F8B\u5982 D:/Steam/steamapps/common/wallpaper_engine", onChange: (e) => setWeAssetsDir(e.target.value) }), _jsx("span", { className: "wss-field-hint", children: "steamapps/common/wallpaper_engine\uFF08\u8BFB WE \u5185\u7F6E\u7EB9\u7406\uFF1B\u53EF\u5148\u7559\u7A7A\uFF09" })] }), _jsxs("div", { className: "wss-dir-actions", children: [_jsx("button", { type: "button", className: "wss-save-dirs", onClick: saveDirs, children: "\u4FDD\u5B58\u8DEF\u5F84" }), _jsx("button", { type: "button", className: "wss-probe", onClick: runProbe, disabled: probing, children: probing ? '探测中…' : '自动探测' })] }), probe && (_jsxs("div", { className: "wss-probe-result", children: [_jsx("h5", { className: "wss-subtitle", children: "\u63A2\u6D4B\u5230\u7684\u58C1\u7EB8\u76EE\u5F55" }), probe.workshop.map((c) => (_jsxs("div", { className: "wss-candidate", "data-kind": "workshop", children: [_jsx("span", { className: "wss-candidate-path", title: c.path, children: c.path }), _jsx("span", { className: c.exists ? 'wss-exists' : 'wss-missing', children: c.exists ? '存在' : '不存在' }), _jsx("button", { type: "button", className: "wss-adopt", "data-path": c.path, onClick: () => adopt(c.path, 'wallpaperDir'), children: "\u91C7\u7528" })] }, c.path))), _jsx("h5", { className: "wss-subtitle", children: "\u63A2\u6D4B\u5230\u7684\u5F15\u64CE\u76EE\u5F55" }), probe.assets.map((c) => (_jsxs("div", { className: "wss-candidate", "data-kind": "assets", children: [_jsx("span", { className: "wss-candidate-path", title: c.path, children: c.path }), _jsx("span", { className: c.exists ? 'wss-exists' : 'wss-missing', children: c.exists ? '存在' : '不存在' }), _jsx("button", { type: "button", className: "wss-adopt", "data-path": c.path, onClick: () => adopt(c.path, 'weAssetsDir'), children: "\u91C7\u7528" })] }, c.path)))] })), _jsxs("details", { className: "wss-setup-help", children: [_jsx("summary", { className: "wss-setup-help-head", children: "\u600E\u4E48\u627E\u8FD9\u4E24\u4E2A\u76EE\u5F55\uFF1F" }), _jsxs("ul", { className: "wss-setup-help-list", children: [_jsxs("li", { children: ["\u58C1\u7EB8\u76EE\u5F55\uFF1ASteam \u5E93 \u2192 \u53F3\u952E Wallpaper Engine \u2192\u300C\u7BA1\u7406\u300D\u2192\u300C\u6D4F\u89C8\u672C\u5730\u6587\u4EF6\u300D\uFF1B workshop \u8DEF\u5F84\u5F62\u5982 ", _jsx("code", { children: "steamapps/workshop/content/431960" }), "\u3002"] }), _jsxs("li", { children: ["\u5F15\u64CE\u76EE\u5F55\uFF1AWallpaper Engine \u5B89\u88C5\u76EE\u5F55\uFF08\u4F8B\u5982", ' ', _jsx("code", { children: "D:/Steam/steamapps/common/wallpaper_engine" }), "\uFF09\uFF0C\u7528\u6765\u8BFB\u7C92\u5B50 / \u6548\u679C\u7EB9\u7406\uFF1B \u53EA\u586B\u58C1\u7EB8\u76EE\u5F55\u4E5F\u80FD\u5148\u9009\u58C1\u7EB8\u3002"] })] })] })] })] })] }), selectedIsScene && visibleProperties.length > 0 && (_jsxs("section", { className: "wss-section wss-userprops", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u58C1\u7EB8\u5C5E\u6027" }), _jsx("span", { className: "wss-section-hint", children: "\u5F53\u524D\u58C1\u7EB8" })] }), _jsx("p", { className: "wss-section-desc", children: "\u5207\u6362\u540E\u751F\u6548\uFF08\u4F1A\u91CD\u65B0\u88C5\u914D\u5F53\u524D\u58C1\u7EB8\uFF09\u3002" }), _jsx("div", { className: "wss-userprops-list", children: visibleProperties.map((property) => {
                                    // condition 依赖其它属性的当前值；不满足时控件禁用并标灰。
                                    const enabled = propertyConditionMet(property.condition, propValues);
                                    const disabledTitle = enabled ? undefined : '条件不满足，此属性暂不可用';
                                    const labelNode = (_jsxs("span", { className: "wss-userprop-label", children: [property.label, !enabled && _jsx("span", { className: "wss-userprop-hint", children: "\uFF08\u6761\u4EF6\u4E0D\u6EE1\u8DB3\uFF09" })] }));
                                    const resetNode = (_jsx("button", { type: "button", className: "wss-userprop-reset", "data-key": property.key, disabled: !enabled, title: disabledTitle, onClick: () => resetProperty(property), children: "\u6062\u590D\u9ED8\u8BA4" }));
                                    const current = propValues[property.key] ?? property.value;
                                    if (property.type === 'bool') {
                                        const checked = typeof current === 'boolean' ? current : property.value;
                                        return (_jsxs("div", { className: "wss-userprop-item", "data-key": property.key, "data-disabled": enabled ? undefined : 'true', children: [_jsxs("label", { className: "wss-row wss-userprop-main", children: [labelNode, _jsx("input", { type: "checkbox", className: "wss-userprop", "data-key": property.key, checked: checked, disabled: !enabled, title: disabledTitle, onChange: (e) => {
                                                                const next = e.target.checked;
                                                                setPropertyValue(property.key, next);
                                                                commitProperty(property.key, next);
                                                            } })] }), resetNode] }, property.key));
                                    }
                                    if (property.type === 'slider') {
                                        const value = typeof current === 'number' && Number.isFinite(current) ? current : property.value;
                                        return (_jsxs("div", { className: "wss-userprop-item", "data-key": property.key, "data-disabled": enabled ? undefined : 'true', children: [_jsxs("label", { className: "wss-slider wss-userprop-main", children: [_jsxs("span", { className: "wss-slider-head", children: [labelNode, _jsx("span", { className: "wss-userprop-value", children: formatSliderValue(value, property) })] }), _jsx("input", { type: "range", className: "wss-userprop", "data-key": property.key, min: property.min, max: property.max, step: sliderStep(property), value: value, disabled: !enabled, title: disabledTitle, onChange: (e) => {
                                                                const next = Number(e.target.value);
                                                                setPropertyValue(property.key, next);
                                                                scheduleCommit(property.key, next);
                                                            }, onPointerUp: () => flushCommit(property.key), onBlur: () => flushCommit(property.key) })] }), resetNode] }, property.key));
                                    }
                                    if (property.type === 'color') {
                                        const value = typeof current === 'string' ? current : property.value;
                                        return (_jsxs("div", { className: "wss-userprop-item", "data-key": property.key, "data-disabled": enabled ? undefined : 'true', children: [_jsxs("label", { className: "wss-row wss-userprop-main", children: [labelNode, _jsx("input", { type: "color", className: "wss-userprop", "data-key": property.key, value: colorTripletToHex(value), disabled: !enabled, title: disabledTitle, onChange: (e) => {
                                                                const next = hexToColorTriplet(e.target.value);
                                                                setPropertyValue(property.key, next);
                                                                scheduleCommit(property.key, next);
                                                            }, onPointerUp: () => flushCommit(property.key), onBlur: () => flushCommit(property.key) })] }), resetNode] }, property.key));
                                    }
                                    const value = typeof current === 'string' ? current : property.value;
                                    return (_jsxs("div", { className: "wss-userprop-item", "data-key": property.key, "data-disabled": enabled ? undefined : 'true', children: [_jsxs("label", { className: "wss-row wss-userprop-main", children: [labelNode, _jsx("select", { className: "wss-userprop wss-userprop-select", "data-key": property.key, value: value, disabled: !enabled, title: disabledTitle, onChange: (e) => {
                                                            const next = e.target.value;
                                                            setPropertyValue(property.key, next);
                                                            commitProperty(property.key, next);
                                                        }, children: property.options.map((option) => (_jsx("option", { value: option.value, children: option.label }, option.value))) })] }), resetNode] }, property.key));
                                }) })] })), selectedIsScene && audioProcessing && (_jsxs("section", { className: "wss-section wss-sysaudio", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u7CFB\u7EDF\u97F3\u9891" }), _jsx("span", { className: "wss-section-hint", children: "\u4EC5\u6D4F\u89C8\u5668" })] }), _jsx("p", { className: "wss-section-desc", children: "\u7528\u7CFB\u7EDF\u64AD\u653E\u7684\u58F0\u97F3\u9A71\u52A8\u58C1\u7EB8\u7684\u97F3\u9891\u53EF\u89C6\u5316\u3002\u70B9\u4E0B\u9762\u6309\u94AE\u540E\uFF0C\u5728\u6D4F\u89C8\u5668\u5F39\u7A97\u91CC\u9009\u62E9\u300C\u6574\u4E2A\u5C4F\u5E55\u300D\u5E76\u52FE\u9009\u300C\u5171\u4EAB\u97F3\u9891\u300D\uFF1B \u5171\u4EAB\u671F\u95F4\u4F1A\u6301\u7EED\u91C7\u96C6\u7CFB\u7EDF\u58F0\u97F3\uFF08\u4E0D\u4E0A\u4F20\u3001\u4E0D\u843D\u76D8\uFF09\uFF0C\u53EF\u968F\u65F6\u505C\u6B62\u3002\u684C\u9762\u7248 App \u53D7\u5BBF\u4E3B\u6743\u9650\u9650\u5236\u4E0D\u53EF\u7528\uFF0C \u8BF7\u7528\u6D4F\u89C8\u5668\u6253\u5F00\u672C GUI \u5730\u5740\u540E\u4F7F\u7528\u3002" }), _jsx("div", { className: "wss-row", children: systemAudioState === 'active' ? (_jsx("button", { className: "wss-sysaudio-stop", onClick: stopSystemAudio, children: "\u505C\u6B62\u7CFB\u7EDF\u97F3\u9891" })) : (_jsx("button", { className: "wss-sysaudio-start", disabled: systemAudioState === 'starting', onClick: () => { void startSystemAudio(); }, children: systemAudioState === 'starting' ? '等待授权…' : '启用系统音频（需授权）' })) }), systemAudioError && _jsx("p", { className: "wss-section-desc wss-sysaudio-error", children: systemAudioErrorMessage(systemAudioError) })] }))] }), _jsxs("div", { className: "wss-group", children: [settings && (_jsxs(_Fragment, { children: [_jsxs("section", { className: "wss-section", id: "wss-anchor-appearance", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u58C1\u7EB8\u753B\u9762" }), _jsx("span", { className: "wss-section-hint", children: "\u6574\u5F20\u58C1\u7EB8" })] }), _jsxs("div", { className: "wss-effects", children: [_jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u906E\u7F69\u4E0D\u900F\u660E\u5EA6" }), _jsx("span", { className: "wss-effect-value", children: settings.overlayOpacity.toFixed(2) })] }), _jsx("input", { type: "range", className: "wss-overlay-opacity", min: SETTINGS_SPEC.overlayOpacity.min, max: SETTINGS_SPEC.overlayOpacity.max, step: 0.01, value: settings.overlayOpacity, onChange: (e) => applyRuntime({ overlayOpacity: Number(e.target.value) }) })] }), _jsxs("label", { className: "wss-row", children: [_jsx("input", { type: "checkbox", className: "wss-blur-enabled", checked: settings.blurEnabled, onChange: (e) => {
                                                            const on = e.target.checked;
                                                            // 半径 0 时打开没有视觉效果：补默认 12（2026-11-17）
                                                            if (on && settings.blurRadius < 1)
                                                                applyRuntime({ blurEnabled: true, blurRadius: SETTINGS_DEFAULTS.blurRadius });
                                                            else
                                                                applyRuntime({ blurEnabled: on });
                                                        } }), "\u80CC\u666F\u6A21\u7CCA"] }), _jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u6A21\u7CCA\u534A\u5F84" }), _jsxs("span", { className: "wss-effect-value", children: [settings.blurRadius, " px"] })] }), _jsx("input", { type: "range", className: "wss-blur-radius", min: SETTINGS_SPEC.blurRadius.min, max: SETTINGS_SPEC.blurRadius.max, step: 1, value: settings.blurRadius, disabled: !settings.blurEnabled, onChange: (e) => {
                                                            const radius = Number(e.target.value);
                                                            // 拖到 0 = 关闭整张壁纸模糊（避免「开着但 0px」的死状态）
                                                            if (radius < 1)
                                                                applyRuntime({ blurRadius: 0, blurEnabled: false });
                                                            else
                                                                applyRuntime({ blurRadius: radius });
                                                        } })] }), _jsxs("label", { className: "wss-row", children: [_jsx("span", { children: "\u753B\u9762\u9002\u914D" }), _jsxs("select", { className: "wss-fit-mode", value: settings.fitMode, onChange: (e) => applyRuntime({ fitMode: e.target.value }), children: [_jsx("option", { value: "cover", children: "\u88C1\u526A\u94FA\u6EE1" }), _jsx("option", { value: "contain", children: "\u5B8C\u6574\u663E\u793A\uFF08\u53EF\u80FD\u7559\u8FB9\uFF09" }), _jsx("option", { value: "stretch", children: "\u62C9\u4F38\u94FA\u6EE1" })] })] }), _jsxs("label", { className: "wss-row", children: [_jsx("input", { type: "checkbox", className: "wss-kenburns", checked: settings.kenBurns, onChange: (e) => applyRuntime({ kenBurns: e.target.checked }) }), "Ken Burns \u7F13\u6162\u7F29\u653E"] })] })] }), _jsxs("section", { className: "wss-section wss-section-accent", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u5185\u5BB9\u533A" }), _jsx("span", { className: "wss-section-hint", children: "\u4F1A\u8BDD\u5217 + \u9762\u677F\u9875" })] }), _jsxs("div", { className: "wss-effects", children: [_jsxs("label", { className: "wss-row", children: [_jsx("input", { type: "checkbox", className: "wss-chat-glass", checked: settings.chatGlassEnabled, onChange: (e) => {
                                                            const on = e.target.checked;
                                                            // 强度 ≤5% 几乎不可见：打开时补默认 45（2026-11-17）
                                                            if (on && settings.chatGlassStrength <= 5)
                                                                applyRuntime({ chatGlassEnabled: true, chatGlassStrength: SETTINGS_DEFAULTS.chatGlassStrength });
                                                            else
                                                                applyRuntime({ chatGlassEnabled: on });
                                                        } }), "\u5185\u5BB9\u533A\u6BDB\u73BB\u7483"] }), _jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u6BDB\u73BB\u7483\u5F3A\u5EA6" }), _jsxs("span", { className: "wss-effect-value", children: [settings.chatGlassStrength, "%"] })] }), _jsx("input", { type: "range", className: "wss-chat-glass-strength", min: SETTINGS_SPEC.chatGlassStrength.min, max: SETTINGS_SPEC.chatGlassStrength.max, step: 1, value: settings.chatGlassStrength, disabled: !settings.chatGlassEnabled, onChange: (e) => {
                                                            const v = Number(e.target.value);
                                                            // 强度 ≤5% 视为关（避免「开着但看不见」的死状态）
                                                            if (v <= 5)
                                                                applyRuntime({ chatGlassStrength: v, chatGlassEnabled: false });
                                                            else
                                                                applyRuntime({ chatGlassStrength: v });
                                                        } })] }), settings.chatGlassEnabled && (_jsx("p", { className: "wss-section-desc wss-glass-hint", children: settings.overlayOpacity > 0 ? (_jsxs(_Fragment, { children: ["\u6BDB\u73BB\u7483\u8D1F\u8D23\u5185\u5BB9\u5217\uFF08\u4F1A\u8BDD\u5217\u4E0E\u81EA\u52A8\u5316\u4EFB\u52A1\u7B49\u9762\u677F\u9875\uFF09\u7684\u53EF\u8BFB\u6027\uFF0C\u9762\u677F\u9875\u6700\u4F4E\u6309 45% \u8BA1\uFF1B\u4E0A\u9762\u7684\u300C\u906E\u7F69\u4E0D\u900F\u660E\u5EA6\u300D\u538B\u6697\u7684\u662F", _jsx("b", { children: "\u6574\u5F20\u58C1\u7EB8" }), "\uFF0C\u60F3\u8BA9\u58C1\u7EB8\u6062\u590D\u539F\u4EAE\u5EA6\u53EF\u4EE5", _jsx("button", { type: "button", className: "wss-glass-scrim-zero", onClick: () => applyRuntime({ overlayOpacity: 0 }), children: "\u8BBE\u4E3A 0" }), "\u3002"] })) : (_jsx(_Fragment, { children: "\u6BDB\u73BB\u7483\u5DF2\u5F00\u542F\uFF0C\u906E\u7F69\u4E3A 0 \u2014\u2014 \u58C1\u7EB8\u4FDD\u6301\u539F\u4EAE\u5EA6\u3002" })) }))] })] }), _jsxs("section", { className: "wss-section", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u5149\u6655" }), _jsx("span", { className: "wss-section-hint", children: "\u4EC5 scene \u58C1\u7EB8" })] }), _jsxs("div", { className: "wss-effects", children: [_jsxs("label", { className: "wss-glow-row", children: [_jsx("input", { type: "checkbox", checked: settings.glowEnabled, onChange: (e) => applyRuntime({ glowEnabled: e.target.checked }) }), "\u5149\u6655\uFF08\u7ACB\u5373\u751F\u6548\uFF09"] }), _jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u9608\u503C" }), _jsx("span", { className: "wss-value", children: settings.glowThreshold.toFixed(2) })] }), _jsx("input", { type: "range", className: "wss-glow-threshold", min: SETTINGS_SPEC.glowThreshold.min, max: SETTINGS_SPEC.glowThreshold.max, step: 0.01, value: settings.glowThreshold, onChange: (e) => applyRuntime({ glowThreshold: Number(e.target.value) }) })] }), _jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u5F3A\u5EA6" }), _jsx("span", { className: "wss-value", children: settings.glowStrength.toFixed(2) })] }), _jsx("input", { type: "range", className: "wss-glow-strength", min: SETTINGS_SPEC.glowStrength.min, max: SETTINGS_SPEC.glowStrength.max, step: 0.05, value: settings.glowStrength, onChange: (e) => applyRuntime({ glowStrength: Number(e.target.value) }) })] })] })] }), _jsxs("section", { className: "wss-section", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u5A92\u4F53\u96C6\u6210" }), _jsx("span", { className: "wss-section-hint", children: "Windows \u00B7 \u53EA\u8BFB" })] }), _jsxs("div", { className: "wss-media-block", children: [_jsxs("label", { className: "wss-glow-row", children: [_jsx("input", { type: "checkbox", className: "wss-media-integration", checked: settings.mediaIntegrationEnabled, onChange: (e) => applyRuntime({ mediaIntegrationEnabled: e.target.checked }) }), "\u5A92\u4F53\u96C6\u6210\uFF08\u663E\u793A\u672C\u673A\u64AD\u653E\u7684\u6B4C\u66F2\u5C01\u9762/\u6B4C\u540D\uFF09"] }), _jsx("p", { className: "wss-section-desc wss-media-status", "data-state": !mediaEnabled ? 'disabled' : (mediaStatus?.reason ?? 'no-session'), children: mediaIntegrationHint(mediaEnabled, mediaStatus) })] })] })] })), settings && (_jsxs("section", { className: "wss-section", id: "wss-anchor-playback", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u8F6E\u64AD" }), _jsx("span", { className: "wss-section-hint", children: "\u81EA\u52A8\u5207\u6362" })] }), _jsxs("div", { className: "wss-rotation", children: [_jsxs("label", { className: "wss-glow-row", children: [_jsx("input", { type: "checkbox", className: "wss-rotation-enabled", checked: settings.rotationEnabled, onChange: (e) => applyRuntime({ rotationEnabled: e.target.checked }) }), "\u81EA\u52A8\u8F6E\u64AD"] }), _jsxs("label", { className: "wss-row", children: [_jsx("span", { children: "\u5207\u6362\u95F4\u9694" }), _jsxs("select", { className: "wss-rotation-interval", value: String(settings.rotationIntervalMs), onChange: (e) => applyRuntime({ rotationIntervalMs: Number(e.target.value) }), children: [!ROTATION_INTERVAL_OPTIONS.some((o) => o.ms === settings.rotationIntervalMs) && (_jsx("option", { value: String(settings.rotationIntervalMs), children: formatRotationInterval(settings.rotationIntervalMs) })), ROTATION_INTERVAL_OPTIONS.map((o) => (_jsx("option", { value: String(o.ms), children: o.label }, o.ms)))] })] }), _jsxs("label", { className: "wss-row", children: [_jsx("span", { children: "\u5207\u6362\u987A\u5E8F" }), _jsxs("select", { className: "wss-rotation-order", value: normalizeRotationOrder(settings.rotationOrder), onChange: (e) => applyRuntime({ rotationOrder: e.target.value }), children: [_jsx("option", { value: "sequential", children: "\u987A\u5E8F" }), _jsx("option", { value: "random", children: "\u968F\u673A" })] })] }), _jsx("p", { className: "wss-section-desc wss-rotation-status", "data-state": rotationPoolSize < 2 ? 'empty' : 'ready', children: rotationStatus })] })] }))] }), _jsxs("div", { className: "wss-advanced", id: "wss-anchor-advanced", children: [settings && (_jsxs("details", { className: "wss-details", children: [_jsxs("summary", { className: "wss-details-head", children: [_jsx("span", { className: "wss-details-title", children: "\u58F0\u97F3" }), _jsx("span", { className: "wss-details-hint", children: "\u97F3\u6548 \u00B7 \u89C6\u9891" })] }), _jsxs("div", { className: "wss-details-body", children: [_jsx("p", { className: "wss-section-desc", children: "\u58C1\u7EB8\u97F3\u6548\u5305\u542B scene \u58C1\u7EB8\u7684\u97F3\u6548\u5BF9\u8C61\u3001\u89C6\u9891\u58C1\u7EB8\u97F3\u8F68\u4E0E web \u58C1\u7EB8\u9875\u5185\u5A92\u4F53\uFF1B\u5173\u6389\u5373\u9759\u97F3\uFF08\u753B\u9762\u7167\u5E38\u64AD\u653E\uFF09\u3002" }), _jsx("div", { className: "wss-sound-row", children: _jsxs("label", { className: "wss-glow-row", children: [_jsx("input", { type: "checkbox", className: "wss-sound", checked: settings.soundEnabled, onChange: (e) => applyRuntime({ soundEnabled: e.target.checked }) }), "\u58C1\u7EB8\u97F3\u6548"] }) }), _jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u97F3\u91CF" }), _jsxs("span", { className: "wss-effect-value", children: [Math.round((settings.soundVolume ?? SETTINGS_DEFAULTS.soundVolume) * 100), "%"] })] }), _jsx("input", { type: "range", className: "wss-sound-volume", min: SETTINGS_SPEC.soundVolume.min, max: SETTINGS_SPEC.soundVolume.max, step: 0.05, value: settings.soundVolume ?? SETTINGS_DEFAULTS.soundVolume, onChange: (e) => applyRuntime({ soundVolume: Number(e.target.value) }) })] }), currentWallpaper?.type === 'video' && currentWallpaper.hasAudio === false && (_jsx("p", { className: "wss-section-desc wss-sound-hint", children: "\u5F53\u524D\u89C6\u9891\u58C1\u7EB8\u6CA1\u6709\u97F3\u8F68\uFF0C\u5F00\u542F\u58F0\u97F3\u4E5F\u4E0D\u4F1A\u51FA\u58F0\u3002" }))] })] })), settings && (_jsxs("details", { className: "wss-details", children: [_jsxs("summary", { className: "wss-details-head", children: [_jsx("span", { className: "wss-details-title", children: "\u6027\u80FD\u4E0E\u7701\u7535" }), _jsx("span", { className: "wss-details-hint", children: "\u6682\u505C \u00B7 \u753B\u8D28" })] }), _jsx("div", { className: "wss-details-body", children: _jsxs("div", { className: "wss-power", children: [_jsxs("label", { className: "wss-glow-row", children: [_jsx("input", { type: "checkbox", checked: settings.paused, onChange: (e) => applyRuntime({ paused: e.target.checked }) }), "\u6682\u505C\u58C1\u7EB8\uFF08\u7701\u7535\uFF09"] }), _jsxs("label", { className: "wss-glow-row", children: [_jsx("input", { type: "checkbox", checked: settings.pauseOnHidden, onChange: (e) => applyRuntime({ pauseOnHidden: e.target.checked }) }), "\u5207\u5230\u540E\u53F0\u65F6\u81EA\u52A8\u6682\u505C"] }), _jsxs("label", { className: "wss-row", children: [_jsx("span", { children: "\u753B\u8D28\u6863\u4F4D" }), _jsxs("select", { className: "wss-quality", value: String(settings.qualityScale), onChange: (e) => applyRuntime({ qualityScale: Number(e.target.value) }), children: [_jsx("option", { value: "1", children: "\u539F\u751F\uFF081\u00D7\uFF09" }), _jsx("option", { value: "0.75", children: "\u7701\u663E\u5B58\uFF080.75\u00D7\uFF09" }), _jsx("option", { value: "0.5", children: "\u6700\u7701\uFF080.5\u00D7\uFF09" })] })] })] }) })] })), settings && (_jsxs("details", { className: "wss-details", children: [_jsxs("summary", { className: "wss-details-head", children: [_jsx("span", { className: "wss-details-title", children: "\u6587\u5B57\u53EF\u8BFB\u6027" }), _jsx("span", { className: "wss-details-hint", children: "\u989C\u8272 \u00B7 \u63CF\u8FB9" })] }), _jsxs("div", { className: "wss-details-body", children: [_jsx("p", { className: "wss-section-desc", children: "\u8D34\u58C1\u7EB8\u7684\u6587\u5B57\uFF08\u6D88\u606F\u6B63\u6587\u3001\u6807\u9898\u3001\u94FE\u63A5\u3001\u804A\u5929\u680F\uFF09\u770B\u4E0D\u6E05\u65F6\uFF0C\u53EF\u56FA\u5B9A\u6587\u5B57\u989C\u8272\uFF1B\u80CC\u666F\u82B1\u54E8\u65F6\u5F00\u4E00\u70B9\u63CF\u8FB9\u6700\u6709\u6548\u3002" }), _jsxs("div", { className: "wss-textcolor", children: [_jsxs("label", { className: "wss-row", children: [_jsx("span", { children: "\u6587\u5B57\u989C\u8272" }), _jsxs("select", { className: "wss-textcolor-mode", value: normalizeMode(settings.textColorMode), onChange: (e) => applyRuntime({ textColorMode: e.target.value }), children: [_jsx("option", { value: "auto", children: "\u81EA\u52A8\uFF08\u8DDF\u968F\u58C1\u7EB8\u4EAE\u5EA6\uFF09" }), _jsx("option", { value: "white", children: "\u767D\u8272" }), _jsx("option", { value: "black", children: "\u9ED1\u8272" }), _jsx("option", { value: "custom", children: "\u81EA\u5B9A\u4E49\u2026" })] })] }), normalizeMode(settings.textColorMode) === 'custom' && (_jsxs("label", { className: "wss-row", children: [_jsx("span", { children: "\u81EA\u5B9A\u4E49\u989C\u8272" }), _jsx("input", { type: "color", className: "wss-textcolor-custom", value: normalizeHexColor(settings.textColor), onChange: (e) => applyRuntime({ textColor: e.target.value }) })] })), _jsxs("label", { className: "wss-slider", children: [_jsxs("span", { className: "wss-slider-head", children: [_jsx("span", { children: "\u6587\u5B57\u63CF\u8FB9" }), _jsx("span", { className: "wss-value", children: outlineLabel(settings.textOutline) })] }), _jsx("input", { type: "range", className: "wss-textcolor-outline", min: 0, max: TEXT_OUTLINE_MAX, step: 1, value: normalizeOutlineLevel(settings.textOutline), onChange: (e) => applyRuntime({ textOutline: Number(e.target.value) }) })] })] })] })] })), _jsxs("details", { className: "wss-details", "data-tone": liveState, children: [_jsxs("summary", { className: "wss-details-head", children: [_jsx("span", { className: "wss-details-title", children: "\u5B9E\u65F6\u6E32\u67D3" }), _jsx("span", { className: "wss-details-hint", "data-tone": liveState, children: liveState === 'ok' ? '正常' : liveState === 'failed' ? '需要处理' : '待机' })] }), _jsxs("div", { className: "wss-details-body", children: [_jsxs("div", { className: "wss-live-status", "data-state": liveState, children: [_jsx("p", { className: "wss-section-desc wss-live-current", children: liveCurrent }), liveMemory && _jsx("p", { className: "wss-section-desc wss-live-memory", children: liveMemory })] }), envIssues.map((issue) => (_jsx("p", { className: "wss-section-desc wss-env-issue", "data-tone": issue.tone, "data-issue": issue.key, children: issue.text }, issue.key))), videoHealth && (_jsxs("p", { className: "wss-section-desc wss-video-health", "data-state": videoHealth.state, children: ["\u89C6\u9891\u58C1\u7EB8\uFF1A", formatVideoHealthLine(videoHealth)] })), _jsxs("div", { className: "wss-row", children: [_jsx("button", { type: "button", className: "wss-live-retry", onClick: retryLive, children: "\u91CD\u8BD5\u5B9E\u65F6\u6E32\u67D3" }), _jsx("button", { type: "button", className: "wss-live-forget", onClick: forgetFailures, children: "\u6E05\u9664\u5931\u8D25\u8BB0\u5FC6" })] })] })] }), _jsxs("section", { className: "wss-section wss-about", "aria-label": "\u5173\u4E8E", children: [_jsxs("header", { className: "wss-section-head", children: [_jsx("h4", { className: "wss-section-title", children: "\u5173\u4E8E" }), _jsx("span", { className: "wss-section-hint", children: "MIT \u00B7 \u5F00\u6E90" })] }), _jsx("p", { className: "wss-section-desc", children: "MIT \u5F00\u6E90\u3002\u5982\u679C\u5B83\u8BA9\u4F60\u7684\u754C\u9762\u597D\u770B\u4E86\uFF0C\u70B9\u4E2A Star \u5C31\u662F\u6700\u5927\u7684\u652F\u6301\uFF1B\u54EA\u5F20\u58C1\u7EB8\u6E32\u67D3\u4E0D\u6B63\u5E38\uFF0C\u5E26 Workshop ID \u63D0\u4E2A Issue \u5373\u53EF\u3002" }), _jsxs("p", { className: "wss-section-desc wss-about-version", children: ["\u7248\u672C v", PLUGIN_VERSION] }), _jsx("div", { className: "wss-row", children: _jsx("button", { type: "button", className: "wss-diagnostics-copy", onClick: () => void copyDiagnostics(), children: "\u590D\u5236\u8BCA\u65AD\u4FE1\u606F" }) }), _jsxs("div", { className: "wss-about-links", children: [_jsx("a", { className: "wss-about-link", "data-primary": "true", href: "https://github.com/yu502950715yang/dsh-use-wallpaper", target: "_blank", rel: "noreferrer", children: "\u2B50 Star \u9879\u76EE" }), _jsx("a", { className: "wss-about-link", href: "https://github.com/yu502950715yang/dsh-use-wallpaper/issues/new", target: "_blank", rel: "noreferrer", children: "\u53CD\u9988\u95EE\u9898" }), _jsx("a", { className: "wss-about-link", href: "https://github.com/yu502950715yang/dsh-use-wallpaper#readme", target: "_blank", rel: "noreferrer", children: "\u4F7F\u7528\u6587\u6863" })] })] })] }), message && _jsx("p", { className: "wss-message", role: "status", children: message })] }));
}
