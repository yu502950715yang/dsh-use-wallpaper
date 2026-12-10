import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { createWallpaperListCache } from './list-cache.js';
import { createMediaSessionService } from './media-session.js';
import { resolveWallpaperSceneSource } from './scene-source.js';
import { injectWebShims } from '../shared/web-audio-shim.js';
import { PkgReader } from './pkg-reader.js';
import { probeSteamPaths, readSteamInstallPathFromRegistry, readLibraryFoldersVdf, DEFAULT_STEAM_ROOTS } from './steam-paths.js';
import { framesDirOf } from './data-dir.js';
import { createSceneFrameStore, DEFAULT_MAX_FRAME_BYTES } from './scene-frame-store.js';
import { createLocalMediaIndex, probeLocalMedia } from './local-media.js';
import { revealInExplorer } from './reveal.js';
import { pickPath } from './pick.js';
import { readFileLimited, MAX_METADATA_BYTES, MAX_PREVIEW_BYTES, MAX_WEB_ASSET_BYTES } from './file-limits.js';
import { extractEmbeddedMp4, probeEmbeddedMp4 } from './scene-media-probe.js';
import { collectUserProperties } from './user-props.js';
import { WALLPAPER_ROUTES } from '../shared/routes.js';
// 场景素材流式阈值：≥8MB 或音视频改用 createReadStream，避免 132MB 音频整块驻留
export const STREAM_ASSET_BYTES = 8 * 1024 * 1024;
// PkgReader 缓存：按 (path, mtime) 命中，超 entries/bytes 预算时淘汰最旧项。
export function createPkgReaderCache(opts = {}) {
    const maxEntries = opts.maxEntries ?? 32;
    const maxBytes = opts.maxBytes ?? 256 * 1024 * 1024;
    const cache = new Map();
    let bytes = 0;
    const evict = () => {
        while (cache.size > maxEntries || bytes > maxBytes) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined)
                break;
            const hit = cache.get(oldest);
            cache.delete(oldest);
            bytes -= hit.reader.byteLength;
        }
    };
    return {
        get(pkgPath) {
            let mtimeMs = 0;
            try {
                mtimeMs = statSync(pkgPath).mtimeMs;
            }
            catch {
                // 不可读：mtime 归零，保证不误命中旧缓存（构造会抛出并走 500 分支）
            }
            const hit = cache.get(pkgPath);
            if (hit && hit.mtimeMs === mtimeMs)
                return hit.reader;
            const reader = new PkgReader(pkgPath);
            // 超大单包不入缓存，避免冲掉其他壁纸条目（代价：每次请求重读）
            if (reader.byteLength > maxBytes)
                return reader;
            if (hit) {
                cache.delete(pkgPath);
                bytes -= hit.reader.byteLength;
            }
            cache.set(pkgPath, { mtimeMs, reader });
            bytes += reader.byteLength;
            evict();
            return reader;
        },
        stats: () => ({ entries: cache.size, bytes }),
    };
}
const DEFAULT_PKG_CACHE = createPkgReaderCache();
export function getPkgReader(pkgPath) {
    return DEFAULT_PKG_CACHE.get(pkgPath);
}
const MIME = {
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
function isSafeToken(s) {
    return /^[A-Za-z0-9._-]+$/.test(s) && !s.includes('..');
}
// ── 引擎 assets 目录（VFS 的 `/`）─────────────────────────────────────────────────────
// WE 把**引擎 assets 目录也挂载在 VFS 的 `/`** 上（lwe WallpaperApplication.cpp:85-99 的挂载顺序：
// 壁纸目录 → scene.pkg → 引擎 assets → cwd），所以 scene.json 里的路径（`fonts/X.ttf`、
// `materials/...`）是 **VFS 相对路径**，文件可能只在 `<WE 安装目录>/assets/` 里。
// 全库实测：33 个带 font 的 text 对象里 21 个是文件路径，其中 **11 个只在引擎目录**（5 张壁纸）——
// 用户报告「魔兽之门」1922570576 的 3D Clock 就是其一（该 scene.pkg 48 个条目里零字体文件）。
// 只放行**相对路径**（绝对路径、'..'、Windows 分隔符一律拒绝）。
export function isSafeAssetName(name) {
    return !!name && !name.includes('..') && !name.includes('\\') && !name.startsWith('/');
}
/** 解析「引擎目录 + VFS 相对路径」，并证明结果没有跳出 `<weAssetsDir>/assets`（resolve + 前缀比较，
 *  与本文件其它路由同一手法）。越界 / 不存在 / 不是文件 → null（调用方按未命中继续）。 */
export function resolveEngineAsset(weAssetsDir, name) {
    if (!isSafeAssetName(name))
        return null;
    const base = resolve(weAssetsDir, 'assets');
    const full = resolve(base, name);
    if (full !== base && !full.startsWith(base + sep))
        return null;
    if (!existsSync(full) || !statSync(full).isFile())
        return null;
    return full;
}
function json(res, code, value, headers = {}) {
    const body = Buffer.from(JSON.stringify(value), 'utf8');
    res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff',
        ...headers,
    });
    res.end(body);
}
// ETag 弱比较：去掉 W/ 前缀后比较（If-None-Match 兼容强弱两种写法）
function stripWeakEtag(tag) {
    return tag.startsWith('W/') ? tag.slice(2) : tag;
}
// .tex 原始字节响应（pkg 与引擎目录两个来源共用）；动态内容禁缓存，避免切壁纸后读到陈旧纹理
function sendTexture(res, body) {
    res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
}
// 可由浏览器执行/解析的后缀：一律按二进制下载（防「用户素材 → GUI origin 执行」的同源 XSS）。
// 正常 scene 资源（.tex/.ttf/.json/图片/音视频）不在此列。
const DANGEROUS_EXTS = new Set(['.html', '.htm', '.xhtml', '.svg', '.js', '.mjs', '.cjs', '.xml']);
function extOf(name) {
    return '.' + (name.split('.').pop() ?? '').toLowerCase();
}
function mimeOfAsset(name) {
    const ext = extOf(name);
    if (DANGEROUS_EXTS.has(ext))
        return 'application/octet-stream';
    return MIME[ext] ?? 'application/octet-stream';
}
// 单区间 Range（含首含尾）：无 Range → null；非法/多区间/越界 → 'invalid'（调用方回 416）
function parseRangeHeader(value, size) {
    if (value === undefined)
        return null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(value).trim());
    if (!m || (m[1] === '' && m[2] === ''))
        return 'invalid';
    if (size <= 0)
        return 'invalid';
    if (m[1] === '') {
        const suffix = Number(m[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0)
            return 'invalid';
        return { start: Math.max(size - suffix, 0), end: size - 1 };
    }
    const start = Number(m[1]);
    if (!Number.isSafeInteger(start) || start >= size)
        return 'invalid';
    if (m[2] === '')
        return { start, end: size - 1 };
    const end = Number(m[2]);
    if (!Number.isSafeInteger(end) || end < start)
        return 'invalid';
    return { start, end: Math.min(end, size - 1) };
}
// 场景素材统一出口：支持 Range/HEAD；大素材或音视频流式，小素材保持整块 Buffer
function sendSceneAsset(req, res, name, source, streamThreshold) {
    const mime = mimeOfAsset(name);
    const dangerous = DANGEROUS_EXTS.has(extOf(name));
    const size = source.size;
    const range = parseRangeHeader(req.headers?.range, size);
    if (range === 'invalid') {
        res.writeHead(416, {
            'Content-Type': mime,
            'Content-Range': `bytes */${size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': 0,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        });
        res.end();
        return;
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    const headers = {
        'Content-Type': mime,
        'Content-Length': size === 0 ? 0 : end - start + 1,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    };
    if (dangerous)
        headers['Content-Disposition'] = 'attachment';
    if (range)
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    const isHead = String(req.method ?? 'GET').toUpperCase() === 'HEAD';
    const stream = size >= streamThreshold || mime.startsWith('audio/') || mime.startsWith('video/');
    // 小素材先读再回：读取失败仍能按未命中 404（旧行为），不把头部提前写出
    let body = null;
    if (!isHead && !stream && size > 0) {
        try {
            body = range ? source.readAll().subarray(start, end + 1) : source.readAll();
        }
        catch {
            json(res, 404, { error: 'no such asset' });
            return;
        }
    }
    res.writeHead(range ? 206 : 200, headers);
    if (isHead || size === 0) {
        res.end();
        return;
    }
    if (body) {
        res.end(body);
        return;
    }
    const file = source.openRange(start, end);
    file.on('error', () => res.destroy?.());
    file.pipe(res);
}
// 真实 WebRoute 无 params/query 注入：从 req.url 解析 pathname 段与 query
// （WHATWG URL 的 dot-segment 规范化天然折叠 '..' 段，是第一层穿越防护）
function parseUrl(req) {
    const u = new URL(req.url ?? '/', 'http://localhost');
    return { segs: u.pathname.split('/').filter(Boolean), search: u.searchParams };
}
// ── 开机动画本地视频 ────────────────────────────────────────────────────────────────
// 本地视频素材由宿主代读（浏览器无法直接打开任意路径），只允许本机回环来源：
// dsh web 可绑 0.0.0.0，不设此闸就等于给远程访问者一个任意文件读取口子。
export function isLoopbackRemote(remoteAddress) {
    const addr = String(remoteAddress ?? '').trim().toLowerCase();
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}
// Host 头也必须是回环主机：DNS rebinding 页面连接同样是本地套接字，只查来源地址挡不住。
// 支持 `127.0.0.1:port` / `localhost:port` / `[::1]:port` / `[::1]`；缺失或其它主机 → false。
export function isLoopbackHostHeader(host) {
    const raw = String(host ?? '').trim().toLowerCase();
    if (!raw)
        return false;
    if (raw === '::1')
        return true;
    if (raw.startsWith('[')) {
        const end = raw.indexOf(']');
        return end > 1 && raw.slice(1, end) === '::1';
    }
    const hostname = raw.includes(':') ? raw.slice(0, raw.lastIndexOf(':')) : raw;
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}
// 两条 boot 路由的统一闸门：来源地址与 Host 头都必须是回环。
export function isLoopbackRequest(req) {
    return isLoopbackRemote(req?.socket?.remoteAddress) && isLoopbackHostHeader(req?.headers?.host);
}
const BOOT_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
// 返回绝对路径 + 文件大小；path 来自设置面板手填，必须拦下 UNC/网络路径、相对路径与非视频扩展名。
export function resolveBootVideoPath(raw) {
    const p = String(raw ?? '').trim();
    // UNC（`\\host\share`，含 `\\?\` 长路径前缀）会让宿主发起 SMB/NTLM 连接。
    // 前两个字符都是分隔符即拒绝，覆盖 `\\`、`//` 及 `/\`、`\/` 混合变体（Windows 同样按 UNC 解析）。
    const twoSeps = p.length >= 2 && (p[0] === '/' || p[0] === '\\') && (p[1] === '/' || p[1] === '\\');
    if (!p || twoSeps || p.includes('\0'))
        return { ok: false, code: 400 };
    if (!isAbsolute(p))
        return { ok: false, code: 400 };
    const ext = '.' + (p.split('.').pop() ?? '').toLowerCase();
    if (!BOOT_VIDEO_EXTS.has(ext))
        return { ok: false, code: 400 };
    try {
        const st = statSync(p);
        if (!st.isFile())
            return { ok: false, code: 404 };
        return { ok: true, file: p, size: st.size };
    }
    catch {
        return { ok: false, code: 404 };
    }
}
// 读取 POST body：超限立即停止累积、丢弃剩余流并返回 too-large（调用方回 413）。
function readBody(req, maxBytes) {
    return new Promise((resolve) => {
        const chunks = [];
        let total = 0;
        let settled = false;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            resolve(result);
        };
        req.on('data', (chunk) => {
            if (settled)
                return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buf.length;
            if (total > maxBytes) {
                chunks.length = 0;
                finish({ ok: false, reason: 'too-large' });
                req.resume?.();
                return;
            }
            chunks.push(buf);
        });
        req.on('end', () => finish({ ok: true, body: Buffer.concat(chunks) }));
        req.on('error', () => finish({ ok: false, reason: 'error' }));
        // 客户端中途断开时也必须 settle，否则 handler 的 await 永久悬挂
        req.on('close', () => finish({ ok: false, reason: 'error' }));
    });
}
export function registerWallpaperRoutes(ctx, opts) {
    ctx.inject(['webServer'], (httpCtx) => {
        const rawServer = httpCtx.webServer;
        // S2 加固（2026-11-10）：记录「GUI 页面的 Host」——非 /web 路由被请求时记下（上限 64，超出忽略、不淘汰）。
        // /wallpapers/web 若收到这些 Host 的请求，说明壁纸 iframe 自我导航回 GUI origin 想拿壁纸文档
        // （此时新文档 origin = GUI origin 且 sandbox 的 allow-same-origin 仍在 ⇒ 可访问 parent.document）⇒ 403。
        // 壁纸 iframe 的承载 origin 是「另一回环主机名」（dsh web）或「宿主 transport origin」（桌面壳），
        // **前者**必然 != GUI Host；后者恰恰等于桌面壳代理请求的 Host。
        // 2026-11-12 修正（桌面版全部 web 壁纸 403）：只登记浏览器页面**直接发起**的请求——
        // 桌面壳把 dsh-app://app 的插件请求经 Electron fetch 代理到宿主（forwardWebRequest 显式删除
        // sec-fetch-site，且 Sec-* 是 fetch 禁止头），这类请求永远没有 Sec-Fetch-Site；而真实浏览器请求
        // （dsh web 的 GUI、以及壁纸自我导航逃逸）都带它。1.0 设计文档「桌面版不参与 HTTP Host 判定」的
        // 意图由本判据落实；若把代理请求也登记，桌面 iframe（承载 origin = 宿主 HTTP origin）会恒 403。
        const guiHosts = new Set();
        const GUI_HOST_MAX = 64;
        // 只增不淘汰：淘汰会让跨站请求伪造别名 Host 把真正的 GUI Host 挤出集合，从而绕过 403。
        const rememberGuiHost = (req) => {
            if (typeof req?.headers?.['sec-fetch-site'] !== 'string')
                return;
            const host = String(req?.headers?.host ?? '').trim().toLowerCase();
            if (!host || guiHosts.has(host) || guiHosts.size >= GUI_HOST_MAX)
                return;
            guiHosts.add(host);
        };
        // 统一包装 register：非 /web 路由在入口记录 GUI Host；/web 自身不记录（否则会把自己判成 GUI）。
        const server = {
            register: (route) => {
                if (route.path === WALLPAPER_ROUTES.web)
                    return rawServer.register(route);
                const inner = route.handler;
                return rawServer.register({
                    ...route,
                    handler: (req, res) => { rememberGuiHost(req); return inner(req, res); },
                });
            },
        };
        // S1 加固（2026-11-10）：boot 本地视频的唯一允许路径 = profile config 的 bootAnimationLocalPath。
        // query 的 path 仅供 client 复述同一值（不一致或未配置 ⇒ 403，一个字节都不读）。
        // 未配置时不得读任何文件 —— 此前 ?path= 接受任意绝对路径，同源 web 壁纸 iframe 可读任意本地视频。
        const resolveConfiguredBootPath = (search) => {
            const configured = (opts.state?.bootAnimationLocalPath ?? '').trim();
            if (!configured)
                return { ok: false, code: 403 };
            const requested = (search.get('path') ?? '').trim();
            if (requested !== '' && requested !== configured)
                return { ok: false, code: 403 };
            return resolveBootVideoPath(configured);
        };
        // 每次请求解析实时目录：state（热更新）优先，兼容旧静态 wallpaperDir 参数
        const dir = () => opts.state?.wallpaperDir ?? opts.wallpaperDir ?? '';
        const hasDir = () => dir().trim() !== '';
        const assetsDir = () => opts.state?.weAssetsDir ?? opts.weAssetsDir;
        // scene 资源解析：pkg 名与入口名来自 project.json.file（WE 模板可能是 gifscene.pkg）；preset 取依赖目录。
        // 规则见 scene-source.ts（对齐 we-layerd WeProjectSource.cpp::ResolveProjectSource）。
        function sceneSourceOf(id) {
            return resolveWallpaperSceneSource(dir(), id);
        }
        // preset 属性默认值覆盖：preset 自身 project.json 的 `preset` 对象按属性 key 替换依赖默认值。
        function applyPresetDefaults(id, resDir, list) {
            if (resDir === join(dir(), id))
                return list;
            try {
                const raw = readFileLimited(join(dir(), id, 'project.json'), MAX_METADATA_BYTES);
                if (!raw)
                    return list;
                const own = JSON.parse(raw.toString('utf8'));
                const preset = own?.preset;
                if (!preset || typeof preset !== 'object' || Array.isArray(preset))
                    return list;
                const values = preset;
                return list.map((p) => {
                    const v = values[p.key];
                    if (v === undefined || typeof v !== typeof p.value)
                        return p;
                    return { ...p, value: v };
                });
            }
            catch {
                return list;
            }
        }
        // 抓帧目录 = <dataDir>/frames（Task 1）；未配 dataDir 时写接口 500、读接口按无帧 404
        const frameStore = opts.dataDir ? createSceneFrameStore(framesDirOf(opts.dataDir)) : null;
        // 壁纸列表缓存：按根目录 mtime 失效，命中不重扫；refresh=1 强制重扫
        const listCache = createWallpaperListCache();
        // 媒体会话：watcher 进程懒启动；ownAppId 用于剔除宿主自身会话（否则会把 DSH 页面当播放中）
        const mediaSession = opts.mediaSession ?? createMediaSessionService({
            ownAppId: basename(process.execPath),
            log: (msg) => console.warn(`[wallpaper-engine] ${msg}`),
        });
        const disposeMedia = () => mediaSession.dispose();
        // webServer 销毁时释放 watcher（Cordis 新旧两种清理 API 都兼容，同 client/index.ts）
        if (typeof httpCtx?.effect === 'function')
            httpCtx.effect(() => disposeMedia, 'wallpaper-engine: media session');
        else if (typeof httpCtx?.on === 'function')
            httpCtx.on('dispose', disposeMedia);
        // 自定义媒体（只引用本地路径，不复制文件）。两条动作共用同一 prefix：
        // probe = 设置面板的「校验路径」（只回环），<id>/file = 按映射表读文件（见后）。
        // 独立路径 /wallpapers/local-probe 会被本 prefix 抢先匹配，故走段内的 probe 动作。
        const localMedia = createLocalMediaIndex();
        server.register({
            kind: 'prefix', path: WALLPAPER_ROUTES.local,
            handler: (req, res) => {
                const { segs, search } = parseUrl(req);
                if (segs.length < 3)
                    return json(res, 404, { error: 'bad path' });
                if (segs[2] === 'probe') {
                    if (!isLoopbackRequest(req))
                        return json(res, 403, { error: 'loopback only' });
                    const probe = probeLocalMedia(search.get('path') ?? '');
                    return json(res, probe.ok ? 200 : 400, probe);
                }
                if (segs.length >= 4 && segs[3] === 'file') {
                    const id = segs[2];
                    if (!isSafeToken(id))
                        return json(res, 400, { error: 'bad id' });
                    // 路径只来自扫描映射表：请求里的任何 path 参数都不参与（同 boot 本地视频的 S1 加固）。
                    const filePath = localMedia.resolve(opts.state?.customMediaPath ?? '', id);
                    if (!filePath)
                        return json(res, 404, { error: 'not found' });
                    let size = 0;
                    try {
                        size = statSync(filePath).size;
                    }
                    catch {
                        return json(res, 404, { error: 'not found' });
                    }
                    // 复用场景素材管线：<video> 拖动进度条依赖 Range/206/HEAD；no-store 让替换同名文件立刻生效。
                    return sendSceneAsset(req, res, basename(filePath), {
                        size,
                        readAll: () => readFileSync(filePath),
                        openRange: (start, end) => createReadStream(filePath, { start, end }),
                    }, opts.streamAssetBytes ?? STREAM_ASSET_BYTES);
                }
                json(res, 404, { error: 'no such action' });
            },
        });
        // 打开壁纸所在目录：唯一会启动系统进程的路由 ⇒ 只回环 + 目录只由服务端解析。
        // 两种目标：id（自定义映射表 / workshop 壁纸目录）与 target=custom（打开配置路径本身）。
        // 请求里的 path 一律不参与（同 §5.55 给 boot 本地视频定的规矩）。
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.reveal,
            handler: (req, res) => {
                if (!isLoopbackRequest(req))
                    return json(res, 403, { ok: false, error: 'forbidden' });
                const { search } = parseUrl(req);
                let target = null;
                if (search.get('target') === 'custom') {
                    // 「我的媒体」条上的「打开目录」：路径来自配置（不是请求），文件则取其所在目录。
                    const configured = (opts.state?.customMediaPath ?? '').trim();
                    if (configured && isAbsolute(configured)) {
                        try {
                            target = statSync(configured).isDirectory() ? configured : dirname(configured);
                        }
                        catch {
                            target = null;
                        }
                    }
                }
                else {
                    const id = String(search.get('id') ?? '').trim();
                    if (!id || !isSafeToken(id))
                        return json(res, 400, { ok: false, error: 'bad id' });
                    const localFile = localMedia.resolve(opts.state?.customMediaPath ?? '', id);
                    target = localFile ? dirname(localFile) : hasDir() ? join(dir(), id) : null;
                }
                // 404 由路由自己判：不指望执行器实现细节（映射表命中 ≠ 目录此刻还在）。
                if (!target)
                    return json(res, 404, { ok: false, error: 'not-found' });
                try {
                    if (!statSync(target).isDirectory())
                        return json(res, 404, { ok: false, error: 'not-found' });
                }
                catch {
                    return json(res, 404, { ok: false, error: 'not-found' });
                }
                const result = (opts.reveal ?? revealInExplorer)(target);
                const code = result.ok ? 200 : result.error === 'unsupported' ? 501 : result.error === 'not-found' ? 404 : 500;
                json(res, code, result);
            },
        });
        // 弹系统对话框选路径：浏览器拿不到绝对路径，只能由 host 弹。同样只回环（弹窗是 UI 骚扰面）。
        // 取消/超时按 200 + body 返回，让面板给出不同文案（不必让 client 同时看 status 与 body）。
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.pick,
            handler: async (req, res) => {
                if (!isLoopbackRequest(req))
                    return json(res, 403, { ok: false, error: 'forbidden' });
                const { search } = parseUrl(req);
                const mode = search.get('mode') === 'file' ? 'file' : 'dir';
                const result = await (opts.pick ? opts.pick(mode) : pickPath(mode));
                const code = result.ok ? 200 : result.error === 'unsupported' ? 501 : result.error === 'failed' ? 500 : 200;
                json(res, code, result);
            },
        });
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.list,
            handler: async (_req, res) => {
                // WebRoute 不区分 HTTP 方法（浏览器仅用 GET），此处不校验方法
                const { search } = parseUrl(_req);
                const { list, etag } = await listCache.get(dir(), {
                    refresh: search.get('refresh') === '1',
                    customMediaPath: opts.state?.customMediaPath ?? '',
                });
                const headers = { ETag: etag, 'Cache-Control': 'no-cache' };
                // 弱比较：命中即 304，只回 ETag 头、无 body
                const inm = String(_req.headers?.['if-none-match'] ?? '').trim();
                if (inm && stripWeakEtag(inm) === stripWeakEtag(etag)) {
                    res.writeHead(304, headers);
                    res.end();
                    return;
                }
                json(res, 200, list, headers);
            },
        });
        server.register({
            kind: 'prefix', path: WALLPAPER_ROUTES.media,
            // 匹配 /wallpapers/media/<id>/preview 与 /wallpapers/media/<id>/file（file 支持 Range/HEAD）
            handler: (req, res) => {
                const { segs } = parseUrl(req);
                if (segs.length < 4)
                    return json(res, 400, { error: 'bad path' });
                const id = segs[2];
                const action = segs[3];
                if (!isSafeToken(id))
                    return json(res, 400, { error: 'bad id' });
                if (!hasDir())
                    return json(res, 404, { error: 'wallpaper dir not configured' });
                if (action === 'preview') {
                    const base = join(dir(), id);
                    const max = opts.maxPreviewBytes ?? MAX_PREVIEW_BYTES;
                    for (const ext of ['.gif', '.jpg', '.jpeg', '.png']) {
                        const p = join(base, 'preview' + ext);
                        if (!existsSync(p))
                            continue;
                        let body;
                        try {
                            if (statSync(p).size > max)
                                return json(res, 413, { error: 'asset too large' });
                            body = readFileSync(p);
                        }
                        catch {
                            return json(res, 404, { error: 'no preview' });
                        }
                        res.writeHead(200, { 'Content-Type': MIME[ext], 'Content-Length': body.length });
                        return res.end(body);
                    }
                    json(res, 404, { error: 'no preview' });
                }
                else if (action === 'file') {
                    // file 名来自 project.json（扫描结果），这里按 id 读取 project.json 获得
                    try {
                        const raw = readFileLimited(join(dir(), id, 'project.json'), MAX_METADATA_BYTES);
                        if (!raw)
                            return json(res, 404, { error: 'not found' });
                        const pj = JSON.parse(raw.toString('utf8'));
                        const file = String(pj.file ?? '');
                        if (!file || file.includes('..') || file.includes('/') || file.includes('\\')) {
                            return json(res, 400, { error: 'bad file' });
                        }
                        const p = join(dir(), id, file);
                        if (!existsSync(p))
                            return json(res, 404, { error: 'no file' });
                        // 视频出口复用场景素材管线：<video> 拖动进度条依赖 Range/206/HEAD
                        const size = statSync(p).size;
                        sendSceneAsset(req, res, file, {
                            size,
                            readAll: () => readFileSync(p),
                            openRange: (start, end) => createReadStream(p, { start, end }),
                        }, opts.streamAssetBytes ?? STREAM_ASSET_BYTES);
                    }
                    catch {
                        json(res, 404, { error: 'not found' });
                    }
                }
                else {
                    json(res, 404, { error: 'no such action' });
                }
            },
        });
        // 开机动画：本地视频流式（仅回环）。sendSceneAsset 复用 Range/HEAD/206/416 语义。
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.bootLocalVideo,
            handler: (req, res) => {
                if (!isLoopbackRequest(req))
                    return json(res, 403, { error: 'loopback only' });
                const { search } = parseUrl(req);
                const parsed = resolveConfiguredBootPath(search);
                if (!parsed.ok)
                    return json(res, parsed.code, { error: parsed.code === 404 ? 'not found' : 'bad path' });
                sendSceneAsset(req, res, parsed.file, {
                    size: parsed.size,
                    readAll: () => readFileSync(parsed.file),
                    openRange: (start, end) => createReadStream(parsed.file, { start, end }),
                }, 0);
            },
        });
        // 开机动画：本地路径校验（设置面板「校验」按钮；不读内容、不探测编码）
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.bootProbe,
            handler: (req, res) => {
                if (!isLoopbackRequest(req))
                    return json(res, 403, { error: 'loopback only' });
                const { search } = parseUrl(req);
                // 与 local-video 共用同一套校验，保证 NUL/相对路径/目录/不存在 的 400/404 完全一致
                const parsed = resolveConfiguredBootPath(search);
                if (!parsed.ok) {
                    return json(res, parsed.code, {
                        ok: false, exists: false, isFile: false, size: 0, playable: false,
                        error: parsed.code === 404 ? 'not found' : 'bad path',
                    });
                }
                const ext = '.' + (parsed.file.split('.').pop() ?? '').toLowerCase();
                return json(res, 200, { ok: true, exists: true, isFile: true, size: parsed.size, playable: true, ext });
            },
        });
        server.register({
            kind: 'prefix', path: WALLPAPER_ROUTES.scene,
            // 匹配 /wallpapers/scene/<id>/{asset|video-probe|embedded-video}；asset 支持 Range/HEAD/流式
            handler: (_req, res) => {
                const { segs, search } = parseUrl(_req);
                if (segs.length < 4)
                    return json(res, 400, { error: 'bad path' });
                const id = segs[2];
                const action = segs[3];
                if (!hasDir())
                    return json(res, 404, { error: 'wallpaper dir not configured' });
                if (action === 'video-probe' || action === 'embedded-video') {
                    if (!isSafeToken(id))
                        return json(res, 400, { error: 'bad id' });
                    const pkgPath = sceneSourceOf(id).pkgPath;
                    if (action === 'video-probe') {
                        // 探测失败按无视频处理（降级链继续走抓帧/预览，不向调用方抛错）
                        const video = existsSync(pkgPath) && probeEmbeddedMp4(pkgPath);
                        res.setHeader?.('Cache-Control', 'no-store');
                        return json(res, 200, { video });
                    }
                    const hit = existsSync(pkgPath) ? extractEmbeddedMp4(pkgPath) : null;
                    if (!hit)
                        return json(res, 404, { error: 'no embedded video' });
                    // 不做 Range：本场景是整包循环播放（v0.8 约定），一律 200 全量
                    res.writeHead(200, {
                        'Content-Type': 'video/mp4',
                        'Content-Length': hit.bytes.length,
                        'Cache-Control': 'no-store',
                    });
                    return res.end(hit.bytes);
                }
                if (action !== 'asset')
                    return json(res, 404, { error: 'no such action' });
                const name = search.get('name') ?? '';
                if (!isSafeToken(id))
                    return json(res, 400, { error: 'bad id' });
                // 资源名是 pkg 容器内条目名，可含 Unicode 文件名（俄文/中文等）、标点（《》等）与空格；
                // 白名单放行字母/数字/标点/空格/._-/斜杠，仍拒绝 '..' 穿越（readEntry 内 isSafeName 二次校验）。
                if (!name || !/^[\p{L}\p{N}\p{P} ._\/-]+$/u.test(name) || name.includes('..')) {
                    return json(res, 400, { error: 'bad name' });
                }
                const pkgPath = sceneSourceOf(id).pkgPath;
                // ① pkg 条目（WE 挂载顺序里壁纸包先于引擎 assets）：只取区间元数据，流式不读整块
                let source = null;
                if (existsSync(pkgPath)) {
                    try {
                        const reader = getPkgReader(pkgPath);
                        const range = reader.entryAbsRange(name);
                        if (range) {
                            source = {
                                size: range.end - range.start,
                                readAll: () => reader.readEntry(name),
                                openRange: (start, end) => createReadStream(reader.pkgPath, {
                                    start: range.start + start,
                                    end: range.start + end,
                                }),
                            };
                        }
                    }
                    catch {
                        return json(res, 500, { error: 'internal error' });
                    }
                }
                // ② 引擎 assets 目录回退（字体等 WE 内置素材；`weAssetsDir` 未配 → 直接 404）
                if (!source) {
                    const we = assetsDir();
                    const fromEngine = we ? resolveEngineAsset(we, name) : null;
                    if (fromEngine) {
                        try {
                            const size = statSync(fromEngine).size;
                            source = {
                                size,
                                readAll: () => readFileSync(fromEngine),
                                openRange: (start, end) => createReadStream(fromEngine, { start, end }),
                            };
                        }
                        catch {
                            // 读失败按未命中处理（下面的 404），不泄漏内部错误
                        }
                    }
                }
                if (!source)
                    return json(res, 404, { error: 'no such asset' });
                return sendSceneAsset(_req, res, name, source, opts.streamAssetBytes ?? STREAM_ASSET_BYTES);
            },
        });
        server.register({
            kind: 'prefix', path: WALLPAPER_ROUTES.frame,
            // 匹配 /wallpapers/frame/<id>：GET/HEAD 取帧、POST 存帧（仅 image/png）、DELETE 删帧
            handler: async (_req, res) => {
                const { segs } = parseUrl(_req);
                if (segs.length !== 3)
                    return json(res, 400, { error: 'bad path' });
                const id = segs[2];
                if (!isSafeToken(id))
                    return json(res, 400, { error: 'bad id' });
                const method = String(_req.method ?? 'GET').toUpperCase();
                if (method === 'POST') {
                    if (!frameStore)
                        return json(res, 500, { error: 'no data dir' });
                    const type = String(_req.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
                    if (type !== 'image/png')
                        return json(res, 415, { error: 'unsupported media type' });
                    const declared = Number(_req.headers?.['content-length']);
                    if (Number.isFinite(declared) && declared > DEFAULT_MAX_FRAME_BYTES) {
                        _req.resume?.(); // 丢弃 body，避免连接残留
                        return json(res, 413, { error: 'too large' });
                    }
                    const body = await readBody(_req, DEFAULT_MAX_FRAME_BYTES);
                    if (!body.ok) {
                        return body.reason === 'too-large'
                            ? json(res, 413, { error: 'too large' })
                            : json(res, 400, { error: 'bad body' });
                    }
                    const result = frameStore.write(id, body.body);
                    if (!result.ok) {
                        if (result.reason === 'too-large')
                            return json(res, 413, { error: 'too large' });
                        if (result.reason === 'bad-png')
                            return json(res, 400, { error: 'bad png' });
                        return json(res, 500, { error: 'write failed' });
                    }
                    return json(res, 201, { ok: true });
                }
                if (method === 'DELETE') {
                    frameStore?.remove(id);
                    return json(res, 200, { ok: true });
                }
                if (method !== 'GET' && method !== 'HEAD')
                    return json(res, 405, { error: 'method not allowed' });
                const png = frameStore?.read(id) ?? null;
                if (!png)
                    return json(res, 404, { error: 'no frame' });
                res.writeHead(200, {
                    'Content-Type': 'image/png',
                    'Content-Length': png.length,
                    'Cache-Control': 'no-store',
                });
                return res.end(png);
            },
        });
        server.register({
            kind: 'prefix', path: WALLPAPER_ROUTES.static,
            // 匹配 /wallpapers/static/<file>：服务插件构建产物（wasm 引擎 glue + .wasm 等，
            // scripts/build-client.mjs 输出到 dist/static/）。
            handler: (_req, res) => {
                const { segs } = parseUrl(_req);
                // 静态资源必须是单段文件名（无子目录）
                if (segs.length !== 3)
                    return json(res, 400, { error: 'bad path' });
                const file = segs[2];
                if (!isSafeToken(file))
                    return json(res, 400, { error: 'bad file' });
                if (!opts.staticDir)
                    return json(res, 500, { error: 'no static dir' });
                // 越界二次校验：staticDir 来自 fileURLToPath（Windows 上可能带尾分隔符且与
                // path.join 的分隔符风格不一致），故先 resolve 规范化（去尾分隔符、统一分隔符）
                // 再比较前缀，避免误判合法文件越界（Task 9 实测：/wallpapers/static/* 全部 400）。
                // isSafeToken 已禁 '..'，resolve 无穿越风险。
                const base = resolve(opts.staticDir);
                const p = resolve(base, file);
                if (p !== base && !p.startsWith(base + sep)) {
                    return json(res, 400, { error: 'bad path' });
                }
                if (!existsSync(p) || !statSync(p).isFile())
                    return json(res, 404, { error: 'no such file' });
                try {
                    const body = readFileSync(p);
                    const ext = '.' + file.split('.').pop()?.toLowerCase();
                    // 静态产物随构建覆盖同名文件，no-store 与场景资源一致，避免浏览器缓存陈旧版本
                    res.writeHead(200, {
                        'Content-Type': MIME[ext] ?? 'application/octet-stream',
                        'Content-Length': body.length,
                        'Cache-Control': 'no-store',
                    });
                    res.end(body);
                }
                catch {
                    json(res, 500, { error: 'internal error' });
                }
            },
        });
        server.register({
            kind: 'prefix', path: WALLPAPER_ROUTES.web,
            // 匹配 /wallpapers/web/<id>/<path...>：web 壁纸静态文件服务（index.html 及其 css/js/img 等）
            handler: (_req, res) => {
                const { segs } = parseUrl(_req);
                // S2：拒绝「从已知 GUI host 发起的壁纸文档请求」——壁纸 iframe 自我导航回 GUI origin 后，
                // 同一路径会返回壁纸自己的 HTML，此时 origin = GUI origin 且 sandbox 的 allow-same-origin
                // 仍在 ⇒ 可访问 parent.document。承载 Host 是另一回环主机名，必然不在此集合（2026-11-10）。
                const reqHost = String(_req?.headers?.host ?? '').trim().toLowerCase();
                if (reqHost && guiHosts.has(reqHost))
                    return json(res, 403, { error: 'gui origin not allowed' });
                if (segs.length < 3)
                    return json(res, 400, { error: 'bad path' });
                const id = segs[2];
                if (!isSafeToken(id))
                    return json(res, 400, { error: 'bad id' });
                // 剩余路径段逐段校验：禁止 '..' 穿越与绝对路径
                const rest = segs.slice(3);
                if (rest.some((s) => !s || s === '..' || s.includes('..') || s.includes('\\') || s.includes(':'))) {
                    return json(res, 400, { error: 'bad path' });
                }
                if (!hasDir())
                    return json(res, 404, { error: 'wallpaper dir not configured' });
                const base = join(dir(), id);
                const rel = rest.length === 0 ? 'index.html' : rest.join('/');
                const p = join(base, rel);
                // 二次校验：解析结果必须位于壁纸目录内（防软链/unicode 变体等绕过）
                if (p !== base && !p.startsWith(base + '\\') && !p.startsWith(base + '/')) {
                    return json(res, 400, { error: 'bad path' });
                }
                if (!existsSync(p))
                    return json(res, 404, { error: 'no such file' });
                const st = statSync(p);
                if (!st.isFile())
                    return json(res, 404, { error: 'no such file' });
                // 非 HTML 也走同一整块读路径：先按大小闸门拦下，再决定是否注入
                if (st.size > (opts.maxWebAssetBytes ?? MAX_WEB_ASSET_BYTES)) {
                    return json(res, 413, { error: 'asset too large' });
                }
                try {
                    const body = readFileSync(p);
                    const ext = '.' + rel.split('.').pop()?.toLowerCase();
                    // HTML 注入 web 壁纸 shim（AGENT.md §5.48/§5.57）：指针直传（视差类壁纸需要鼠标）
                    // + 声音 shim（页内 audio/video 跟随面板「声音」开关/音量，宿主经 postMessage 下发）。
                    // 注入失败（无锚点/非 UTF-8 安全）则原样返回，绝不改坏。
                    let out = body;
                    if (ext === '.html' || ext === '.htm') {
                        const patched = injectWebShims(body.toString('utf8'));
                        if (patched !== null)
                            out = Buffer.from(patched, 'utf8');
                    }
                    res.writeHead(200, {
                        'Content-Type': MIME[ext] ?? 'application/octet-stream',
                        'Content-Length': out.length,
                        'Cache-Control': 'no-store',
                        'X-Content-Type-Options': 'nosniff',
                    });
                    res.end(out);
                }
                catch {
                    json(res, 500, { error: 'internal error' });
                }
            },
        });
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.particleTexture,
            // 2026-08-21（wasm 粒子纹理，方案 A）：粒子材质 textures 如 "particle/fog/fog1" 是
            // 引擎内置资源 → WE 引擎从 assets/materials/particle/fog/fog1.tex 读取。本路由从 WE 安装
            // 目录（weAssetsDir）提供该纹理原始字节（TEXV0005，client 侧现有解码管线消费）。
            // 2026-09-29 起带可选 `id`：壁纸自带素材会被打包进它自己的 scene.pkg（`materials/<name>.tex`），
            // 此时引擎目录没有该文件 —— 只查引擎目录会 404，粒子退化成白图软圆点（3793620838 的小鸟）。
            // 查找顺序 = pkg 先、引擎目录后，对齐 WE 的挂载顺序（lwe `Container::m_mountpoints` 顺序遍历，
            // 壁纸目录/scene.pkg 挂在引擎 assets 之前）。
            handler: (_req, res) => {
                const { search } = parseUrl(_req);
                const name = search.get('name') ?? '';
                // name = 材质 textures 路径（含 '/' 子目录），白名单放行字母/数字/标点/空格/._-/斜杠
                if (!name || !/^[\p{L}\p{N}\p{P} ._\/-]+$/u.test(name) || name.includes('..')) {
                    return json(res, 400, { error: 'bad name' });
                }
                // ① 壁纸 scene.pkg。缺 id / pkg 无该条目 → 落回引擎目录（不因 pkg 未命中而报错）。
                const id = search.get('id') ?? '';
                if (id && hasDir() && isSafeToken(id)) {
                    const pkgPath = sceneSourceOf(id).pkgPath;
                    if (existsSync(pkgPath)) {
                        try {
                            const entry = getPkgReader(pkgPath).readEntry(`materials/${name}.tex`);
                            if (entry)
                                return sendTexture(res, entry);
                        }
                        catch {
                            // pkg 存在但不可读：按未命中处理，交给引擎目录
                        }
                    }
                }
                // ② WE 安装目录
                if (!assetsDir())
                    return json(res, 500, { error: 'no we assets dir' });
                const base = resolve(assetsDir(), 'assets', 'materials');
                const p = resolve(base, name + '.tex');
                if (p !== base && !p.startsWith(base + sep))
                    return json(res, 400, { error: 'bad path' });
                if (!existsSync(p) || !statSync(p).isFile())
                    return json(res, 404, { error: 'no such texture' });
                try {
                    sendTexture(res, readFileSync(p));
                }
                catch {
                    json(res, 500, { error: 'internal error' });
                }
            },
        });
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.probe,
            // 2026-08-21（路径可配置化）：自动探测 Steam 安装路径（注册表）+ 全部库
            // （libraryfolders.vdf）+ 常见根，生成壁纸目录与引擎目录候选（带存在性标记）。
            // 设置面板展示候选，用户点选后写入 settings.wallpaperDir/weAssetsDir（热更新）。
            handler: (_req, res) => {
                const result = probeSteamPaths({
                    steamPath: readSteamInstallPathFromRegistry(),
                    readVdf: (install) => readLibraryFoldersVdf(install),
                    extraRoots: [...DEFAULT_STEAM_ROOTS],
                });
                json(res, 200, result);
            },
        });
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.nowPlaying,
            // 只读内存快照；title 仅用于剔除宿主页面自身的会话，不落盘、不记日志
            handler: (_req, res) => {
                const { search } = parseUrl(_req);
                const enabled = opts.mediaIntegrationEnabled?.() ?? true;
                json(res, 200, mediaSession.request({ pageTitle: search.get('title') ?? '', enabled }));
            },
        });
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.nowPlayingThumbnail,
            // rev 来自快照的 thumbnailRev；过期/被淘汰 → 404，客户端保留占位
            handler: (_req, res) => {
                const { search } = parseUrl(_req);
                const rev = Number(search.get('rev') ?? '0');
                if (!Number.isSafeInteger(rev) || rev <= 0)
                    return json(res, 400, { error: 'bad rev' });
                const art = mediaSession.thumbnail(rev);
                if (!art)
                    return json(res, 404, { error: 'no thumbnail' });
                // 封面 MIME 白名单：只放行 image/*，其余回落 image/png（防应用上报 text/html 造成同源 XSS，2026-11-10）
                const rawType = String(art.contentType ?? '').split(/[;\r\n]/)[0].trim().toLowerCase();
                const safeType = /^image\/[a-z0-9.+-]+$/.test(rawType) ? rawType : 'image/png';
                res.writeHead(200, {
                    'Content-Type': safeType,
                    'Content-Length': art.bytes.length,
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff',
                });
                res.end(art.bytes);
            },
        });
        server.register({
            kind: 'exact', path: WALLPAPER_ROUTES.properties,
            // v0.9 用户属性面板：project.json 四类型属性 ∩ scene.json 中 {user} 引用（带 usedBy）。
            // 每次请求重读、任何文件缺失/坏 JSON 都按「无属性」返回 200（不把素材问题升级成 500）。
            handler: (_req, res) => {
                const { search } = parseUrl(_req);
                const id = search.get('id') ?? '';
                if (!isSafeToken(id))
                    return json(res, 400, { error: 'bad id' });
                if (!hasDir())
                    return json(res, 404, { error: 'wallpaper dir not configured' });
                // preset 壁纸（dependency）的属性与 scene 资源都来自依赖目录；音频标记同源。
                const src = sceneSourceOf(id);
                const resDir = src.resDir;
                let projectJson = null;
                let sceneJson = null;
                try {
                    const raw = readFileLimited(join(resDir, 'project.json'), MAX_METADATA_BYTES);
                    if (raw)
                        projectJson = JSON.parse(raw.toString('utf8'));
                }
                catch {
                    // project.json 缺失/不可读/坏 JSON/超限 → 属性为空
                }
                if (existsSync(src.pkgPath)) {
                    try {
                        const entry = getPkgReader(src.pkgPath).readEntry(src.entry);
                        // 包内入口 json 也按元数据上限收口，超限按不可读处理
                        if (entry && entry.length <= MAX_METADATA_BYTES)
                            sceneJson = JSON.parse(entry.toString('utf8'));
                    }
                    catch {
                        // pkg 不可读 / 无 scene.json / 坏 JSON → 属性为空
                    }
                }
                res.setHeader?.('Cache-Control', 'no-store');
                // v0.9 P1：同时下发 project.json 的 supportsaudioprocessing（面板据此提供系统音频入口；
                // 浏览器模式下 getDisplayMedia 捕获系统音频，桌面 App 宿主禁用 ⇒ 失败开放）。
                const general = projectJson?.general;
                json(res, 200, {
                    properties: applyPresetDefaults(id, resDir, collectUserProperties(projectJson, sceneJson)),
                    audioProcessing: general?.supportsaudioprocessing === true,
                });
            },
        });
    });
}
