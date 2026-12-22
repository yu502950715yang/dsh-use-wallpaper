import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve, sep } from 'node:path';
import { MAX_METADATA_BYTES, MAX_WEB_ASSET_BYTES, readFileLimited } from './file-limits.js';
import { isSafeToken, isWebHtmlPath, renderWebAssetBody, resolveWebAsset, webAssetContentType } from './web-assets.js';
export function parseWebRange(value, size) {
    if (value === undefined)
        return { kind: 'none' };
    if (Array.isArray(value))
        return { kind: 'ignore' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(value).trim());
    if (!m || (m[1] === '' && m[2] === ''))
        return { kind: 'ignore' };
    if (size <= 0)
        return { kind: 'unsatisfiable' };
    if (m[1] === '') {
        const suffix = Number(m[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0)
            return { kind: 'ignore' };
        return { kind: 'range', start: Math.max(size - suffix, 0), end: size - 1 };
    }
    const start = Number(m[1]);
    if (!Number.isSafeInteger(start))
        return { kind: 'ignore' };
    if (start >= size)
        return { kind: 'unsatisfiable' };
    if (m[2] === '')
        return { kind: 'range', start, end: size - 1 };
    const end = Number(m[2]);
    if (!Number.isSafeInteger(end) || end < start)
        return { kind: 'ignore' };
    return { kind: 'range', start, end: Math.min(end, size - 1) };
}
export function createWebOriginServer(options) {
    const capability = randomBytes(32).toString('base64url');
    const cap = Buffer.from(capability, 'utf8');
    let httpServer = null;
    let started = null;
    let descriptor = null;
    let disposed = false;
    let port = 0;
    function isWebWallpaperDir(rootDir, id) {
        const root = rootDir.trim();
        if (!root || !isSafeToken(id))
            return false;
        try {
            const realRoot = realpathSync(resolve(root));
            const base = realpathSync(resolve(root, id));
            if (base === realRoot || !base.startsWith(realRoot + sep))
                return false;
            const projectFile = realpathSync(join(base, 'project.json'));
            if (projectFile !== base && !projectFile.startsWith(base + sep))
                return false;
            const raw = readFileLimited(projectFile, MAX_METADATA_BYTES);
            if (!raw)
                return false;
            const project = JSON.parse(raw.toString('utf8'));
            if (typeof project !== 'object' || project === null || Array.isArray(project))
                return false;
            const type = project.type;
            return typeof type === 'string' && type.trim().toLowerCase() === 'web';
        }
        catch {
            return false;
        }
    }
    function fail(res, status, extra = {}) {
        res.writeHead(status, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            ...extra,
        });
        res.end(String(status));
    }
    function sendAsset(req, res, asset) {
        const head = String(req.method ?? 'GET').toUpperCase() === 'HEAD';
        const common = {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
        };
        if (isWebHtmlPath(asset.rel)) {
            const body = renderWebAssetBody(asset);
            res.writeHead(200, {
                ...common,
                'Content-Type': webAssetContentType(asset.rel),
                'Content-Length': body.length,
            });
            res.end(head ? undefined : body);
            return;
        }
        const range = parseWebRange(req.headers.range, asset.size);
        if (range.kind === 'unsatisfiable') {
            res.writeHead(416, {
                ...common,
                'Content-Range': `bytes */${asset.size}`,
                'Content-Length': 0,
            });
            res.end();
            return;
        }
        const start = range.kind === 'range' ? range.start : 0;
        const end = range.kind === 'range' ? range.end : asset.size - 1;
        const headers = {
            ...common,
            'Content-Type': webAssetContentType(asset.rel),
            'Accept-Ranges': 'bytes',
            'Content-Length': asset.size === 0 ? 0 : end - start + 1,
        };
        if (range.kind === 'range')
            headers['Content-Range'] = `bytes ${start}-${end}/${asset.size}`;
        res.writeHead(range.kind === 'range' ? 206 : 200, headers);
        if (head || asset.size === 0) {
            res.end();
            return;
        }
        const stream = createReadStream(asset.filePath, { start, end });
        stream.on('error', () => res.destroy());
        res.on('close', () => stream.destroy());
        stream.pipe(res);
    }
    function handle(req, res) {
        try {
            const method = String(req.method ?? 'GET').toUpperCase();
            if (method !== 'GET' && method !== 'HEAD') {
                fail(res, 405, { Allow: 'GET, HEAD' });
                return;
            }
            if (String(req.headers.host ?? '').toLowerCase() !== `127.0.0.1:${port}`) {
                fail(res, 403);
                return;
            }
            let segs;
            try {
                segs = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
                    .split('/')
                    .filter(Boolean)
                    .map((seg) => decodeURIComponent(seg));
            }
            catch {
                fail(res, 404);
                return;
            }
            if (segs.length < 3 || segs[0] !== 'w') {
                fail(res, 404);
                return;
            }
            const provided = Buffer.from(segs[1] ?? '', 'utf8');
            if (provided.length !== cap.length || !timingSafeEqual(provided, cap)) {
                fail(res, 404);
                return;
            }
            const id = segs[2] ?? '';
            let rootDir;
            try {
                rootDir = options.getWallpaperDir();
            }
            catch {
                fail(res, 404);
                return;
            }
            if (!isWebWallpaperDir(rootDir, id)) {
                fail(res, 404);
                return;
            }
            const asset = resolveWebAsset(rootDir, id, segs.slice(3), options.maxBytes ?? MAX_WEB_ASSET_BYTES);
            if (!asset.ok) {
                fail(res, asset.status === 413 ? 413 : 404);
                return;
            }
            sendAsset(req, res, asset);
        }
        catch {
            if (!res.headersSent)
                fail(res, 500);
            else
                res.destroy();
        }
    }
    function closeServer(s) {
        return new Promise((resolveClose) => {
            s.close(() => resolveClose());
            s.closeAllConnections?.();
        });
    }
    async function ensureStarted() {
        if (disposed)
            throw new Error('web origin closed');
        if (descriptor)
            return descriptor;
        if (started)
            return started;
        started = (async () => {
            const s = createServer((req, res) => handle(req, res));
            await new Promise((resolveListen, rejectListen) => {
                const onError = (err) => {
                    s.off('listening', onListening);
                    rejectListen(err);
                };
                const onListening = () => {
                    s.off('error', onError);
                    resolveListen();
                };
                s.once('error', onError);
                s.once('listening', onListening);
                s.listen(0, '127.0.0.1');
            });
            if (disposed) {
                await closeServer(s);
                throw new Error('web origin closed');
            }
            httpServer = s;
            const addr = s.address();
            if (!addr || typeof addr === 'string') {
                httpServer = null;
                await closeServer(s);
                throw new Error('web origin has no address');
            }
            port = addr.port;
            descriptor = { version: 1, baseUrl: `http://127.0.0.1:${port}/w/${capability}` };
            return descriptor;
        })();
        try {
            return await started;
        }
        catch (err) {
            started = null;
            throw err;
        }
    }
    async function dispose() {
        disposed = true;
        const pendingStart = started;
        started = null;
        descriptor = null;
        if (pendingStart) {
            try {
                await pendingStart;
            }
            catch {
                // 启动失败或启动中被关闭都无需再抛出。
            }
        }
        const s = httpServer;
        httpServer = null;
        port = 0;
        if (s)
            await closeServer(s);
    }
    return { ensureStarted, dispose };
}
