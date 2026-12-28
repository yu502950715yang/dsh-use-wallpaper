# 2026-12-07 必须修问题加固实现计划

> **状态：历史实施计划，功能已实现。** 下面的 `- [ ]` 是编写计划时的原文，不是待办清单；当前边界与遗留见 [AGENT.md](../../../AGENT.md) 和[技术说明](../../technical-notes.md)，验证现状见 [TESTING.md](../../../TESTING.md)。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修掉 2026-12-07 审查列出的 12 条必须修问题：本地 HTTP 边界、不可信素材边界、运行时生命周期。

**Architecture:** 按边界分三段：先封 host 读路径与 Host 校验，再收紧 tex/shader/mdl/粒子等不可信输入，最后修取消/resize/dispose 的运行时泄漏。每条修复独立 TDD，不引入新依赖。

**Tech Stack:** TypeScript strict、Vitest、Node 20+、Rust/wasm（仅粒子解析 clamp）、three.js。

**Spec:** [2026-12-07-must-fix-hardening-design.md](../specs/2026-12-07-must-fix-hardening-design.md)

## Global Constraints

- 只做本计划 12 条；审查报告里的 should-fix（连点合并、时间线分配、发布门禁等）不做。
- 不改正常素材的可见行为；既有 2308 项单测必须保持通过。
- 不新增依赖、不新增构建步骤、不重构文件结构。
- 每个 `src/` 改动提交前必须跑 `npm run build`，并 `git add lib/`；改 client 后还要 `npm run build:client` 并提交 `dist/client.js`（CI 产物新鲜度门禁）。
- wasm 改动提交前跑 `cd wasm && cargo test`，并用 `npm run build:wasm && npm run build:client` 重建产物（Task 9 明确）。
- 注释最多两行，说「是什么/为什么」；提交信息标题一行 + 正文最多三行。
- 测试文件位置遵循现有约定：`tests/*.test.ts`；host 路由测试复用 `tests/routes.test.ts` / `tests/security-sandbox.test.ts` 的 mock。

---

### Task 1: 未配置 wallpaperDir 时拒绝目录相关路由

**Files:**
- Modify: `src/host/routes.ts`（`dir()` 附近、`/media`、`/scene`、`/web`、`/properties`、`/particle-texture`）
- Test: `tests/security-sandbox.test.ts`

**Interfaces:**
- Consumes: 现有 `registerWallpaperRoutes(ctx, opts)`、`state.wallpaperDir`。
- Produces: `hasDir(): boolean`（模块内），无导出 API 变化。

- [ ] **Step 1: 写失败测试**

在 `tests/security-sandbox.test.ts` 把 `register` 改成可覆盖目录：

```ts
function register(bootAnimationLocalPath: string, weAssetsDir = '', wallpaperDir = dir) {
  routes = new Map();
  registerWallpaperRoutes(makeCtx(), {
    staticDir: join(dir, 'static'),
    state: { wallpaperDir, weAssetsDir, bootAnimationLocalPath },
  });
}

it('未配置 wallpaperDir 时 /web 不按 CWD 读文件', async () => {
  register('', '', '');
  const res = makeRes();
  // 仓库根确实存在该相对文件；修复前会被 join('', 'src/...') 读到并 200
  await routes.get('/wallpapers/web')!(
    makeReq('/wallpapers/web/src/host/routes.ts', { host: 'localhost:58769' }), res,
  );
  expect(res.statusCode).toBe(404);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/security-sandbox.test.ts -t "未配置 wallpaperDir"`
Expected: FAIL，`statusCode` 为 200。

- [ ] **Step 3: 加 `hasDir` 守卫**

`src/host/routes.ts` 的 `dir()` 后加：

```ts
const hasDir = (): boolean => dir().trim() !== '';
```

在以下 handler 的参数校验之后、读文件之前加同一行（`/list` 保持返回空列表）：

```ts
if (!hasDir()) return json(res, 404, { error: 'wallpaper dir not configured' });
```

落点：`WALLPAPER_ROUTES.media`、`.scene`、`.web`、`.properties`。`particle-texture` 只把 pkg 查询改成 `if (id && hasDir() && isSafeToken(id))`，引擎资产回退不受影响。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/security-sandbox.test.ts tests/routes.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build
git add src/host/routes.ts lib/host/routes.js tests/security-sandbox.test.ts
git commit -m "fix(host): 未配置壁纸目录时拒绝目录相关路由"
```

---

### Task 2: GUI host 集合不再淘汰已登记 host

**Files:**
- Modify: `src/host/routes.ts`（`guiHosts` / `rememberGuiHost`）
- Test: `tests/security-sandbox.test.ts`

**Interfaces:**
- Consumes: 现有 `guiHosts` 集合与 `/web` 的 403 判定。
- Produces: 无 API 变化；空集合行为保持不变。

- [ ] **Step 1: 写失败测试**

```ts
it('别名 Host 不能把已登记的 GUI host 挤出', async () => {
  seedWeb('w1');
  register('');
  await routes.get('/wallpapers/list')!(
    makeReq('/wallpapers/list', { host: '127.0.0.1:58769', 'sec-fetch-site': 'same-origin' }), makeRes(),
  );
  for (let i = 0; i < 8; i++) {
    await routes.get('/wallpapers/list')!(
      makeReq('/wallpapers/list', { host: `h${i}.localhost:58769`, 'sec-fetch-site': 'cross-site' }), makeRes(),
    );
  }
  const res = makeRes();
  await routes.get('/wallpapers/web')!(
    makeReq('/wallpapers/web/w1/index.html', { host: '127.0.0.1:58769' }), res,
  );
  expect(res.statusCode).toBe(403);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/security-sandbox.test.ts -t "别名 Host"`
Expected: FAIL（当前 FIFO 已把 GUI host 挤掉，返回 200）。

- [ ] **Step 3: 改为不淘汰**

```ts
const GUI_HOST_MAX = 64;
const rememberGuiHost = (req: any): void => {
  if (typeof req?.headers?.['sec-fetch-site'] !== 'string') return;
  const host = String(req?.headers?.host ?? '').trim().toLowerCase();
  if (!host || guiHosts.has(host) || guiHosts.size >= GUI_HOST_MAX) return;
  guiHosts.add(host);
};
```

删掉 `if (guiHosts.size > 8) { const oldest = ...; guiHosts.delete(oldest); }`。保留空集合放行（桌面壳请求没有 `Sec-Fetch-Site`，见现有用例）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/security-sandbox.test.ts`
Expected: PASS（含原「首个请求容错」用例）。

- [ ] **Step 5: 提交**

```bash
npm run build
git add src/host/routes.ts lib/host/routes.js tests/security-sandbox.test.ts
git commit -m "fix(host): GUI host 集合不再淘汰，堵住 S2 挤出绕过"
```

---

### Task 3: 不可信文件读取加上限

**Files:**
- Create: `src/host/file-limits.ts`
- Modify: `src/host/scanner.ts`、`src/host/routes.ts`、`src/host/scene-frame-store.ts`（读帧也加上限）
- Test: `tests/file-limits.test.ts`、`tests/routes.test.ts`

**Interfaces:**
- Produces: `readFileLimited(path, maxBytes): Buffer | null`、`MAX_METADATA_BYTES`、`MAX_WEB_ASSET_BYTES`。
- `WallpaperRoutesOptions` 新增可选 `maxWebAssetBytes?: number`、`maxPreviewBytes?: number`（测试注入）。

- [ ] **Step 1: 写失败测试**

新文件 `tests/file-limits.test.ts`：

```ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileLimited } from '../src/host/file-limits.js';

it('超过上限返回 null，不读取', () => {
  const d = mkdtempSync(join(tmpdir(), 'wp-limit-'));
  const p = join(d, 'big.json');
  writeFileSync(p, 'x'.repeat(32));
  expect(readFileLimited(p, 16)).toBeNull();
  expect(readFileLimited(p, 64)?.length).toBe(32);
  rmSync(d, { recursive: true, force: true });
});
```

`tests/routes.test.ts` 加：

```ts
it('web 资产超过注入上限 → 413', async () => {
  mkdirSync(join(dir, 'w1'), { recursive: true });
  writeFileSync(join(dir, 'w1', 'index.html'), 'x'.repeat(32));
  routes = new Map();
  registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir, maxWebAssetBytes: 16 });
  const res = makeRes();
  await routes.get('/wallpapers/web')!(
    makeReq('/wallpapers/web/w1/index.html', { host: 'localhost:1' }), res,
  );
  expect(res.statusCode).toBe(413);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/file-limits.test.ts tests/routes.test.ts -t "上限"`
Expected: `file-limits` 模块不存在 → FAIL；413 用例为 200。

- [ ] **Step 3: 实现**

`src/host/file-limits.ts`：

```ts
import { readFileSync, statSync } from 'node:fs';

export const MAX_METADATA_BYTES = 1 << 20;          // 1 MiB
export const MAX_WEB_ASSET_BYTES = 128 << 20;       // 128 MiB（本机最大 web 视频 63.7 MB）
export const MAX_PREVIEW_BYTES = 128 << 20;

export function readFileLimited(path: string, maxBytes: number): Buffer | null {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > maxBytes) return null;
    return readFileSync(path);
  } catch {
    return null;
  }
}
```

`scanner.ts` 的 project.json 读取改成 `const raw = readFileLimited(pjPath, MAX_METADATA_BYTES); if (!raw) continue; JSON.parse(raw.toString('utf8'))`。

`routes.ts`：

- `/web`：`const st = statSync(p); const max = opts.maxWebAssetBytes ?? MAX_WEB_ASSET_BYTES; if (st.size > max) return json(res, 413, { error: 'asset too large' });` 再读。
- `/media/<id>/preview`：同样用 `opts.maxPreviewBytes ?? MAX_PREVIEW_BYTES`，超限 413。
- `/properties`：`project.json` 用 `readFileLimited(..., MAX_METADATA_BYTES)`；pkg 内的 `scene.json` 条目 `entry.length > MAX_METADATA_BYTES` 时跳过。
- `scene-frame-store.read`：`statSync` 超过 `maxBytes` 返回 null（写入已有上限）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/file-limits.test.ts tests/routes.test.ts tests/security-sandbox.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build
git add src/host/file-limits.ts src/host/scanner.ts src/host/routes.ts src/host/scene-frame-store.ts \
  lib/host tests/file-limits.test.ts tests/routes.test.ts
git commit -m "fix(host): 不可信文件读取加大小上限"
```

---

### Task 4: PkgReader 缓存加字节预算

**Files:**
- Modify: `src/host/pkg-reader.ts`、`src/host/routes.ts`
- Test: `tests/pkg-reader.test.ts`、`tests/routes.test.ts`

**Interfaces:**
- `PkgReader` 新增 `byteLength` getter、构造第二参 `{ maxBytes?: number }`（默认 512 MiB，超限抛错）。
- 新增 `createPkgReaderCache(opts?: { maxEntries?: number; maxBytes?: number }): { get(path): PkgReader; stats(): { entries: number; bytes: number } }`。
- `getPkgReader(path)` 保留，内部用默认 cache。

- [ ] **Step 1: 写失败测试**

`tests/pkg-reader.test.ts`（顶部补 `import { createPkgReaderCache } from '../src/host/routes.js';`）：

```ts
it('缓存按条目数与字节预算淘汰', () => {
  const d = mkdtempSync(join(tmpdir(), 'wp-cache-'));
  const a = join(d, 'a.pkg');
  const b = join(d, 'b.pkg');
  writeFileSync(a, makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]));
  writeFileSync(b, makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]));
  const cache = createPkgReaderCache({ maxEntries: 1 });
  cache.get(a);
  cache.get(b);
  expect(cache.stats()).toEqual({ entries: 1, bytes: expect.any(Number) });
  expect(cache.stats().bytes).toBeLessThanOrEqual(256 * 1024 * 1024);
  rmSync(d, { recursive: true, force: true });
});
```

`new PkgReader(buf, { maxBytes: 8 })` 抛错用例也放这里。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/pkg-reader.test.ts -t "缓存"`
Expected: `createPkgReaderCache` 未导出 → FAIL。

- [ ] **Step 3: 实现**

`PkgReader` 构造：

```ts
const DEFAULT_MAX_PKG_BYTES = 512 * 1024 * 1024;
constructor(pkgPathOrBuf: string | Uint8Array, opts: { maxBytes?: number } = {}) {
  const max = opts.maxBytes ?? DEFAULT_MAX_PKG_BYTES;
  const buf = typeof pkgPathOrBuf === 'string' ? readFileSync(pkgPathOrBuf) : Buffer.from(pkgPathOrBuf);
  if (buf.length > max) throw new Error(`pkg too large: ${buf.length} > ${max}`);
  // ...原逻辑
}
get byteLength(): number { return this.buf.length; }
```

`routes.ts`：

```ts
export function createPkgReaderCache(opts: { maxEntries?: number; maxBytes?: number } = {}) {
  const maxEntries = opts.maxEntries ?? 32;
  const maxBytes = opts.maxBytes ?? 256 * 1024 * 1024;
  const cache = new Map<string, { mtimeMs: number; reader: PkgReader }>();
  let bytes = 0;
  const evict = () => {
    while ((cache.size > maxEntries || bytes > maxBytes) && cache.size > 0) {
      const [key, hit] = cache.entries().next().value!;
      cache.delete(key);
      bytes -= hit.reader.byteLength;
    }
  };
  return {
    get(pkgPath: string): PkgReader {
      let mtimeMs = 0;
      try { mtimeMs = statSync(pkgPath).mtimeMs; } catch { /* 不可读：不命中 */ }
      const hit = cache.get(pkgPath);
      if (hit && hit.mtimeMs === mtimeMs) return hit.reader;
      const reader = new PkgReader(pkgPath);
      if (hit) { cache.delete(pkgPath); bytes -= hit.reader.byteLength; }
      cache.set(pkgPath, { mtimeMs, reader });
      bytes += reader.byteLength;
      evict();
      return reader;
    },
    stats: () => ({ entries: cache.size, bytes }),
  };
}
const DEFAULT_PKG_CACHE = createPkgReaderCache();
export const getPkgReader = (pkgPath: string): PkgReader => DEFAULT_PKG_CACHE.get(pkgPath);
```

单包超过 512 MiB 会抛错，现有 `/scene` 的 `catch` 返回 500；在路由错误文案里写 `asset package too large` 更可诊断（可选）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/pkg-reader.test.ts tests/routes.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build
git add src/host/pkg-reader.ts src/host/routes.ts lib/host tests/pkg-reader.test.ts
git commit -m "fix(host): PkgReader 单包上限与缓存字节预算"
```

---

### Task 5: 非 LZ4 `.tex` 校验尺寸、翻转不再抛错

**Files:**
- Modify: `src/client/tex-loader.ts`
- Test: `tests/tex-loader-security.test.ts`

**Interfaces:**
- `parseTex` 对非 LZ4 也做 `expectedDecompressedBytes` 校验；超预算/不一致返回 null。
- `textureFromTex` 在调用 `flipRows` / `flipCompressedRows` **之前**检查数据长度，不足返回 null；两个翻转函数签名不变。

- [ ] **Step 1: 写失败测试**

```ts
it('非 LZ4 载荷小于推导尺寸 → 拒绝（不按 header 分配 1GB）', () => {
  const buf = makeTex({
    format: TEX_FORMAT.RGBA8888,
    imageWidth: 4096,
    imageHeight: 4096,
    images: [[{ width: 4096, height: 4096, data: new Uint8Array(0) }]],
  });
  expect(parseTex(buf)).toBeNull();
});

it('textureFromTex 对短像素数据返回 null（不再抛 RangeError）', async () => {
  const info = {
    width: 16, height: 16, textureWidth: 16, textureHeight: 16,
    format: TEX_FORMAT.RGBA8888, flags: 0, imageFormat: -1,
    mipmaps: [{ width: 16, height: 16, data: new Uint8Array(4) }],
  } as never;
  expect(await textureFromTex(info)).toBeNull();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/tex-loader-security.test.ts -t "非 LZ4\|短像素数据"`
Expected: 前者 `parseTex` 返回对象（FAIL），后者抛 RangeError（FAIL）。

- [ ] **Step 3: 实现**

`parseTex` 的 `else` 分支改为：

```ts
} else {
  const expected = expectedDecompressedBytes(format, mw, mh);
  if (expected <= 0 || expected > texBudget.maxMipBytes) return null;
  if (bytesLen < expected) return null;              // 载荷不足，拒绝
  totalDecompressed += expected;
  if (totalDecompressed > texBudget.maxTextureBytes) return null;
  mipmaps.push({ width: mw, height: mh, data: new Uint8Array(payload.subarray(0, expected)) });
}
```

头部 `width/height`（`info.width/height`）也加 `maxDimension` 校验（与 `mw/mh` 同口径），防止 crop 用巨大 map 尺寸。

`textureFromTex` 在 `cropToMap` 之后、翻转之前加守卫（**不改** `flipRows` / `flipCompressedRows` 的签名）：

```ts
const rgbaExpected = cropped.width * cropped.height * 4;
if (cropped.data.length < rgbaExpected) return null;   // 非压缩分支（RGBA/RG88/R8 展开后）
// 压缩分支：
const blockSize = info.format === TEX_FORMAT.DXT1 ? 8 : 16;
const blocksExpected = Math.ceil(cropped.width / 4) * Math.ceil(cropped.height / 4) * blockSize;
if (cropped.data.length < blocksExpected) return null;
```

（RG88/R8 在 `convertUnormToRgba` 之后长度才是 `width*height*4`，守卫按分支放在对应位置；短数据在 `cropToMap` 返回后立即拒绝即可。）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/tex-loader-security.test.ts tests/tex-loader.test.ts`
Expected: PASS（含现有 `flipCompressedRows` 单测）。


- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/tex-loader.ts lib/client/tex-loader.js dist/client.js tests/tex-loader-security.test.ts
git commit -m "fix(tex): 非 LZ4 尺寸校验与翻转越界兜底"
```

---

### Task 6: shader 预处理加上限并修保护段还原

**Files:**
- Modify: `src/client/shader/shader-preprocessor.ts`
- Test: `tests/shader-preprocessor.test.ts`

**Interfaces:**
- `preprocessWeShader` 在 include 次数 >64 或输出 >4 MiB 时 `throw new Error('shader too large: ...')`。
- `normalizeFloatIntLiterals` 用函数式一次正则还原，保留 `$&` 等字面量。

- [ ] **Step 1: 写失败测试**

```ts
it('include 放大超限直接拒绝', () => {
  const src = Array.from({ length: 200 }, () => '#include "common.h"').join('\n') + '\nvoid main(){}';
  expect(() => preprocessWeShader(src, {})).toThrow(/shader too large|include budget/);
});

it('保护段还原不解释 $&', () => {
  const out = normalizeFloatIntLiterals('int x = $&;\nvoid main(){}');
  expect(out).toContain('int x = $&;');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/shader-preprocessor.test.ts -t "include 放大\|\\$&"`
Expected: 第一条耗时后不抛（FAIL），第二条 `$&` 被替换（FAIL）。

- [ ] **Step 3: 实现**

`normalizeFloatIntLiterals` 末尾：

```ts
const byIndex = protectedBlocks;
out = out.replace(/__WEI_PROTECTED_([0-9a-z]+)__/g, (_, i: string) => byIndex[parseInt(i, 36)] ?? '');
return out;
```

`preprocessWeShader` 的 include 展开循环：

```ts
const MAX_INCLUDE_EXPANSIONS = 64;
const MAX_SHADER_BYTES = 4 * 1024 * 1024;
let expansions = 0;
do {
  prev = out;
  for (const [name, header] of Object.entries(WE_HEADERS)) {
    if (!out.includes(`#include "${name}"`)) continue;
    if (++expansions > MAX_INCLUDE_EXPANSIONS) throw new Error('shader include budget exceeded');
    out = out.split(`#include "${name}"`).join(markHeaderText(header));
    if (out.length > MAX_SHADER_BYTES) throw new Error('shader too large after include expansion');
  }
} while (out !== prev);
```

`preprocessWeShader` 的调用方（`effect-chain.ts` / 渲染器）已有 try/catch 跳过该 pass；确认错误只跳过这一条链。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/shader-preprocessor.test.ts tests/effect-chain.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/shader/shader-preprocessor.ts lib/client/shader/shader-preprocessor.js dist/client.js tests/shader-preprocessor.test.ts
git commit -m "fix(shader): include/输出预算与保护段还原修正"
```

---

### Task 7: `.mdl` 索引分配前校验 + 候选上限

**Files:**
- Modify: `src/client/mdl-parser.ts`
- Test: `tests/mdl-parser.test.ts`

**Interfaces:**
- 新增导出纯函数 `plausibleIndexBytes(indexBytes: number, vertexBytes: number): boolean`。
- 内部候选扫描上限 `MAX_MESH_SCAN_ATTEMPTS = 256`。

- [ ] **Step 1: 写失败测试**

```ts
it('索引字节数明显大于顶点字节 → 拒绝，不按它分配', () => {
  expect(plausibleIndexBytes(6, 24)).toBe(true);
  expect(plausibleIndexBytes(1_000_000, 24)).toBe(false);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/mdl-parser.test.ts -t "索引字节数"`
Expected: `plausibleIndexBytes is not a function`。

- [ ] **Step 3: 实现**

```ts
export function plausibleIndexBytes(indexBytes: number, vertexBytes: number): boolean {
  if (!Number.isSafeInteger(indexBytes) || !Number.isSafeInteger(vertexBytes)) return false;
  return indexBytes > 0 && indexBytes % 6 === 0 && indexBytes / 2 <= vertexBytes;
}
```

在 `decodeMesh` 的 `indexBytes` 校验之后、`new Uint16Array(indexCount)` 之前：

```ts
if (!plausibleIndexBytes(indexBytes, vertexBytes)) return MISS;
```

在兜底扫描循环加计数：

```ts
const MAX_MESH_SCAN_ATTEMPTS = 256;
let attempts = 0;
for (let offset = 9; offset + 12 < meshLimit; offset++) {
  if (++attempts > MAX_MESH_SCAN_ATTEMPTS) break;
  // ...原预筛与 attempt
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/mdl-parser.test.ts tests/mdl-real-library.test.ts`
Expected: PASS（真实样本仍能解析）。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/mdl-parser.ts lib/client/mdl-parser.js dist/client.js tests/mdl-parser.test.ts
git commit -m "fix(mdl): 索引分配前校验并限制候选扫描"
```

---

### Task 8: 具名 RT 尺寸上限

**Files:**
- Modify: `src/client/effect-graph.ts`、`src/client/shader/effect-chain.ts`
- Test: `tests/effect-graph.test.ts`（无该文件则新建 `tests/effect-graph.test.ts`）

**Interfaces:**
- `namedRtScale` 返回 [1, 16]；`namedRtSize` 宽高钳到 [1, 4096]。

- [ ] **Step 1: 写失败测试**

```ts
it('fbo scale 超界被钳制，RT 不超过 4096', () => {
  expect(namedRtScale({ x: 1e-9 }, 'x')).toBe(1);
  expect(namedRtScale({ x: 1e9 }, 'x')).toBe(16);
  expect(namedRtSize(1920, 1080, 1e-9)).toEqual({ width: 1920, height: 1080 });
  expect(namedRtSize(1e9, 1e9, 1)).toEqual({ width: 4096, height: 4096 });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/effect-graph.test.ts -t "fbo scale"`
Expected: 1e12 尺寸（FAIL）。

- [ ] **Step 3: 实现**

```ts
export const RT_MAX_EDGE = 4096;
export function namedRtScale(fboScale: Record<string, number> | undefined, name: string): number {
  const s = fboScale?.[name];
  const n = typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1;
  return Math.max(1, Math.min(16, n));
}
export function namedRtSize(baseWidth: number, baseHeight: number, scale: number) {
  const s = Math.max(1, Math.min(16, Number.isFinite(scale) && scale > 0 ? scale : 1));
  const w = Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : 1;
  const h = Number.isFinite(baseHeight) && baseHeight > 0 ? baseHeight : 1;
  return {
    width: Math.min(RT_MAX_EDGE, Math.max(1, Math.round(w / s))),
    height: Math.min(RT_MAX_EDGE, Math.max(1, Math.round(h / s))),
  };
}
```

`effect-chain.ts` 里 `fboScale[fb.name] = fb.scale > 0 ? fb.scale : 1` 改为 `Math.max(1, Math.min(16, fb.scale > 0 ? fb.scale : 1))`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/effect-graph.test.ts tests/effect-runner.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/effect-graph.ts src/client/shader/effect-chain.ts lib/client dist/client.js tests/effect-graph.test.ts
git commit -m "fix(effect): fbo scale 与具名 RT 尺寸钳制"
```

---

### Task 9: wasm 粒子数值 clamp 与 dt 防护

**Files:**
- Modify: `wasm/src/particle/mod.rs`、`wasm/src/particle/sim.rs`
- Test: `wasm/src/particle/mod.rs` 的 `#[cfg(test)]` 模块

**Interfaces:**
- `parse_particle_override` 与 `parse_from_value` 的 rate/lifetime/size/alpha 夹到文档范围；`sim.update` 对非有限/超大 dt 直接返回。

- [ ] **Step 1: 写失败测试**

在 `mod.rs` 测试模块加：

```rust
#[test]
fn clamps_untrusted_numeric_fields() {
    let o = parse_particle_override(r#"{"rate":1e9,"lifetime":1e38,"size":1e38,"alpha":2}"#).unwrap();
    assert_eq!(o.rate, 4096.0);
    assert_eq!(o.lifetime, 3600.0);
    assert_eq!(o.size, 16384.0);
    assert_eq!(o.alpha, 1.0);

    let s = try_parse_particle_spec(r#"{"emitter":[{"rate":1e9}],"initializer":[{"name":"lifetimerandom","min":1e38,"max":1e38}]}"#).unwrap();
    assert!(s.emitter.rate <= 4096.0);
    assert!(s.init.lifetime_max <= 3600.0);
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd wasm && cargo test particle::tests::clamps_untrusted_numeric_fields`
Expected: FAIL（值为 1e9/1e38）。

- [ ] **Step 3: 实现**

`mod.rs` 顶部加：

```rust
pub const MAX_RATE: f32 = 4096.0;
pub const MAX_LIFETIME: f32 = 3600.0;
pub const MAX_SIZE: f32 = 16384.0;
fn clampf(v: f32, lo: f32, hi: f32) -> f32 { if v.is_finite() { v.clamp(lo, hi) } else { lo } }
```

`parse_particle_override` 对每个字段：

```rust
rate: clampf(scalar(&raw["rate"], 1.0), 0.0, MAX_RATE),
lifetime: clampf(scalar(&raw["lifetime"], 1.0), 0.0, MAX_LIFETIME),
size: clampf(scalar(&raw["size"], 1.0), 0.0, MAX_SIZE),
alpha: clampf(scalar(&raw["alpha"], 1.0), 0.0, 1.0),
```

`parse_from_value` 里 emitter.rate、initializer 的 lifetime_min/max、size min/max、alpha min/max 用同一组 `clampf`。

`sim.rs` 的 `update` 开头：

```rust
let dt = if dt.is_finite() && dt > 0.0 && dt <= 0.25 { dt } else { return; };
```

`to_emit` 在饱和转换前再 `min(maxcount)`；`advance_initial` 的 900 步预算保持，但每步 spawn 数受 maxcount 限制即可。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd wasm && cargo test`
Expected: PASS（全 target）。

- [ ] **Step 5: 重建 wasm 并提交**

```bash
cd wasm && wasm-pack build --no-opt --target web --release --features cpu-sim
cd .. && npm run build:client
git add wasm/src/particle/mod.rs wasm/src/particle/sim.rs dist/static dist/client.js
git commit -m "fix(particle): clamp 不可信数值并拦截异常 dt"
```

（若本机没有 wasm-pack，先 `cargo test` 通过，再用 CI 的 wasm 构建产物流程；不得跳过重建就提交 wasm 源码。）

---

### Task 10: 场景级粒子容量预算（JS 侧）

**Files:**
- Modify: `src/client/threejs-player.ts`
- Test: `tests/threejs-player.test.ts`

**Interfaces:**
- 新增导出 `MAX_SCENE_PARTICLES = 32768` 与 `fitParticleCapacity(specs: string[], cap?): boolean[]`。
- `loadSceneToThree` 按该结果跳过超额粒子对象并 warn 一次。

- [ ] **Step 1: 写失败测试**

```ts
it('场景粒子容量按 specMaxcount 累计，超额对象不建 sim', () => {
  const specs = Array.from({ length: 5 }, () => JSON.stringify({ emitter: [{ rate: 10 }], maxcount: 10000 }));
  expect(fitParticleCapacity(specs)).toEqual([true, true, true, false, false]);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/threejs-player.test.ts -t "场景粒子容量"`
Expected: 函数未定义。

- [ ] **Step 3: 实现**

```ts
export const MAX_SCENE_PARTICLES = 32768;
export function fitParticleCapacity(specs: string[], cap = MAX_SCENE_PARTICLES): boolean[] {
  let used = 0;
  return specs.map((spec) => {
    const n = specMaxcount(spec);
    if (n <= 0 || used + n > cap) return false;
    used += n;
    return true;
  });
}
```

`loadSceneToThree` 建 sim 前收集所有 particle 对象的 `specJson`，调用一次；`false` 的对象跳过并 `console.warn('[wallpaper-engine] 粒子总量超预算，跳过 N 层')` 一次。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/threejs-player.test.ts tests/three-renderer.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/threejs-player.ts lib/client/threejs-player.js dist/client.js tests/threejs-player.test.ts
git commit -m "fix(particle): 场景级粒子容量预算"
```

---

### Task 11: 取消壁纸时不再重试装配

**Files:**
- Modify: `src/client/wallpaper-controller.ts`、`src/client/three-renderer.ts`
- Test: `tests/wallpaper-controller.test.ts`

**Interfaces:**
- Controller：第一次 `render` 返回 false 后若 generation 已变，直接返回，不再建 `fg2`。
- Renderer：装配出口 `abortIfStale` 且在本次已 `current = result` 时释放该 player。

- [ ] **Step 1: 写失败测试**

```ts
it('装配中取消壁纸：不重试第二次 render', async () => {
  let resolveFirst!: (ok: boolean) => void;
  const first = new Promise<boolean>((r) => { resolveFirst = r; });
  const render = vi.fn()
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce(false);
  const sceneRenderer = { render, dispose: vi.fn(), getLastHealth: () => null } as any;
  const listScenes = [{ id: '1', type: 'scene', hasScene: true, title: '1', previewUrl: '' }] as any;
  const c = createWallpaperController(layer, { fetchList: async () => listScenes, sceneRenderer } as any);
  const p = c.select('1');
  await Promise.resolve();
  await c.select('');       // 同步 teardown + 递增 generation
  resolveFirst(false);
  await p;
  expect(render).toHaveBeenCalledTimes(1);
  expect(layer.showNone).toHaveBeenCalled();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/wallpaper-controller.test.ts -t "装配中取消"`
Expected: render 调用 2 次（FAIL）。

- [ ] **Step 3: 实现**

`doSelect` 中第一次 `render` false 后：

```ts
let ok = await opts.sceneRenderer.render(plan.wallpaperId, fg, undefined, plan.sceneEntry);
if (!ok) {
  if (gen !== selectGeneration) return;        // 已取消/已切走：不要重试
  const fg2 = document.createElement('canvas');
  ok = await opts.sceneRenderer.render(plan.wallpaperId, fg2, undefined, plan.sceneEntry);
  if (ok) {
    if (gen !== selectGeneration) {
      opts.sceneRenderer.dispose?.();
      return;
    }
    layer.showSceneCanvas(fg2);
    notifyLive(info);
    break;
  }
}
```

`three-renderer.ts` 末尾：

```ts
if (abortIfStale(gen)) {
  if (current === result) {
    current = null;
    try { result.player.dispose(); } catch { /* 已释放 */ }
    for (const sim of result.sims ?? []) { try { sim.free?.(); } catch { /* ignore */ } }
  }
  return false;
}
```

注意 `current` 已被新装配覆盖时不要动它（并发兜底）；只有 `current === result` 才释放。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/wallpaper-controller.test.ts tests/three-renderer.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/wallpaper-controller.ts src/client/three-renderer.ts lib/client dist/client.js tests/wallpaper-controller.test.ts
git commit -m "fix(scene): 取消壁纸时不再重试装配并释放过期 player"
```

---

### Task 12: resize 重挂不再清空纹理槽 + 在途去重

**Files:**
- Modify: `src/client/effect-runner.ts`
- Test: `tests/effect-runner.test.ts`

**Interfaces:**
- `setPlan` 不再调用 `clearTextures()`。
- `EffectRunner` 新增 `inflightTextures: Map<string, Promise<Texture | null>>`；`resolveTextureSlot` 复用同一 Promise。

- [ ] **Step 1: 写失败测试**

```ts
it('setPlan 重挂不清纹理槽；两次重挂只加载一次', async () => {
  let resolveLoad!: (t: THREE.Texture) => void;
  const load = vi.fn(() => new Promise<THREE.Texture>((r) => { resolveLoad = r; }));
  const { renderer } = createBindRenderer();
  const runner = new EffectRunner(renderer as never, 16, 16, { load });
  const p = pass({ textureSlots: ['materials/a.tex'] });
  const plan = buildEffectPlan([[p]], { baseWidth: 16, baseHeight: 16 });
  runner.setPlan(plan, [[p]], 'w1', { width: 16, height: 16 });
  runner.setPlan(plan, [[p]], 'w1', { width: 32, height: 32 });
  expect(load).toHaveBeenCalledTimes(1);
  resolveLoad(new THREE.Texture());
  await Promise.resolve();
  expect((runner as any).textures.size).toBe(1);
});
```

（`pass` / `createBindRenderer` / `buildEffectPlan` 来自现有测试文件，不要新造一套。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/effect-runner.test.ts -t "setPlan 重挂"`
Expected: load 2 次（FAIL）。

- [ ] **Step 3: 实现**

`setPlan` 删掉 `this.clearTextures();`（保留 `setChains` 里的清理，换壁纸仍清）。

`EffectRunner` 加：

```ts
private inflightTextures = new Map<string, Promise<THREE.Texture | null>>();

private resolveTextureSlot(path: string | null): Promise<THREE.Texture | null> {
  if (!path) return Promise.resolve(null);
  const key = `${this.id}:${path}`;
  const cached = this.textures.get(key);
  if (cached !== undefined) return Promise.resolve(cached);
  const existing = this.inflightTextures.get(key);
  if (existing) return existing;
  const p = loadEffectTextureSlot(path, this.id, this.textures, this.load)
    .finally(() => this.inflightTextures.delete(key));
  this.inflightTextures.set(key, p);
  return p;
}
```

`dispose()` 里 `this.inflightTextures.clear()`（Promise 无法取消；晚到的 resolve 由 `loadEffectTextureSlot` 写入已清空的 cache，Task 13 的 disposed 守卫阻止后续使用）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/effect-runner.test.ts`
Expected: PASS（含现有“纹理所有权”用例）。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/effect-runner.ts lib/client/effect-runner.js dist/client.js tests/effect-runner.test.ts
git commit -m "fix(effect): resize 重挂复用纹理槽并做在途去重"
```

---

### Task 13: EffectRunner 释放后停止在途 update

**Files:**
- Modify: `src/client/effect-runner.ts`
- Test: `tests/effect-runner.test.ts`

**Interfaces:**
- `private disposed = false`；`dispose()` 置位；`update()` 在 await 后与每 pass 前检查。

- [ ] **Step 1: 写失败测试**

```ts
it('dispose 后在途 update 不再建材质/渲染', async () => {
  let resolveLoad!: (t: THREE.Texture) => void;
  const load = vi.fn(() => new Promise<THREE.Texture>((r) => { resolveLoad = r; }));
  const { renderer } = createBindRenderer();
  const runner = new EffectRunner(renderer as never, 16, 16, { load });
  const p = pass({ textureSlots: ['materials/a.tex'] });
  const plan = buildEffectPlan([[p]], { baseWidth: 16, baseHeight: 16 });
  runner.setPlan(plan, [[p]], 'w1');
  const update = runner.update(0, new THREE.Texture());
  runner.dispose();
  resolveLoad(new THREE.Texture());
  await expect(update).resolves.toBeNull();
  expect(renderer.render).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/effect-runner.test.ts -t "dispose 后在途 update"`
Expected: update 继续执行/渲染（FAIL）。

- [ ] **Step 3: 实现**

```ts
private disposed = false;

dispose(): void {
  if (this.disposed) return;
  this.disposed = true;
  // ...原释放逻辑
}
```

`update` 开头 `if (this.disposed || this.updateInFlight) return null;`；在每个 `await this.resolveTextureSlot(...)` 后、`getMaterial` 前加 `if (this.disposed) return null;`；每 pass 循环开头同样检查。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/effect-runner.test.ts tests/object-effects.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
npm run build && npm run build:client
git add src/client/effect-runner.ts lib/client/effect-runner.js dist/client.js tests/effect-runner.test.ts
git commit -m "fix(effect): dispose 后中止在途 update"
```

---

### Task 14: 文档、边界记录与最终验证

**Files:**
- Modify: `SECURITY.md`、`AGENT.md` §7.12/§7.36、`docs/technical-notes.md`
- Create: `.agents/notes/implemented/bug-fix/2026-12-07-must-fix-hardening.md`
- Test: 全量门禁

- [ ] **Step 1: 更新边界**

`SECURITY.md` 记录：未配置目录 404、读文件上限、PkgReader 512 MiB/256 MiB、tex 非 LZ4 校验、shader 4 MiB、粒子 32768、GUI host 不淘汰的残余风险（空集合 + 桌面兼容）。
`AGENT.md` §7.12 追加 S2 集合不再淘汰；§7.36 追加 PkgReader/tex 上限；技术笔记同步数值。

- [ ] **Step 2: 写决策笔记**

新建 `.agents/notes/implemented/bug-fix/2026-12-07-must-fix-hardening.md`，记录：选择“大小上限而非流式”、选择“粒子 clamp 阈值”、选择“GUI host 不淘汰 + 空集合保留”的取舍，以及未做的 per-page token/流式。

- [ ] **Step 3: 跑全量门禁**

```bash
npm test
npx tsc -p tsconfig.json --noEmit
node scripts/verify-arch.mjs
cd wasm && cargo test && cd ..
npm run build
npm run build:client
git status --short
```

Expected: 全绿；`git status` 只包含预期文件（含 `lib/`、`dist/client.js`、`dist/static`）。

- [ ] **Step 4: 提交**

```bash
git add SECURITY.md AGENT.md docs/technical-notes.md .agents/notes tests src lib dist
git commit -m "docs: 记录 2026-12-07 加固边界与决策"
```

---

## Self-Review

- **覆盖检查**：审查必须修 1→Task 1；2→Task 2；3→Task 3；4→Task 4；5→Task 5；6→Task 6；7→Task 9+10；8→Task 11；9→Task 7；10→Task 8；11→Task 12；12→Task 13；边界记录→Task 14。
- **占位检查**：每个代码块都是可落地的实现/测试片段；effect-runner 用例复用现有 `pass` / `createBindRenderer` / `buildEffectPlan`。
- **类型一致性**：`readFileLimited`、`createPkgReaderCache`、`plausibleIndexBytes`、`fitParticleCapacity`、`MAX_*` 常量在后续任务中的名称与签名保持一致。
- **风险**：Task 2 保留空集合放行；Task 9 需要 wasm 重建；Task 3 用上限而非流式。三者均在 Task 14 记录。
