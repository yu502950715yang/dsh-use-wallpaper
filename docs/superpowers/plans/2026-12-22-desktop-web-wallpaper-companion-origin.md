# 桌面版 web 壁纸回环伴生源 Implementation Plan

> **状态：历史实施计划，功能已实现并随 v1.3.0 发布。** 下面的 `- [ ]` 是编写计划时的原文，不是待办清单；当前实现约束见 [AGENT.md](../../../AGENT.md)，版本变化见[更新日志](../../../CHANGELOG.md)。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 DSH Desktop `0.3.0-rc.4` 上恢复 web 壁纸显示：桌面分支改由插件自有的、仅回环的只读伴生源承载 iframe，同时保留现有跨源沙箱、WebGL 同源能力与 `dsh web` 旧路径。

**Architecture:** 插件 Host 惰性启动 `127.0.0.1:0` 的 Node `http.Server`，通过受 DSH 认证保护的 exact 接口 `/wallpapers/companion-origin` 向已认证的客户端下发 `baseUrl`（含进程级 capability）。客户端在桌面 transport 分支领取地址，iframe 从 `http://127.0.0.1:<port>/w/<capability>/<id>/<entry>` 加载，不再经过 DSH HTTP 认证；服务器复用抽出的 web 素材解析/HTML 注入逻辑，静态文件流式读取并支持单段 Range。

**Tech Stack:** TypeScript strict、ESM、Node 内置 `node:http` / `node:crypto` / `node:fs` / `node:path`、Cordis 插件、Vitest + jsdom。

**Spec:** `docs/superpowers/specs/2026-12-22-desktop-web-wallpaper-companion-origin-design.md`

## Global Constraints

- 平台验收基线：Windows 10/11，DSH Desktop `0.3.0-rc.4`；不改 DSH 安装包、用户 profile 或任何壁纸文件。
- 不引入新依赖；新 host 代码只用 Node 内置模块，不 import `src/client/**`，shared 不 import `node:*`。
- 仅桌面 `plan.kind === 'transport'` 用伴生源；`dsh web` 的 alternate-loopback / opaque-origin 路径保持原样。
- 伴生源只监听 `127.0.0.1` 的 OS 分配端口；capability 为 32 字节 CSPRNG 的 base64url（43 字符）；不落盘、不写日志。
- 控制路由 exact 路径为 `/wallpapers/companion-origin`，维持 DSH 默认 `required` 认证，不新增 `auth: 'anonymous'`。
- 伴生源 URL 固定为 `http://127.0.0.1:<port>/w/<capability>/<id>/<entry>`；只读 `type`（trim + 小写后）为 `web` 的条目；只接受 GET/HEAD。
- 桌面 iframe 的 `sandbox` 必须保持 `allow-scripts allow-same-origin`；`appendChild → getBoundingClientRect → 赋 src` 顺序不变；resize 重建复用同一最终 `WebFrameSpec`。
- 伴生源静态响应必须 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`，不发送 CORS 许可头。
- `MAX_WEB_ASSET_BYTES` 保持 128 MiB；静态文件必须用 `fs.createReadStream`，不得整块读入内存；HTML 仍执行 `injectWebShims`。
- 保持 `lib/`、`dist/` 入库产物的规则：改 `src/` 后先 `pnpm run build` 与 `pnpm run build:client`，最终提交前确认产物已更新且 `git status --short` 干净。
- 每次提交标题格式 `type(scope): 中文标题`；正文最多 3 行、只写改了什么/关键原因/怎么验证。注释从简，优先中文。
- 执行前先读 `AGENT.md` 的 §5 硬约束和本计划指定的 spec；按任务顺序 TDD，每个任务过测试后再提交。

---

### Task 1: 抽出共享的 web 素材解析与响应 helper

**Files:**
- Create: `src/host/web-assets.ts`
- Create: `tests/web-assets.test.ts`
- Modify: `src/host/routes.ts`（把 `MIME`、`isSafeToken`、web 素材解析/注入逻辑搬到新模块并 import 回来）
- Test: `tests/web-assets.test.ts`, `tests/routes.test.ts`, `tests/web-route-shim.test.ts`, `tests/security-sandbox.test.ts`

**Interfaces:**
- Produces（供后续 Task 2/3 使用）:
  - `MIME: Record<string, string>`、`isSafeToken(s: string): boolean`
  - `type WebAsset = { ok: true; filePath: string; rel: string; size: number }`
  - `type WebAssetResolution = WebAsset | { ok: false; status: 400 | 404 | 413; error: string }`
  - `resolveWebAsset(rootDir: string, id: string, rest: string[], maxBytes?: number): WebAssetResolution`
  - `isWebHtmlPath(name: string): boolean`
  - `webAssetContentType(name: string): string`
  - `renderWebAssetBody(asset: WebAsset): Buffer`
- Consumes: 现有 `MAX_WEB_ASSET_BYTES`（`src/host/file-limits.ts`）与 `injectWebShims`（`src/shared/web-audio-shim.ts`）。

- [ ] **Step 1: 写新的失败测试**

新建 `tests/web-assets.test.ts`：

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveWebAsset } from '../src/host/web-assets.js';

let root = '';
let outside = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  if (outside) rmSync(outside, { recursive: true, force: true });
  root = ''; outside = '';
});

function makeFixture() {
  root = mkdtempSync(join(tmpdir(), 'wp-web-assets-'));
  mkdirSync(join(root, 'w1'), { recursive: true });
  writeFileSync(join(root, 'w1', 'index.html'), '<html></html>');
  writeFileSync(join(root, 'w1', 'clip.webm'), '01234567');
  return root;
}

describe('resolveWebAsset', () => {
  it('解析默认入口与嵌套素材，并保留真实大小', () => {
    makeFixture();
    const index = resolveWebAsset(root, 'w1', [], 1024);
    expect(index).toMatchObject({ ok: true, rel: 'index.html', size: 13 });
    const clip = resolveWebAsset(root, 'w1', ['clip.webm'], 1024);
    expect(clip).toMatchObject({ ok: true, rel: 'clip.webm', size: 8 });
  });

  it('越界路径、非法 id、缺失文件与超限返回对应错误', () => {
    makeFixture();
    expect(resolveWebAsset(root, 'w1', ['..', 'secret.txt'], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset(root, 'w1', ['a..b'], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset(root, '..', [], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset(root, 'w1', ['missing.html'], 1024)).toMatchObject({ ok: false, status: 404 });
    expect(resolveWebAsset(root, 'w1', ['clip.webm'], 7)).toMatchObject({ ok: false, status: 413 });
    expect(resolveWebAsset('', 'w1', [], 1024)).toMatchObject({ ok: false, status: 404 });
  });

  it('拒绝软链接逃出壁纸目录', () => {
    makeFixture();
    outside = mkdtempSync(join(tmpdir(), 'wp-web-outside-'));
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    try {
      symlinkSync(outside, join(root, 'w1', 'link'), 'junction');
    } catch {
      return; // 无权限创建链接的环境不以此条判红
    }
    expect(resolveWebAsset(root, 'w1', ['link', 'secret.txt'], 1024)).toMatchObject({ ok: false, status: 404 });
  });
});
```

- [ ] **Step 2: 运行测试确认先红**

Run: `pnpm exec vitest run tests/web-assets.test.ts`
Expected: FAIL，`Failed to resolve import "../src/host/web-assets.js"`。

- [ ] **Step 3: 新增 `src/host/web-assets.ts`**

把 `routes.ts` 中现有 `MIME`（`.jpg` 到 `.tex` 的整张表，含 `'.html': 'text/html; charset=utf-8'` 等）**原样**移入本文件并 `export`；把现有 `isSafeToken` 原样移入并 `export`。再加入：

```ts
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { injectWebShims } from '../shared/web-audio-shim.js';
import { MAX_WEB_ASSET_BYTES } from './file-limits.js';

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
```

注意：`web-assets.ts` 不要 import `routes.ts`（会成环）；`resolveWebAsset` 必须做目录前缀、`realpathSync(root/base/file)` 与软链接越界检查。旧 `/wallpapers/web` 仍是公开可读行为，所以是否要求 `project.json.type === 'web'` 留给 Task 2 的伴生源单独判断，不在共用 resolver 里强制。

- [ ] **Step 4: 让 `routes.ts` 改用抽出的 helper**

- 删除 `routes.ts` 顶部的私有 `MIME`、`isSafeToken`、不再使用的 `injectWebShims` import；从 `./web-assets.js` import `MIME`、`isSafeToken`、`resolveWebAsset`、`renderWebAssetBody`、`webAssetContentType`。
- `/wallpapers/web` handler 保留 Host 绑定、`segs.length < 3` 的 400；把原来手写的 id/path/目录检查/大小检查/读文件/HTML 注入替换成：

```ts
const lookup = resolveWebAsset(dir(), segs[2] ?? '', segs.slice(3), opts.maxWebAssetBytes);
if (!lookup.ok) return json(res, lookup.status, { error: lookup.error });
try {
  const body = renderWebAssetBody(lookup);
  res.writeHead(200, {
    'Content-Type': webAssetContentType(lookup.rel),
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
} catch {
  json(res, 500, { error: 'internal error' });
}
```

不要改 `/wallpapers/web` 的响应内容、状态码或缓存头；本轮不新增 Range。  确认其他路由仍从 `web-assets.ts` import 到相同 `MIME` 值。

- [ ] **Step 5: 回归现有路由测试**

Run: `pnpm exec vitest run tests/web-assets.test.ts tests/routes.test.ts tests/web-route-shim.test.ts tests/security-sandbox.test.ts`
Expected: 全部 PASS（尤其 `/wallpapers/web` 的默认页、shim 注入、路径穿越 400/404、Host 绑定 403 与安全 MIME 测试）。

- [ ] **Step 6: 提交**

```powershell
pnpm run build
pnpm run build:client
git add -A -- lib/ dist/ src/host/web-assets.ts src/host/routes.ts tests/web-assets.test.ts
git commit -m "refactor(host): 抽出共享 web 素材解析" -m "旧 web 路由与后续伴生源共用入口校验、MIME 与 HTML shim 注入；行为不变。"
```

### Task 2: 新建回环伴生 HTTP 源

**Files:**
- Create: `src/host/web-origin.ts`
- Create: `tests/web-origin.test.ts`
- Test: `tests/web-origin.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `resolveWebAsset`、`renderWebAssetBody`、`isWebHtmlPath`、`webAssetContentType`、`type WebAsset`；`readFileLimited` / `MAX_METADATA_BYTES` / `MAX_WEB_ASSET_BYTES`。
- Produces:
  - `interface WebOriginDescriptor { version: 1; baseUrl: string }`
  - `interface WebOriginServer { ensureStarted(): Promise<WebOriginDescriptor>; dispose(): Promise<void> }`
  - `createWebOriginServer(options: { getWallpaperDir: () => string; maxBytes?: number }): WebOriginServer`
  - `parseWebRange(value: string | string[] | undefined, size: number): ParsedWebRange`（测试可直接 import）

- [ ] **Step 1: 写失败测试**

新建 `tests/web-origin.test.ts`，至少覆盖以下断言（用 helper 发起真实 HTTP 请求，不用 mock `res`）：

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebOriginServer, type WebOriginServer } from '../src/host/web-origin.js';

let root = '';
let server: WebOriginServer;
let base = '';
let origin = '';
let cap = '';
let urlPath = '';
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'wp-web-origin-'));
  mkdirSync(join(root, 'w1', 'assets'), { recursive: true });
  writeFileSync(join(root, 'w1', 'project.json'), JSON.stringify({ title: 't', type: 'web', file: 'index.html' }));
  writeFileSync(join(root, 'w1', 'index.html'), '<!doctype html><html><head><title>t</title></head><body>ok</body></html>');
  writeFileSync(join(root, 'w1', 'assets', 'clip.webm'), '0123456789');
  writeFileSync(join(root, 'w1', 'x.txt'), 'x');
  writeFileSync(join(root, 'secret.txt'), 'secret');
  mkdirSync(join(root, 'scene'), { recursive: true });
  writeFileSync(join(root, 'scene', 'project.json'), JSON.stringify({ type: 'scene' }));
  writeFileSync(join(root, 'scene', 'index.html'), 'not-web');
  server = createWebOriginServer({ getWallpaperDir: () => root });
  const d = await server.ensureStarted();
  base = d.baseUrl;
  const u = new URL(base);
  origin = u.origin;
  urlPath = u.pathname;
  cap = urlPath.split('/')[2]!;
});
afterEach(async () => {
  await server.dispose();
  rmSync(root, { recursive: true, force: true });
});

function raw(pathname: string, method = 'GET', headers: Record<string, string> = {}, baseUrl = base) {
  return new Promise<{ status: number; headers: Record<string, any>; body: Buffer }>((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: Number(new URL(baseUrl).port), path: pathname, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('web-origin server', () => {
  it('版本 1、仅回环地址、重复启动得到同一 base', async () => {
    expect(await server.ensureStarted()).toEqual(await server.ensureStarted());
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/w\/[A-Za-z0-9_-]{43}$/);
  });

  it('经 capability 读取 HTML 与静态资源；HTML 注入两项 shim 并带安全头', async () => {
    const html = await raw(`${urlPath}/w1/index.html`);
    expect(html.status).toBe(200);
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.body.toString('utf8')).toContain('__wpPointer');
    expect(html.body.toString('utf8')).toContain('__wpSound');
    expect(html.headers['cache-control']).toBe('no-store');
    expect(html.headers['x-content-type-options']).toBe('nosniff');
    expect(html.headers['referrer-policy']).toBe('no-referrer');
    const js = await raw(`${urlPath}/w1/assets/clip.webm`);
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toBe('video/webm');
    expect(js.headers['content-length']).toBe('10');
    expect(js.headers['accept-ranges']).toBe('bytes');
    expect(js.body.toString()).toBe('0123456789');
  });

  it('只接受 GET/HEAD；错误 token / missing token / 非 web 条目 / 越界统一拒', async () => {
    expect((await raw(`${urlPath}/w1/index.html`, 'POST')).status).toBe(405);
    expect((await raw(`${urlPath}/w1/index.html`, 'HEAD')).body.length).toBe(0);
    expect((await raw(`/w/${'A'.repeat(43)}/w1/index.html`)).status).toBe(404);
    expect((await raw('/w/')).status).toBe(404);
    expect((await raw(`${urlPath}/scene/index.html`)).status).toBe(404);
    expect((await raw(`${urlPath}/no-such/index.html`)).status).toBe(404);
    expect((await raw(`${urlPath}/w1/%2e%2e%2fsecret.txt`)).status).toBe(404);
    expect((await raw('/wallpapers/list')).status).toBe(404);
    expect((await raw(`${urlPath}/w1/index.html`, 'GET', { host: 'evil.test' })).status).toBe(403);
  });

  it('单段 Range 返回 206/精确字节，越界 416，多段按整文件 200，HTML 不支持 Range', async () => {
    const part = await raw(`${urlPath}/w1/assets/clip.webm`, 'GET', { range: 'bytes=2-5' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-5/10');
    expect(part.body.toString()).toBe('2345');
    expect((await raw(`${urlPath}/w1/assets/clip.webm`, 'GET', { range: 'bytes=20-' })).status).toBe(416);
    const multi = await raw(`${urlPath}/w1/assets/clip.webm`, 'GET', { range: 'bytes=0-1,3-4' });
    expect(multi.status).toBe(200);
    expect(multi.body.length).toBe(10);
    const html = await raw(`${urlPath}/w1/index.html`, 'GET', { range: 'bytes=0-3' });
    expect(html.status).toBe(200);
    expect(html.body.toString('utf8')).toContain('<!doctype html>');
  });

  it('超过 maxBytes 返回 413；dispose 后不再可访问且可重复 dispose', async () => {
    const tiny = createWebOriginServer({ getWallpaperDir: () => root, maxBytes: 5 });
    const d = await tiny.ensureStarted();
    try {
      const path = `${new URL(d.baseUrl).pathname}/w1/index.html`;
      expect((await raw(path, 'GET', {}, d.baseUrl)).status).toBe(413);
    } finally { await tiny.dispose(); await tiny.dispose(); }
    await server.dispose();
    await expect(server.ensureStarted()).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 运行确认红**

Run: `pnpm exec vitest run tests/web-origin.test.ts`
Expected: FAIL，`Failed to resolve import "../src/host/web-origin.js"`。

- [ ] **Step 3: 实现 `src/host/web-origin.ts`**

核心结构如下（可直接作为起点；实现必须覆盖列出的全部判断）：

```ts
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join, resolve, sep } from 'node:path';
import { MAX_METADATA_BYTES, MAX_WEB_ASSET_BYTES, readFileLimited } from './file-limits.js';
import { isSafeToken, isWebHtmlPath, renderWebAssetBody, resolveWebAsset, webAssetContentType, type WebAsset } from './web-assets.js';

export interface WebOriginDescriptor { version: 1; baseUrl: string }
export interface WebOriginServer {
  ensureStarted(): Promise<WebOriginDescriptor>;
  dispose(): Promise<void>;
}
export interface WebOriginOptions { getWallpaperDir: () => string; maxBytes?: number }

export function parseWebRange(value: string | string[] | undefined, size: number):
  { kind: 'none' } | { kind: 'range'; start: number; end: number } | { kind: 'unsatisfiable' } | { kind: 'ignore' } {
  if (value === undefined) return { kind: 'none' };
  if (Array.isArray(value)) return { kind: 'ignore' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(value).trim());
  if (!m || (m[1] === '' && m[2] === '')) return { kind: 'ignore' };
  if (size <= 0) return { kind: 'unsatisfiable' };
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'ignore' };
    return { kind: 'range', start: Math.max(size - suffix, 0), end: size - 1 };
  }
  const start = Number(m[1]);
  if (!Number.isSafeInteger(start)) return { kind: 'ignore' };
  if (start >= size) return { kind: 'unsatisfiable' };
  if (m[2] === '') return { kind: 'range', start, end: size - 1 };
  const end = Number(m[2]);
  if (!Number.isSafeInteger(end) || end < start) return { kind: 'ignore' };
  return { kind: 'range', start, end: Math.min(end, size - 1) };
}

export function createWebOriginServer(options: WebOriginOptions): WebOriginServer {
  const capability = randomBytes(32).toString('base64url');
  const cap = Buffer.from(capability, 'utf8');
  let httpServer: Server | null = null;
  let started: Promise<WebOriginDescriptor> | null = null;
  let descriptor: WebOriginDescriptor | null = null;
  let disposed = false;
  let port = 0;

  function isWebWallpaperDir(id: string): boolean {
    const rootDir = options.getWallpaperDir().trim();
    if (!rootDir || !isSafeToken(id)) return false;
    try {
      const root = realpathSync(resolve(rootDir));
      const base = realpathSync(resolve(root, id));
      if (base === root || !base.startsWith(root + sep)) return false;
      const raw = readFileLimited(join(base, 'project.json'), MAX_METADATA_BYTES);
      if (!raw) return false;
      const project = JSON.parse(raw.toString('utf8')) as { type?: unknown };
      return typeof project.type === 'string' && project.type.trim().toLowerCase() === 'web';
    } catch { return false; }
  }

  function fail(res: ServerResponse, status: number, extra: Record<string, string> = {}): void {
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra,
    });
    res.end(String(status));
  }

  function sendAsset(req: IncomingMessage, res: ServerResponse, asset: WebAsset): void {
    const head = String(req.method ?? 'GET').toUpperCase() === 'HEAD';
    const common = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    if (isWebHtmlPath(asset.rel)) {
      const body = renderWebAssetBody(asset);
      res.writeHead(200, { ...common, 'Content-Type': webAssetContentType(asset.rel), 'Content-Length': body.length });
      res.end(head ? undefined : body);
      return;
    }
    const range = parseWebRange(req.headers.range, asset.size);
    if (range.kind === 'unsatisfiable') {
      res.writeHead(416, { ...common, 'Content-Range': `bytes */${asset.size}`, 'Content-Length': 0 });
      res.end(); return;
    }
    const start = range.kind === 'range' ? range.start : 0;
    const end = range.kind === 'range' ? range.end : asset.size - 1;
    const headers: Record<string, string | number> = {
      ...common, 'Content-Type': webAssetContentType(asset.rel), 'Accept-Ranges': 'bytes',
      'Content-Length': asset.size === 0 ? 0 : end - start + 1,
    };
    if (range.kind === 'range') headers['Content-Range'] = `bytes ${start}-${end}/${asset.size}`;
    res.writeHead(range.kind === 'range' ? 206 : 200, headers);
    if (head || asset.size === 0) { res.end(); return; }
    const stream = createReadStream(asset.filePath, { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  function handle(req: IncomingMessage, res: ServerResponse): void {
    const method = String(req.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return fail(res, 405, { Allow: 'GET, HEAD' });
    if (String(req.headers.host ?? '').toLowerCase() !== `127.0.0.1:${port}`) return fail(res, 403);
    let segs: string[];
    try {
      segs = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
    } catch { return fail(res, 404); }
    if (segs.length < 3 || segs[0] !== 'w') return fail(res, 404);
    const provided = Buffer.from(segs[1] ?? '', 'utf8');
    if (provided.length !== cap.length || !timingSafeEqual(provided, cap)) return fail(res, 404);
    const id = segs[2] ?? '';
    if (!isWebWallpaperDir(id)) return fail(res, 404);
    const asset = resolveWebAsset(options.getWallpaperDir(), id, segs.slice(3), options.maxBytes ?? MAX_WEB_ASSET_BYTES);
    if (!asset.ok) return fail(res, asset.status === 413 ? 413 : 404);
    try { sendAsset(req, res, asset); } catch { fail(res, 500); }
  }

  async function ensureStarted(): Promise<WebOriginDescriptor> {
    if (descriptor) return descriptor;
    if (started) return started;
    started = (async () => {
      if (disposed) throw new Error('web origin closed');
      const s = createServer((req, res) => handle(req, res));
      await new Promise<void>((resolveListen, rejectListen) => {
        const onError = (err: Error) => { s.off('listening', onListening); rejectListen(err); };
        const onListening = () => { s.off('error', onError); resolveListen(); };
        s.once('error', onError); s.once('listening', onListening); s.listen(0, '127.0.0.1');
      });
      if (disposed) { s.close(); throw new Error('web origin closed'); }
      httpServer = s;
      const addr = s.address();
      if (!addr || typeof addr === 'string') { s.close(); throw new Error('web origin has no address'); }
      port = addr.port;
      descriptor = { version: 1, baseUrl: `http://127.0.0.1:${port}/w/${capability}` };
      return descriptor;
    })();
    try { return await started; } catch (err) { started = null; throw err; }
  }

  async function dispose(): Promise<void> {
    disposed = true; started = null; descriptor = null;
    const s = httpServer; httpServer = null; port = 0;
    if (!s) return;
    await new Promise<void>((resolveClose) => { s.close(() => resolveClose()); s.closeAllConnections?.(); });
  }

  return { ensureStarted, dispose };
}
```

实现检查：不要将 `resolveWebAsset` 之外的读取结果缓存；不要在日志/错误串里打印 capability 或 baseUrl；`handle` 的 host 必须比较当前实际 `port`；不要忘记 `dispose` 中 `closeAllConnections`。

- [ ] **Step 4: 修正测试 helper 后用真实 HTTP 跑绿**

测试 helper 已通过可选的 `baseUrl` 支持独立端口的 `tiny` 服务器。运行：

Run: `pnpm exec vitest run tests/web-origin.test.ts`
Expected: 全部 PASS，且测试进程退出（没有未关闭服务器句柄）。

- [ ] **Step 5: 提交**

```powershell
pnpm run build
pnpm run build:client
git add -A -- lib/ dist/ src/host/web-origin.ts tests/web-origin.test.ts
git commit -m "feat(host): 新增回环 web 壁纸伴生源" -m "惰性绑定 127.0.0.1:0 与随机 capability，提供只读素材流、单段 Range 和 shim 注入。"
```

### Task 3: 接入 DSH 控制路由与插件生命周期

**Files:**
- Modify: `src/shared/routes.ts`（新增 exact 常量与纯 URL 映射）
- Modify: `src/host/routes.ts`（注册 exact control route、创建/释放伴生源）
- Modify: `tests/routes.test.ts`（更新注册路径期望，增加路由成功/失败用例）
- Test: `tests/routes.test.ts`, `tests/route-contract.test.ts`, new `tests/web-companion-url.test.ts`

**Interfaces:**
- Consumes: Task 2 `createWebOriginServer` / `WebOriginServer`；现有 `registerWallpaperRoutes` 的 `opts.state?.wallpaperDir` 活引用。
- Produces:
  - `WALLPAPER_ROUTES.companionOrigin === '/wallpapers/companion-origin'`
  - `companionWebAssetUrl(baseUrl: string, relativeWebUrl: string): string | null`
  - `WallpaperRoutesOptions.webOrigin?: WebOriginServer`（测试注入）
  - `GET /wallpapers/companion-origin` → `200 {version:1, baseUrl}` / `503 {error:'companion origin unavailable'}`

- [ ] **Step 1: 写共享 URL 的失败测试**

新建 `tests/web-companion-url.test.ts`：

```ts
import { describe, expect, it } from 'vitest';
import { companionWebAssetUrl, WALLPAPER_ROUTES } from '../src/shared/routes.js';

const base = `http://127.0.0.1:41234/w/${'a'.repeat(43)}`;

describe('companion web url', () => {
  it('只映射 /wallpapers/web/ 相对地址到伴生源的 id/entry 路径', () => {
    expect(WALLPAPER_ROUTES.companionOrigin).toBe('/wallpapers/companion-origin');
    expect(companionWebAssetUrl(base, '/wallpapers/web/3857278001/index.html'))
      .toBe(`${base}/3857278001/index.html`);
    expect(companionWebAssetUrl(`${base}/`, '/wallpapers/web/3857278001/assets/falls.webm'))
      .toBe(`${base}/3857278001/assets/falls.webm`);
    expect(companionWebAssetUrl(base, '/other/path.js')).toBeNull();
    expect(companionWebAssetUrl(base, '/wallpapers/web/')).toBeNull();
    expect(companionWebAssetUrl(base, 'https://evil.test/wallpapers/web/9/index.html')).toBeNull();
  });
});
```

- [ ] **Step 2: 运行确认红**

Run: `pnpm exec vitest run tests/web-companion-url.test.ts`
Expected: FAIL（`companionOrigin` / `companionWebAssetUrl` 不存在）。

- [ ] **Step 3: 实现共享常量和纯函数**

`src/shared/routes.ts` 的 `WALLPAPER_ROUTES` 增加（放在 `web` 旁）：

```ts
  /** exact：桌面壳向插件领取 web 壁纸伴生源地址（经 DSH 认证转发）。 */
  companionOrigin: `${WALLPAPER_PREFIX}/companion-origin`,
```

文件底部的构造器区增加：

```ts
/** 把当前相对 web 壁纸 URL 映射到伴生源的 `<id>/<entry>` 路径；不认识的 URL 返回 null。 */
export function companionWebAssetUrl(baseUrl: string, relativeWebUrl: string): string | null {
  const prefix = `${WALLPAPER_ROUTES.web}/`;
  if (!relativeWebUrl.startsWith(prefix)) return null;
  const tail = relativeWebUrl.slice(prefix.length);
  if (!tail) return null;
  return `${baseUrl.replace(/\/+$/, '')}/${tail}`;
}
```

不要在该函数解码/拼接 query；不接受 `//` 开头或绝对 URL。

- [ ] **Step 4: 在 host 路由里注册控制接口**

`src/host/routes.ts` 顶部 import `createWebOriginServer` 与 `type WebOriginServer`；`WallpaperRoutesOptions` 增加：

```ts
  /** 测试注入；缺省创建并拥有一个惰性回环伴生源。 */
  webOrigin?: WebOriginServer;
```

在 `registerWallpaperRoutes` 的 `ctx.inject(['webServer'], (httpCtx) => { ... })` 内，`const server = {...}` 之后（或者在现有媒体清理注册之后）加：

```ts
    const webOrigin = opts.webOrigin ?? createWebOriginServer({
      getWallpaperDir: () => opts.state?.wallpaperDir ?? opts.wallpaperDir ?? '',
      maxBytes: opts.maxWebAssetBytes,
    });
    const disposeWebOrigin = () => { void webOrigin.dispose(); };
    if (typeof httpCtx?.effect === 'function') httpCtx.effect(() => disposeWebOrigin, 'wallpaper-engine: web origin');
    else if (typeof httpCtx?.on === 'function') httpCtx.on('dispose', disposeWebOrigin);
```

在 `/wallpapers/web` 路由注册之后、`particleTexture` 之前加入 exact 路由：

```ts
    server.register({
      kind: 'exact', path: WALLPAPER_ROUTES.companionOrigin,
      handler: async (_req: any, res: any) => {
        try {
          const info = await webOrigin.ensureStarted();
          json(res, 200, info, { 'Cache-Control': 'no-store' });
        } catch {
          ctx.logger?.warn?.('[wallpaper-engine] web companion origin unavailable');
          json(res, 503, { error: 'companion origin unavailable' }, { 'Cache-Control': 'no-store' });
        }
      },
    });
```

注意：`ctx.logger` 在外层 `registerWallpaperRoutes` 的 `ctx` 上，不在 `httpCtx`；若类型报缺失用可选访问即可。日志不得带 baseUrl/token。

- [ ] **Step 5: 更新路由契约/单元测试**

在 `tests/routes.test.ts` 顶部的注册路径期望数组中，`{ kind: 'prefix', path: '/wallpapers/web' }` 后插入：

```ts
      { kind: 'exact', path: '/wallpapers/companion-origin' },
```

在同一文件新增（在 web 路由测试附近）：

```ts
  it('companion-origin：经已认证路由返回版本与伴生源 baseUrl；启动失败回 503', async () => {
    mkdirSync(join(dir, 'w1'), { recursive: true });
    writeFileSync(join(dir, 'w1', 'project.json'), JSON.stringify({ type: 'web' }));
    const okOrigin = {
      ensureStarted: async () => ({ version: 1 as const, baseUrl: `http://127.0.0.1:41234/w/${'a'.repeat(43)}` }),
      dispose: async () => {},
    };
    registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir, webOrigin: okOrigin });
    const h = routes.get('exact /wallpapers/companion-origin')!;
    const r1 = makeRes();
    await h({}, r1);
    expect(r1.statusCode).toBe(200);
    expect(r1.headers['Cache-Control']).toBe('no-store');
    expect(JSON.parse(r1.body.toString('utf8'))).toMatchObject({
      version: 1,
      baseUrl: `http://127.0.0.1:41234/w/${'a'.repeat(43)}`,
    });

    const badOrigin = {
      ensureStarted: async () => { throw new Error('listen EADDRINUSE'); },
      dispose: async () => {},
    };
    registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir, webOrigin: badOrigin });
    const h2 = routes.get('exact /wallpapers/companion-origin')!;
    const r2 = makeRes();
    await h2({}, r2);
    expect(r2.statusCode).toBe(503);
    expect(JSON.parse(r2.body.toString('utf8')).error).toBe('companion origin unavailable');
  });
```

`makeRes` 没有 `writeHead` 的 `res.setHeader` 等情况不涉及；`json()` 只调用 `writeHead/end`。确认 `tests/route-contract.test.ts` 的两组路径集合断言自动通过（新增常量已同步注册）。如现有其它测试硬编码路由数量/顺序，一并更新为上述插入位置。

- [ ] **Step 6: 运行路由与契约测试**

Run: `pnpm exec vitest run tests/web-companion-url.test.ts tests/routes.test.ts tests/route-contract.test.ts tests/security-sandbox.test.ts`
Expected: 全部 PASS。

- [ ] **Step 7: 提交**

```powershell
pnpm run build
pnpm run build:client
git add -A -- lib/ dist/ src/shared/routes.ts src/host/routes.ts tests/web-companion-url.test.ts tests/routes.test.ts
git commit -m "feat(host): 暴露 web 壁纸伴生源控制路由" -m "exact /wallpapers/companion-origin 经 DSH 认证返回 baseUrl；插件卸载时关闭服务器。"
```

### Task 4: 客户端桌面分支改用伴生源

**Files:**
- Modify: `src/client/background-layer.ts`（解析/校验/拉取 baseUrl、`webSpec` 状态、resize 复用完整 spec）
- Modify: `tests/background-layer.test.ts`（纯函数测试）
- Modify: `tests/dom/background-layer.dom.test.ts`（更新 4 处 `__DSH_TRANSPORT__` 旧断言并新增失败/竞态测试）
- Test: 上述两个测试文件

**Interfaces:**
- Consumes: `WALLPAPER_ROUTES.companionOrigin`、`companionWebAssetUrl`（Task 3）；现有 `WebFrameSpec`、`webFrameSpec`、`planWebFrameOrigin`、`frameToken`、`attachWebFrame`、`reloadWebFrame`。
- Produces:
  - `parseCompanionOrigin(value: unknown): string | null`（`version:1`、`http://127.0.0.1:<nonempty-port>/w/<43 字符 base64url>`，不接受凭据/query/hash）
  - `companionWebFrameSpec(baseUrl: string, wallpaperPath: string): WebFrameSpec | null`
  - `WEB_ORIGIN_FETCH_TIMEOUT_MS = 1500`
- `showWeb(url: string): void` 的外部签名不变；所有控制请求竞态用现有 `frameToken` 防护，resize 时不得再次 fetch 控制路由。

- [ ] **Step 1: 写纯函数的失败测试**

在 `tests/background-layer.test.ts` import 中加入 `parseCompanionOrigin, companionWebFrameSpec`，然后新增：

```ts
describe('companion origin parsing', () => {
  const base = `http://127.0.0.1:41234/w/${'a'.repeat(43)}`;
  it('接受 v1 的回环伴生源地址并原样返回', () => {
    expect(parseCompanionOrigin({ version: 1, baseUrl: base })).toBe(base);
  });
  it('拒绝错误版本、非 http/127.0.0.1、缺端口、凭据、query/hash 或短 capability', () => {
    for (const bad of [
      null, {}, { version: 2, baseUrl: base },
      { version: 1, baseUrl: base.replace('http:', 'https:') },
      { version: 1, baseUrl: base.replace('127.0.0.1', 'localhost') },
      { version: 1, baseUrl: 'http://127.0.0.1/w/' + 'a'.repeat(43) },
      { version: 1, baseUrl: base.replace('127.0.0.1', 'u:p@127.0.0.1') },
      { version: 1, baseUrl: base + '?x=1' },
      { version: 1, baseUrl: `http://127.0.0.1:41234/w/${'a'.repeat(42)}` },
    ]) expect(parseCompanionOrigin(bad)).toBeNull();
  });
  it('把同源相对 web URL 映射为绝对伴生源规格，保留 allow-same-origin', () => {
    expect(companionWebFrameSpec(base, '/wallpapers/web/9/index.html')).toEqual({
      url: `${base}/9/index.html`, sandbox: 'allow-scripts allow-same-origin',
    });
    expect(companionWebFrameSpec(base, 'https://evil.test/index.html')).toBeNull();
  });
});
```

- [ ] **Step 2: 运行确认红**

Run: `pnpm exec vitest run tests/background-layer.test.ts`
Expected: FAIL（`parseCompanionOrigin` / `companionWebFrameSpec` 未导出）。

- [ ] **Step 3: 在 `src/client/background-layer.ts` 实现解析与拉取**

顶部 import 改为同时拿 `WALLPAPER_ROUTES, companionWebAssetUrl`。在 `webFrameSpec` 附近导出：

```ts
export const WEB_ORIGIN_FETCH_TIMEOUT_MS = 1500;

export function parseCompanionOrigin(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as { version?: unknown; baseUrl?: unknown };
  if (v.version !== 1 || typeof v.baseUrl !== 'string') return null;
  let url: URL;
  try { url = new URL(v.baseUrl); } catch { return null; }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port
      || url.username || url.password || url.search || url.hash) return null;
  if (!/^\/w\/[A-Za-z0-9_-]{43}$/.test(url.pathname)) return null;
  return `${url.origin}${url.pathname}`;
}

export function companionWebFrameSpec(baseUrl: string, wallpaperPath: string): WebFrameSpec | null {
  const url = companionWebAssetUrl(baseUrl, wallpaperPath);
  return url === null ? null : { url, sandbox: 'allow-scripts allow-same-origin' };
}
```

在 `createBackgroundLayer` 内、`probeAlternateOrigin` 附近加一个不缓存结果的异步拉取函数（每次 `showWeb` 重新领；成功不缓存异常返回，失败由调用方一次性 warn）：

```ts
async function fetchCompanionOrigin(): Promise<string | null> {
  if (typeof fetch !== 'function') return null;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), WEB_ORIGIN_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(WALLPAPER_ROUTES.companionOrigin, { cache: 'no-store', signal: ac.signal });
    if (!res.ok) return null;
    return parseCompanionOrigin(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
```

注意：浏览器端的相对 fetch 仍走 DSH 自己的协议/认证；不要拼 `streamBaseUrl`。任何控制请求失败只返回 null，不抛到界面。

- [ ] **Step 4: 用最终 `WebFrameSpec` 驱动首次挂载与 resize**

把模块内 `let webUrl: string | null = null;` 改为 `let webSpec: WebFrameSpec | null = null;`，并增加 `let companionOriginWarned = false;`（同属 `createBackgroundLayer` 的 web 状态）。同步替换所有使用点：

- `stopWebResizeReload()`：`webSpec = null;`。
- `syncWebSound()`：`if (webSpec && liveWebFrame) postSoundToFrame(liveWebFrame);`。
- `onWindowResize()`：`if (!webSpec) return;`。
- `reloadWebFrame()`：开头 `const spec = webSpec; if (!spec || !liveWebFrame || !liveWebFrame.isConnected) return;`；本函数不再调用 `webFrameSpec(url, loc, altOrigin)`，改 `const frame = makeWebFrame(spec);`；settle 的条件改为 `webSpec === spec`（连同现有 `token === frameToken`）；结尾 `appendWebFrame(frame, spec.url);`。
- `showWeb(relativeUrl)` 的骨架：

```ts
showWeb(relativeUrl: string) {
  stopWebResizeReload();
  const token = ++frameToken;
  markActive();
  [viewW, viewH] = currentViewport();
  if (!resizeListening) { window.addEventListener('resize', onWindowResize); resizeListening = true; }
  const commit = (spec: WebFrameSpec) => {
    if (token !== frameToken) return;
    webSpec = spec;
    fill.replaceChildren();
    attachWebFrame(spec);
  };
  const loc = window.location;
  const plan = planWebFrameOrigin(loc, readTransportOrigin());
  if (plan.kind === 'transport') {
    void fetchCompanionOrigin().then((baseUrl) => {
      if (token !== frameToken) return;
      const spec = baseUrl === null ? null : companionWebFrameSpec(baseUrl, relativeUrl);
      if (spec !== null) { commit(spec); return; }
      if (!companionOriginWarned) {
        companionOriginWarned = true;
        console.warn('[wallpaper-engine] web 伴生源不可用，回退桌面旧承载路径');
      }
      commit(webFrameSpec(relativeUrl, loc, plan.origin));
    });
    return;
  }
  if (plan.kind === 'fallback') { commit(webFrameSpec(relativeUrl, loc, null)); return; }
  const alt = plan.alternate;
  altOriginProbe ??= probeAlternateOrigin(alt, relativeUrl).then((origin) => { altOrigin = origin; return origin; });
  void altOriginProbe.then((origin) => commit(webFrameSpec(relativeUrl, loc, origin)));
},
```

说明：`companionOriginWarned` 在同一个 `createBackgroundLayer` 生命周期内只让失败 warn 一次；成功时不要置位。控制请求期间保留旧帧（不要提前 `fill.replaceChildren()`）；`frameToken` 现有规则对等待中的切换/取消必须继续生效。不要把 `allow-same-origin` 去掉。保留 `plan.kind === 'fallback'` / alternate 的旧逻辑，确保非桌面测试不动。

- [ ] **Step 5: 更新 DOM 测试的桌面夹具**

在 `tests/dom/background-layer.dom.test.ts` 顶部加：

```ts
const COMPANION_BASE = `http://127.0.0.1:41234/w/${'c'.repeat(43)}`;
function companionResponse(): Response {
  return { ok: true, json: async () => ({ version: 1, baseUrl: COMPANION_BASE }) } as unknown as Response;
}
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}
```

把现有 4 处 `__DSH_TRANSPORT__` 测试改为（相应名称/注释也改成伴生源语义）：

1. 原 “showWeb：有 __DSH_TRANSPORT__ 时用宿主 HTTP origin 承载，且不探活” 改用 `fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse())`，`layer.showWeb('/wallpapers/web/3789244610/index.html')` 后 `await vi.waitFor(frame 存在)`；断言 `frame.src === `${COMPANION_BASE}/3789244610/index.html``、`sandbox === 'allow-scripts allow-same-origin'`、`scrolling === 'no'`；断言 `fetchSpy` 被调用一次且首参为 `'/wallpapers/companion-origin'`、options 含 `cache:'no-store'`；**去掉**原来 `not.toHaveBeenCalled()` 断言。另保留/新增一个 `mockRejectedValue` 控制请求失败测试：仍能被 `vi.waitFor` 挂出旧路径 `http://127.0.0.1:19387/wallpapers/web/...`，sandbox 仍 `allow-scripts allow-same-origin`，并 `console.warn` 只记一次。
2. 原 “先挂载并强制布局，之后再赋 src” 测试：在设置 `__DSH_TRANSPORT__` 后增加 `const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse());`。断言 `seen[0].connected === true`、`seen[0].src === null`、最终 src 为 `${COMPANION_BASE}/3789244610/index.html`、sandbox 不变；finally `fetchSpy.mockRestore()`。
3. 桌面 resize 测试：`fetchSpy` 改为 `mockResolvedValue(companionResponse())`；`old.src`、`pending[1].src` 断言为 `${COMPANION_BASE}/9/index.html`；resize 后仍断言 `fetchSpy` 不再增加（`toHaveBeenCalledTimes(1)`），sandbox 不变。
4. “web 壁纸声音下发” 测试：设置 `__DSH_TRANSPORT__` 后加 `const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(companionResponse());`；`layer.showWeb(...)` 后 `await flushMicrotasks()` 再断言 `post` 首次调用；finally `fetchSpy.mockRestore()`。其余 fake timers 断言保持。
5. 新增两条小测试：一条 `{ok:true,json:async()=>({version:2,baseUrl:COMPANION_BASE})}` 的非法响应回退旧路径；一条 withheld Promise 控制请求，在 `showWeb` 后立刻 `layer.showVideo('/v.mp4')`，释放 Promise 后断言没有 iframe、仍有 video（防迟到结果复活）。清理所有 global `__DSH_TRANSPORT__`、spy 和 timers。

非桌面测试（无 `__DSH_TRANSPORT__`）的 `probeAlternateOrigin` mock 继续保留；它们不应触发 `/wallpapers/companion-origin` 请求。把原 `flush`/`setupWeb` 里 `for (let i = 0; i < 8; i += 1)` 的轮数改成 `16`，覆盖控制请求的 `fetch → json → commit` 异步链；不改生产代码等待时间。

- [ ] **Step 6: 跑客户端两套测试**

Run: `pnpm exec vitest run tests/background-layer.test.ts tests/dom/background-layer.dom.test.ts`
Expected: 全部 PASS。再跑 `pnpm exec vitest run tests/wallpaper-controller.dom.test.ts` 确认 controller 对 `showWeb` 的调用契约未被破坏（应 PASS）。

- [ ] **Step 7: 提交**

```powershell
pnpm run build
pnpm run build:client
git add -A -- lib/ dist/ src/client/background-layer.ts tests/background-layer.test.ts tests/dom/background-layer.dom.test.ts
git commit -m "feat(client): 桌面 web 壁纸改走回环伴生源" -m "认证控制路由领取 capability，保留 allow-same-origin 沙箱；resize 复用最终 WebFrameSpec。"
```

### Task 5: 全量自动化、构建产物与真机验收

**Files:**
- 只读验证（不改生产代码）；如发现失败，按对应 Task 的测试先补红再修复
- Verify: `tests/` 全部、`lib/`、`dist/client.js`、真实 DSH Desktop

- [ ] **Step 1: 全量单元与类型门禁**

Run:
```powershell
pnpm test
pnpm run typecheck:tests
pnpm run verify:arch
```
Expected: 无新增失败（仓库已有 known-failures baseline 按 `scripts/check-known-failures.mjs` 口径；不要靠忽略新失败过关）。

- [ ] **Step 2: 重建并检查入库产物**

Run:
```powershell
pnpm run build
pnpm run build:client
git status --short
```
Expected: `lib/` 与 `dist/` 中对应产物与 `src/` 同步；提交时不要漏掉它们。不要把构建产生的临时日志或不相关文件加入提交。

- [ ] **Step 3: 真实 DSH Desktop 验收（不可由本地 harness 代替）**

在 DSH Desktop `0.3.0-rc.4` 重启/重载已链接的本插件，然后逐项记录（截图/控制台检查均可）：

1. 选择 `3857278001`「废墟、飞瀑与佩丽卡」：iframe `src` 形如 `http://127.0.0.1:<port>/w/<43字符>/3857278001/index.html`；HTML/CSS/JS/PNG/JPG/WebM 响应没有 401/403；视频 `film.readyState === 4`、`currentTime` 持续前进、`paused === false`；页面显示画面、时钟、瀑布。
2. 在同桌面切换至少一张依赖 WebGL 贴图的 web 壁纸与一张普通 DOM web 壁纸，均能显示；验证 `allow-same-origin` 没有被去掉。
3. `resize` 窗口后 iframe 从同一伴生源 URL 重建并显示；声音/指针 shim 行为不变；切到 scene/video 后无残留 iframe/连接；卸载/重载插件后旧 URL 不再可读、端口已释放。
4. 用无 capability 的普通 HTTP 请求访问伴生源（错误 token、缺 token、错误 Host）都被拒；`Get-NetTCPConnection` 看到监听只在 `127.0.0.1:<port>`；普通浏览器从壁纸 iframe 访问 `parent.document` 被拒。
5. `dsh web` 旧路径回归通过；控制路由未认证访问仍被 DSH 认证（401/403）拦住，**不能用** `auth:'anonymous'` 绕过。

若本轮不能直接读取用户桌面 UI，记录“未验证”并停止在 Task 5 Step 3；不得在 README 宣称 0.3 已支持。修完所有代码与自动化门禁后再进入 Task 6 文档提交。

- [ ] **Step 4: 无新增失败后不单独提交**

Task 5 若只验证不产生改动，不创建空提交；若发现并修复，修复应回到对应 Task 的 TDD 步骤并单独提交。

### Task 6: 文档、约束与决策笔记收尾

**Files:**
- Modify: `AGENT.md`（§5.30 的 origin 优先级/约束；§7.33 附近“未做另起端口”的旧表述）
- Modify: `docs/technical-notes.md`（note 10 的桌面 origin 说明）
- Modify: `README.md`（支持矩阵仅在 Task 5 真机通过后更新；写明 0.3.0-rc.4 实测）
- Create: `.agents/notes/implemented/architecture/2026-12-22-desktop-web-wallpaper-companion-origin.md`
- Modify: `docs/superpowers/specs/2026-12-22-desktop-web-wallpaper-companion-origin-design.md`（状态改 `已实现`）
- Test: `node .agents/skills/intent-notes/scripts/verify-note-anchors.ts .`（先记录既有基线；仅要求新笔记无新违例）

- [ ] **Step 1: 更新长期约束与说明**

在 `AGENT.md` 的 §5.30 bullet 补上以下结论（不要推翻原条目的「同源 + 跨源」要求）：

> 桌面壳（`dsh-app://app`）的 web 壁纸改经插件自有回环伴生源：`GET /wallpapers/companion-origin`（DSH 默认 `required` 认证）领取 `{version:1, baseUrl}`，iframe 加载 `http://127.0.0.1:<随机端口>/w/<capability>/<id>/<entry>`；capability 不落盘，服务器只读 `type:web` 静态素材、GET/HEAD、无 CORS。旧 `streamBaseUrl` 直连只作为控制请求失败的回退（DSH 0.3 下会 403，不能作正常路径）。`dsh web` 的 alternate-loopback/fallback 逻辑保持不变。

同时把 §5.30 的原优先级句改成「桌面：控制路由返回的伴生源 →（失败）旧宿主 HTTP origin；非桌面：alternate loopback → fallback」。在 `AGENT.md` 的 §7.33 附近把“未做另起端口”改为“桌面 web 壁纸例外：伴生回环源（仅 127.0.0.1，capability）”；`docs/technical-notes.md` note 10 同步（保留原先 `dsh-app://` 大视频失败/`guiHosts` 的历史教训，并追加新路径/新 failure fallback）。不要改 §5.60 的 Host 绑定安全结论；如与新路径有交叉，交叉写明伴生源不经过 `/wallpapers/web` 的 `guiHosts` 判定。

`README.md` 支持矩阵的 DSH 行仅在 Task 5 真机通过后改为：

```md
| **DSH 宿主** | **0.2.x / 0.3.0-rc.4**（`>=0.2.0-rc.1 <0.3.0`） | 0.2.0-rc.1 / 0.2.2-rc.1 / 0.3.0-rc.4 真机验证；DSH ≤0.1.6 自 1.0 起不再支持；0.3.0 正式版未测 |
```

不要把 `package.json` 的 version/engines 或市场索引顺手改掉；发布另按仓库流程。

- [ ] **Step 2: 写决策笔记**

按 `.agents/skills/intent-notes/SKILL.md` 新建 `.agents/notes/implemented/architecture/2026-12-22-desktop-web-wallpaper-companion-origin.md`，包含 `Status: implemented`、`## Problem`、`## Decision`、`## Alternatives considered`、`## Consequences`、`## Affected repositories`。正文写清：DSH 0.3 桌面私有凭据只由 `dsh-app://app` 协议转发附加，直连 `streamBaseUrl` iframe 因无凭据+`Sec-Fetch-Site: cross-site` 被 401/403；选择桌面插件自有回环伴生源；放弃仅设 `auth:'anonymous'`（仍 403）、opaque origin（WebGL 贴图损坏）、等 DSH 上游改；代价是每插件实例一个仅回环的随机端口、进程级 capability、需维护流式/Range 与安全边界。`## Affected repositories` 下写一条列表项：仓库 `dsh-use-wallpaper`、分支 `master`、`commits` 后填先执行 `git rev-parse --short HEAD` 得到的 Task 4 最终提交短哈希（按该目录既有笔记的列表格式写，不照抄任何占位符）。写完跑：

Run: `node .agents/skills/intent-notes/scripts/verify-note-anchors.ts .`
Expected: 既有基线违规之外，新笔记无新的 missing section/分支问题；若脚本基线非零，把既有违规与「本次新增 0 条」分开记录（不要顺手修改无关旧笔记）。

- [ ] **Step 3: 更新 spec 状态并审阅最终 diff**

把 design 文档 header 的 `状态：待审阅` 改为 `状态：已实现`（若 Task 5 真机未全部通过则保持 `待审阅`，不能虚标）。Run:

```powershell
git diff --stat
git diff --check
git status --short
```

Expected: 仅 Task 6 指定文档/笔记有变更，没有临时 `output/`、自测脚本或运行日志；`git diff --check` 通过。

- [ ] **Step 4: 提交文档**

```powershell
git add AGENT.md docs/technical-notes.md README.md .agents/notes/implemented/architecture/2026-12-22-desktop-web-wallpaper-companion-origin.md docs/superpowers/specs/2026-12-22-desktop-web-wallpaper-companion-origin-design.md
git commit -m "docs: 记录桌面 web 壁纸回环伴生源约束" -m "补充 0.3 真机验证结果、回环伴生源 origin 优先级及决策取舍。"
```

## 依赖顺序与收尾

- Task 1 → Task 2 → Task 3 → Task 4 严格按序：Task 2 使用 Task 1 的 resolver；Task 3 注册 Task 2 的 server；Task 4 才消费 Task 3 的 URL 常量/控制路由。
- Task 4 完成前不要在 README 宣称 0.3 可用的；Task 5 真机不通过时不得将 spec 状态写成已实现。
- 最终交付前 `git status --short` 为空；`lib/`、`dist/` 产物和 `src/` 一致。不要修改 DSH 安装目录、profile 配置或壁纸文件。
