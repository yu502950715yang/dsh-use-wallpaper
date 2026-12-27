# 自定义媒体壁纸（本地路径引用）Implementation Plan

> **状态：历史实施计划，功能已实现。** 下面的 `- [ ]` 是编写计划时的原文，不是待办清单；当前用法与边界见[使用手册](../../user-guide.md)，当前实现细节见 [AGENT.md](../../../AGENT.md)。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让用户配置一条本机绝对路径（文件或文件夹），其中的图片/视频作为壁纸出现在壁纸库里，可选中、收藏、轮播、持久化——不复制文件、不联网。

**Architecture:** 新增独立来源模块 `src/host/local-media.ts`（扫描 → `WallpaperInfo` + id→绝对路径映射表）与独立路由前缀 `/wallpapers/local`（`probe` 校验动作 + `<id>/file` 读取动作）。列表由 `list-cache` 把 workshop 扫描结果与自定义扫描结果拼接；client 侧 `resolveBackground` 长出图片原图分支、视频 URL 改由 `WallpaperInfo.fileUrl` 携带。既有 `/wallpapers/media` 一行不改。

**Tech Stack:** TypeScript strict / ESM（import 必须带 `.js`）、Node ≥20（`node:fs` / `node:path` / `node:crypto`）、React 18（面板）、vitest（node 与 jsdom 双环境）。

**Spec:** `docs/superpowers/specs/2026-12-10-custom-media-wallpaper-design.md`

## Global Constraints

- **分层守卫**（`npm run verify:arch`，零容忍）：`src/host/**` 不得依赖 `src/client/**`；`src/client/**` 不得依赖 `src/host/**`；`src/shared/**` 不得依赖 host/client；client/shared 不得 import `node:*`；host 不得 import three/react；`src/**` 不得依赖 `lib/`、`dist/`、`tests/`、`e2e/`、`research/`。
- **路由常量只改 `src/shared/routes.ts`**：`src/host/**` 与 `src/client/**` 里出现裸 `/wallpapers/` 字面量会被 `tests/route-contract.test.ts` 判红（注释行除外）。
- **路由常量与注册必须同批落地**：`tests/route-contract.test.ts` 断言「host 注册路径集合 == `WALLPAPER_ROUTE_PATHS`」。
- **测试基线**：`npm test` 的失败集合必须与 `scripts/known-failures.json` 一致，判据是「没有新增失败」，不是「全绿」。
- **未配置 `customMediaPath` 时行为必须与改动前一致**（`''` 是默认值，所有新逻辑在空串下短路）。
- **注释中文、一行说清是什么/为什么**；提交信息标题一行 + 正文最多 3 行。
- 所有 import 路径带 `.js` 后缀（ESM）。

## File Structure

| 文件 | 责任 |
|---|---|
| `src/shared/types.ts`（改） | `WallpaperInfo` 加 `source?` / `fileUrl?`；新增 `LocalMediaProbe` 联合类型 |
| `src/shared/routes.ts`（改） | `WALLPAPER_ROUTES.local` + `localMediaFileUrl` / `localMediaProbeUrl` |
| `src/host/local-media.ts`（新） | 扩展名白名单、扫描、id 生成、id→路径索引、probe |
| `src/host/settings.ts`（改） | `customMediaPath` schema 字段 |
| `src/host/index.ts`（改） | config/state 透出 `customMediaPath` |
| `src/host/routes.ts`（改） | state 类型、`/wallpapers/local` prefix 路由、`MIME['.avif']` |
| `src/host/list-cache.ts`（改） | 缓存键与 mtime 签名纳入自定义路径；列表拼接 |
| `src/client/types.ts` / `src/client/settings.ts`（改） | `ClientSettings.customMediaPath` + 默认值 |
| `src/client/background-layer.ts`（改） | `resolveBackground` 图片原图分支 / 视频 URL 来源 |
| `src/client/index.ts`（改） | `videoWallpaperId` 正则兼容 `/local/` |
| `src/client/settings-section.tsx`（改） | 路径输入、校验按钮、本地标、视频占位文案 |
| `src/client/styles.ts`（改） | 新增两条 CSS 规则（追加到文件末尾） |
| `tests/local-media.test.ts`（新） | 扫描/索引/probe 单测 |
| `tests/list-cache.test.ts`（改） | 双来源缓存 |
| `tests/routes.test.ts`（改） | 新路由行为 |
| `tests/security-sandbox.test.ts`（改） | 新路由安全边界 |
| `tests/background-layer.test.ts`（改） | `resolveBackground` 新分支 |
| `tests/dom/settings-section.dom.test.tsx`（改） | 面板交互 |
| `tests/client-settings.test.ts`（改） | 默认值快照 |
| `README.md` / `AGENT.md` / `CHANGELOG.md`（改） | 隐私表、模块清单、硬约束、版本条目 |
| `.agents/notes/implemented/feature/2026-12-10-custom-media-wallpaper.md`（新） | 决策笔记 |

---

### Task 1: 共享契约与设置字段贯通

把两个新字段和配置项铺到全链路，但不碰路由常量（避免 `route-contract` 出现中间红灯）。

**Files:**
- Modify: `src/shared/types.ts:21-35`（`WallpaperInfo` 之后追加 `LocalMediaProbe`）
- Modify: `src/client/types.ts:14-18`
- Modify: `src/client/settings.ts:16-17`
- Modify: `src/host/settings.ts:5-11`
- Modify: `src/host/index.ts:18-33`
- Modify: `src/host/routes.ts:24-25`
- Test: `tests/client-settings.test.ts:1-20`
- Test: `tests/dom/settings-section.dom.test.tsx:40-71`

**Interfaces:**
- Consumes: 无
- Produces: `WallpaperInfo.source?: 'custom'`、`WallpaperInfo.fileUrl?: string`、`LocalMediaProbe`（3 个联合成员：目录 / 单文件 / 失败）、`ClientSettings.customMediaPath: string`、`WallpaperRuntimeState.customMediaPath: string`

- [ ] **Step 1: 写失败测试（默认值与类型契约）**

在 `tests/client-settings.test.ts` 的 `FULL_DEFAULTS` 里加 `customMediaPath: ''`（紧跟 `weAssetsDir`），并在文件末尾追加：

```ts
describe('customMediaPath 默认值', () => {
  it('无远端设置时默认空串（= 未配置，行为与加此功能前一致）', async () => {
    expect((await readClientSettings()).customMediaPath).toBe('');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run tests/client-settings.test.ts`
Expected: FAIL —— `customMediaPath` 为 `undefined`（`expect(undefined).toBe('')` 不通过）；`tsc` 侧会报 `FULL_DEFAULTS` 缺字段之前先跑运行时。

- [ ] **Step 3: 实现类型与默认值**

`src/shared/types.ts` 在 `WallpaperInfo` 定义之后追加：

```ts
/**
 * 自定义媒体路径校验结果（`/wallpapers/local/probe`）。只回数量与结论，不回文件名——
 * 面板只需知道「这么配行不行」，不把用户目录清单送进浏览器。
 */
export type LocalMediaProbe =
  | { ok: true; isDir: true; imageCount: number; videoCount: number; total: number }
  | { ok: true; isDir: false; kind: 'image' | 'video'; ext: string }
  | { ok: false; error: 'not-absolute' | 'not-found' | 'empty' };
```

`src/shared/types.ts` 的 `WallpaperInfo` 内（`previewUrl` 之后）追加：

```ts
  /** 来源：缺省 = Steam workshop（既有行为）；'custom' = 用户指定的本地路径。 */
  source?: 'custom';
  /** 媒体文件播放 URL。缺省时 client 仍按 id 拼 /media/<id>/file（既有行为不变）。 */
  fileUrl?: string;
```

`src/client/types.ts` 的 `ClientSettings`（`weAssetsDir` 之后）追加：

```ts
  /** 自定义媒体路径（文件或文件夹的绝对路径）；空串 = 未配置。 */
  customMediaPath: string;
```

`src/client/settings.ts` 的 `DEFAULTS` 首行改为：

```ts
  selectedWallpaperId: '', wallpaperDir: '', weAssetsDir: '', customMediaPath: '',
```

`src/host/settings.ts` 的 `WallpaperSettingsSchema`（`weAssetsDir` 之后）追加：

```ts
  // 自定义媒体路径（本地图片/视频，不复制文件）：文件或文件夹的绝对路径；'' = 未配置。
  customMediaPath: z.string().default(''),
```

`src/host/index.ts` 的 `WallpaperEngineConfig` 追加：

```ts
  customMediaPath?: string;
```

同文件 `WallpaperRuntimeState` 追加：

```ts
  customMediaPath: string;
```

同文件 `state` 对象（`weAssetsDir` getter 之后）追加：

```ts
    get customMediaPath() { return configValue(config).customMediaPath || ''; },
```

`src/host/routes.ts` 的 `state` 类型改为：

```ts
  state?: { wallpaperDir: string; weAssetsDir: string; bootAnimationLocalPath?: string; customMediaPath?: string };
```

- [ ] **Step 4: 同步面板测试的完整设置快照**

`tests/dom/settings-section.dom.test.tsx` 的 `BASE_SETTINGS`（第 40-71 行那个对象）在 `weAssetsDir` 后加一行 `customMediaPath: '',`。

- [ ] **Step 5: 运行测试与类型检查**

Run: `npx vitest run tests/client-settings.test.ts tests/dom/settings-section.dom.test.tsx && npm run typecheck:tests`
Expected: PASS；typecheck 无新增错误。

- [ ] **Step 6: 提交**

```bash
git add src/shared/types.ts src/client/types.ts src/client/settings.ts src/host/settings.ts src/host/index.ts src/host/routes.ts tests/client-settings.test.ts tests/dom/settings-section.dom.test.tsx
git commit -m "feat(settings): 自定义媒体路径字段贯通 host/client"
```

---

### Task 2: 本地媒体扫描 + `/wallpapers/local` 校验动作

本任务同时落地路由常量与注册，保证 `route-contract` 从第一步起就是绿的。文件读取动作留给 Task 3，此时 `<id>/file` 返回 404（合法增量，不是占位）。

**Files:**
- Create: `src/host/local-media.ts`
- Modify: `src/shared/routes.ts:6-25`、`:53-60`
- Modify: `src/host/routes.ts:89-118`（MIME 补 `.avif`）、`:16`（import）、`:455-530` 附近（注册路由）
- Test: `tests/local-media.test.ts`（新）
- Test: `tests/routes.test.ts`（扩）

**Interfaces:**
- Consumes: `LocalMediaProbe`、`WallpaperInfo`（Task 1）
- Produces:
  - `scanLocalMedia(customPath: string): WallpaperInfo[]`
  - `probeLocalMedia(customPath: string): LocalMediaProbe`
  - `createLocalMediaIndex(): { scan(customPath: string): WallpaperInfo[]; resolve(customPath: string, id: string): string | null }`
  - `MEDIA_EXT_KIND: Readonly<Record<string, 'image' | 'video'>>`
  - `localMediaFileUrl(id: string): string`、`localMediaProbeUrl(path: string): string`

- [ ] **Step 1: 写扫描与 probe 的失败测试**

新建 `tests/local-media.test.ts`：

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MEDIA_EXT_KIND, createLocalMediaIndex, probeLocalMedia, scanLocalMedia,
} from '../src/host/local-media.js';

// 本地媒体扫描：只扫一层、白名单过滤、id = 规范化路径哈希、probe 只回数量与结论。

const FIXED = new Date('2026-01-02T03:04:05.000Z');
let roots: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wp-local-media-'));
  roots.push(dir);
  return dir;
}
function touch(path: string): void {
  try { utimesSync(path, FIXED, FIXED); } catch { /* 已删除 */ }
}
function write(dir: string, name: string, body = 'x'): string {
  const p = join(dir, name);
  writeFileSync(p, body);
  return p;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('scanLocalMedia', () => {
  it('文件夹只扫一层：子目录里的文件不算，白名单外的扩展名跳过', () => {
    const dir = makeDir();
    write(dir, 'b.jpg');
    write(dir, 'a.mp4');
    write(dir, 'note.txt');
    write(dir, 'movie.mkv');
    mkdirSync(join(dir, 'sub'));
    write(join(dir, 'sub'), 'deep.png');
    const list = scanLocalMedia(dir);
    expect(list.map((w) => w.title)).toEqual(['a', 'b']);
    expect(list.map((w) => w.type)).toEqual(['video', 'image']);
  });

  it('扩展名大小写不敏感', () => {
    const dir = makeDir();
    write(dir, 'UPPER.JPG');
    write(dir, 'CLIP.MP4');
    const list = scanLocalMedia(dir);
    expect(list.map((w) => w.type).sort()).toEqual(['image', 'video']);
  });

  it('单文件路径 → 一个条目', () => {
    const dir = makeDir();
    const file = write(dir, 'one.png');
    const list = scanLocalMedia(file);
    expect(list).toHaveLength(1);
    expect(list[0]!.type).toBe('image');
  });

  it('自定义条目字段：source/fileUrl/previewUrl/hasScene', () => {
    const dir = makeDir();
    write(dir, 'pic.png');
    write(dir, 'clip.mp4');
    const [img, vid] = scanLocalMedia(dir);
    expect(img).toMatchObject({ source: 'custom', type: 'image', hasScene: false, hasPreviewGif: false });
    expect(img!.fileUrl).toBe(`/wallpapers/local/${img!.id}/file`);
    expect(img!.previewUrl).toBe(img!.fileUrl); // 图片原图直接当预览
    expect(vid!.previewUrl).toBe('');            // 视频没有封面
  });

  it('非 mp4 视频不探测音轨（hasAudio 缺席）', () => {
    const dir = makeDir();
    write(dir, 'clip.webm');
    expect('hasAudio' in scanLocalMedia(dir)[0]!).toBe(false);
  });

  it('路径不存在 / 相对路径 / 空串 → 空数组，不抛', () => {
    expect(scanLocalMedia('')).toEqual([]);
    expect(scanLocalMedia('relative/dir')).toEqual([]);
    expect(scanLocalMedia(join(makeDir(), 'nope'))).toEqual([]);
  });

  it('id 稳定：同路径两次扫描一致；尾斜杠与大小写差异归一', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    const first = scanLocalMedia(dir)[0]!.id;
    expect(scanLocalMedia(dir)[0]!.id).toBe(first);
    expect(first.startsWith('local-')).toBe(true);
    expect(first).toMatch(/^[A-Za-z0-9._-]+$/); // isSafeToken 契约
  });

  it('中文与空格文件名 → 标题保留原文', () => {
    const dir = makeDir();
    write(dir, '风景 01.jpg');
    expect(scanLocalMedia(dir)[0]!.title).toBe('风景 01');
  });
});

describe('probeLocalMedia', () => {
  it('文件夹：回图片/视频数量', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    write(dir, 'b.webp');
    write(dir, 'c.mp4');
    expect(probeLocalMedia(dir)).toEqual({ ok: true, isDir: true, imageCount: 2, videoCount: 1, total: 3 });
  });

  it('单文件：回 kind 与 ext（小写）', () => {
    const dir = makeDir();
    const file = write(dir, 'CLIP.MP4');
    expect(probeLocalMedia(file)).toEqual({ ok: true, isDir: false, kind: 'video', ext: '.mp4' });
  });

  it('相对路径 / 不存在 / 空目录分别回 not-absolute / not-found / empty', () => {
    expect(probeLocalMedia('tmp/x')).toEqual({ ok: false, error: 'not-absolute' });
    expect(probeLocalMedia(join(makeDir(), 'nope'))).toEqual({ ok: false, error: 'not-found' });
    expect(probeLocalMedia(makeDir())).toEqual({ ok: false, error: 'empty' });
  });

  it('白名单外的单文件算 empty', () => {
    const dir = makeDir();
    const file = write(dir, 'a.txt');
    expect(probeLocalMedia(file)).toEqual({ ok: false, error: 'empty' });
  });
});

describe('createLocalMediaIndex', () => {
  it('resolve 能按 id 取回绝对路径；未知 id 回 null', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    const index = createLocalMediaIndex();
    const info = index.scan(dir)[0]!;
    expect(index.resolve(dir, info.id)).toBe(join(dir, 'a.png'));
    expect(index.resolve(dir, 'local-deadbeef0000')).toBeNull();
  });

  it('目录 mtime 变化后重建映射（新增文件可被解析）', () => {
    const dir = makeDir();
    write(dir, 'a.png');
    const index = createLocalMediaIndex();
    const before = index.scan(dir)[0]!.id;
    index.resolve(dir, before);
    write(dir, 'b.png');
    touch(dir);
    const list = index.scan(dir);
    expect(list).toHaveLength(2);
    for (const item of list) expect(index.resolve(dir, item.id)).not.toBeNull();
  });

  it('未配置路径时 resolve 恒 null', () => {
    expect(createLocalMediaIndex().resolve('', 'local-x')).toBeNull();
  });
});

describe('MEDIA_EXT_KIND', () => {
  it('只收浏览器能解的扩展名，且不含 svg / mkv / avi', () => {
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.mp4', '.webm', '.mov', '.m4v', '.ogv']) {
      expect(MEDIA_EXT_KIND[ext]).toBeTruthy();
    }
    for (const ext of ['.svg', '.mkv', '.avi', '.bmp', '.txt']) {
      expect(MEDIA_EXT_KIND[ext]).toBeUndefined();
    }
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run tests/local-media.test.ts`
Expected: FAIL —— `Cannot find module '../src/host/local-media.js'`。

- [ ] **Step 3: 实现 `src/host/local-media.ts`**

```ts
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import type { LocalMediaProbe, WallpaperInfo } from '../shared/types.js';
import { localMediaFileUrl } from '../shared/routes.js';
import { probeMp4HasAudio } from './mp4-audio-probe.js';

// 本地媒体来源（只引用、不复制）：扫描用户指定的一条绝对路径（文件或文件夹，只扫一层），
// 产出与 workshop 壁纸同构的 WallpaperInfo；id = 规范化路径哈希，路由只按 id 查映射表。

/** 扩展名白名单 → 壁纸类型。必须与 routes.ts 的 MIME 表对齐，否则浏览器拿到 octet-stream 不渲染。 */
export const MEDIA_EXT_KIND: Readonly<Record<string, 'image' | 'video'>> = {
  '.jpg': 'image', '.jpeg': 'image', '.png': 'image', '.webp': 'image', '.gif': 'image', '.avif': 'image',
  '.mp4': 'video', '.webm': 'video', '.mov': 'video', '.m4v': 'video', '.ogv': 'video',
};

interface LocalMediaEntry { info: WallpaperInfo; absPath: string }

/** Windows 大小写不敏感：id 哈希用规范化（小写）路径，文件访问仍用原始大小写。 */
function idOf(absPath: string): string {
  const key = process.platform === 'win32' ? resolve(absPath).toLowerCase() : resolve(absPath);
  return 'local-' + createHash('sha1').update(key).digest('hex').slice(0, 12);
}

function entryOf(absPath: string): LocalMediaEntry | null {
  const file = basename(absPath);
  const ext = extname(file).toLowerCase();
  const kind = MEDIA_EXT_KIND[ext];
  if (!kind) return null;
  const id = idOf(absPath);
  const fileUrl = localMediaFileUrl(id);
  const info: WallpaperInfo = {
    id,
    title: file.slice(0, file.length - ext.length),
    type: kind,
    file,
    source: 'custom',
    fileUrl,
    previewUrl: kind === 'image' ? fileUrl : '',
    hasPreviewGif: false,
    hasScene: false,
  };
  // 音轨探测只对 mp4 有意义（其它容器不解析）；undefined = 未知，与既有行为一致。
  if (kind === 'video' && ext === '.mp4') {
    const hasAudio = probeMp4HasAudio(absPath);
    if (hasAudio !== null) info.hasAudio = hasAudio;
  }
  return { info, absPath };
}

function scanEntries(customPath: string): LocalMediaEntry[] {
  const raw = String(customPath ?? '').trim();
  if (!raw || !isAbsolute(raw)) return [];
  let stats;
  try { stats = statSync(raw); } catch { return []; }
  const abs = resolve(raw);
  if (stats.isFile()) {
    const entry = entryOf(abs);
    return entry ? [entry] : [];
  }
  if (!stats.isDirectory()) return [];
  let names: string[];
  try {
    names = readdirSync(abs, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => d.name)
      // readdir 顺序因平台而异；不定序会让列表与轮播随机跳动。
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const out: LocalMediaEntry[] = [];
  for (const name of names) {
    const entry = entryOf(join(abs, name));
    if (entry) out.push(entry);
  }
  return out;
}

/** 扫描一条路径（文件或文件夹）为壁纸条目；不可读/未配置/相对路径一律空数组。 */
export function scanLocalMedia(customPath: string): WallpaperInfo[] {
  return scanEntries(customPath).map((e) => e.info);
}

/** 路径校验：只回数量与结论，不回文件名。 */
export function probeLocalMedia(customPath: string): LocalMediaProbe {
  const raw = String(customPath ?? '').trim();
  if (!raw || !isAbsolute(raw)) return { ok: false, error: 'not-absolute' };
  let stats;
  try { stats = statSync(raw); } catch { return { ok: false, error: 'not-found' }; }
  const abs = resolve(raw);
  if (stats.isFile()) {
    const file = basename(abs);
    const ext = extname(file).toLowerCase();
    const kind = MEDIA_EXT_KIND[ext];
    if (!kind) return { ok: false, error: 'empty' };
    return { ok: true, isDir: false, kind, ext };
  }
  if (!stats.isDirectory()) return { ok: false, error: 'not-found' };
  const list = scanLocalMedia(abs);
  if (list.length === 0) return { ok: false, error: 'empty' };
  return {
    ok: true, isDir: true,
    imageCount: list.filter((w) => w.type === 'image').length,
    videoCount: list.filter((w) => w.type === 'video').length,
    total: list.length,
  };
}

export interface LocalMediaIndex {
  scan(customPath: string): WallpaperInfo[];
  /** id → 绝对路径；未配置/未知 id 回 null。映射按路径 mtime 缓存。 */
  resolve(customPath: string, id: string): string | null;
}

/** id → 路径映射表：/local/<id>/file 的唯一路径来源（请求里的路径参数一概不收）。 */
export function createLocalMediaIndex(): LocalMediaIndex {
  let cached: { key: string; byId: Map<string, string> } | null = null;
  function build(customPath: string): Map<string, string> {
    const raw = String(customPath ?? '').trim();
    let key = `${raw}\u0000missing`;
    try { key = `${raw}\u0000${statSync(raw).mtimeMs}`; } catch { /* 缺失/不可读保持 missing */ }
    if (cached && cached.key === key) return cached.byId;
    const byId = new Map<string, string>();
    for (const entry of scanEntries(raw)) byId.set(entry.info.id, entry.absPath);
    cached = { key, byId };
    return byId;
  }
  return {
    scan: (customPath) => scanLocalMedia(customPath),
    resolve: (customPath, id) => build(customPath).get(id) ?? null,
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run tests/local-media.test.ts`
Expected: PASS（全部用例）。

- [ ] **Step 5: 加路由常量与 URL 构造器**

`src/shared/routes.ts` 的 `WALLPAPER_ROUTES` 里 `media` 之后加：

```ts
  /** prefix（自定义媒体：probe 校验 + <id>/file 读取） */
  local: `${WALLPAPER_PREFIX}/local`,
```

同文件 `mediaPreviewUrl` 之后加：

```ts
/** 自定义媒体文件（prefix /local/<id>/file）。 */
export function localMediaFileUrl(id: string): string {
  return `${WALLPAPER_ROUTES.local}/${enc(id)}/file`;
}

/** 自定义媒体路径校验（prefix /local 内的 probe 动作，只回环）。 */
export function localMediaProbeUrl(path: string): string {
  return `${WALLPAPER_ROUTES.local}/probe?path=${enc(path)}`;
}
```

- [ ] **Step 6: 写路由的失败测试**

在 `tests/routes.test.ts` 末尾追加。该文件**没有 `makeReq`**：请求对象用内联 `{ url }` 或已有的 `makeBodyReq(url, { headers })`；路由 key 是 `kind + ' ' + path`（该文件的 `makeCtx` 这样登记）。

```ts
describe('/wallpapers/local/probe', () => {
  // probe 只回环：isLoopbackRequest 同时要求 socket.remoteAddress 与 headers.host 都是回环，
  // 只给 { url } 会被判 403（不是 400），所以这里必须把两者补上。
  function loopbackReq(url: string) {
    return { url, socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:58769' } };
  }

  it('目录回图片/视频数量', async () => {
    const mediaDir = mkdtempSync(join(tmpdir(), 'wp-probe-'));
    writeFileSync(join(mediaDir, 'a.png'), 'x');
    writeFileSync(join(mediaDir, 'b.mp4'), 'x');
    registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir });
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeRes();
    await handler(loopbackReq(`/wallpapers/local/probe?path=${encodeURIComponent(mediaDir)}`), res);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(String(res.body))).toEqual({ ok: true, isDir: true, imageCount: 1, videoCount: 1, total: 2 });
    rmSync(mediaDir, { recursive: true, force: true });
  });

  it('相对路径 → 400 not-absolute', async () => {
    registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir });
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeRes();
    await handler(loopbackReq('/wallpapers/local/probe?path=tmp/x'), res);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(String(res.body))).toEqual({ ok: false, error: 'not-absolute' });
  });

  it('不带 path → 400 not-absolute（不抛）', async () => {
    registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir });
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeRes();
    await handler(loopbackReq('/wallpapers/local/probe'), res);
    expect(res.statusCode).toBe(400);
  });

  it('未实现的动作回 404', async () => {
    registerWallpaperRoutes(makeCtx(), { wallpaperDir: dir });
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeRes();
    await handler(loopbackReq('/wallpapers/local/unknown/thing'), res);
    expect(res.statusCode).toBe(404);
  });
});
```

- [ ] **Step 7: 运行路由测试确认失败**

Run: `npx vitest run tests/routes.test.ts -t 'wallpapers/local/probe'`
Expected: FAIL —— `routes.get('prefix /wallpapers/local')` 为 `undefined`。

- [ ] **Step 8: 实现路由（MIME + prefix 注册）**

`src/host/routes.ts` 顶部 import 追加：

```ts
import { createLocalMediaIndex, probeLocalMedia } from './local-media.js';
```

`MIME` 表 `.webp` 之后加一行：

```ts
  '.avif': 'image/avif',
```

在 `registerWallpaperRoutes` 里 `server.register({ kind: 'exact', path: WALLPAPER_ROUTES.list, ... })` **之前**插入：

```ts
    // 自定义媒体（只引用本地路径，不复制文件）。两条动作共用同一 prefix：
    // probe = 设置面板的「校验路径」（只回环），<id>/file = 按映射表读文件（见后）。
    // 独立路径 /wallpapers/local-probe 会被本 prefix 抢先匹配，故走段内的 probe 动作。
    const localMedia = createLocalMediaIndex();
    server.register({
      kind: 'prefix', path: WALLPAPER_ROUTES.local,
      handler: (req: any, res: any) => {
        const { segs, search } = parseUrl(req);
        if (segs.length < 3) return json(res, 404, { error: 'bad path' });
        if (segs[2] === 'probe') {
          if (!isLoopbackRequest(req)) return json(res, 403, { error: 'loopback only' });
          const probe = probeLocalMedia(search.get('path') ?? '');
          return json(res, probe.ok ? 200 : 400, probe);
        }
        json(res, 404, { error: 'no such action' });
      },
    });
```

- [ ] **Step 9: 运行测试确认通过（含路由契约）**

Run: `npx vitest run tests/routes.test.ts tests/local-media.test.ts tests/route-contract.test.ts`
Expected: PASS。若 `route-contract` 红，说明常量与注册路径不一致，回到 Step 5/8 对齐。

- [ ] **Step 10: 提交**

```bash
git add src/host/local-media.ts src/shared/routes.ts src/host/routes.ts tests/local-media.test.ts tests/routes.test.ts
git commit -m "feat(local-media): 本地路径扫描与 /wallpapers/local 校验动作"
```

---

### Task 3: 本地媒体文件读取动作

**Files:**
- Modify: `src/host/routes.ts`（Task 2 注册的 prefix handler 内，`probe` 分支之后）
- Test: `tests/routes.test.ts`（扩）
- Test: `tests/security-sandbox.test.ts`（扩）

**Interfaces:**
- Consumes: `createLocalMediaIndex().resolve(customPath, id)`、`sendSceneAsset`、`isSafeToken`、`opts.state.customMediaPath`
- Produces: `GET /wallpapers/local/<id>/file` → 200/206/HEAD/404/400

- [ ] **Step 1: 写失败测试**

`tests/routes.test.ts` 顶部 import 追加 `scanLocalMedia`：

```ts
import { scanLocalMedia } from '../src/host/local-media.js';
```

同文件末尾追加（`makeBodyReq` 已存在，带 `headers` / `method`；自定义路径经 **`state`** 注入，因为 `wallpaperDir` 的静态参数不带它）：

```ts
describe('/wallpapers/local/<id>/file', () => {
  // 每个用例单独注册：自定义路径来自 state.customMediaPath（静态 wallpaperDir 参数没有这个字段）。
  function mountWithMedia(mediaPath: string): void {
    registerWallpaperRoutes(makeCtx(), {
      state: { wallpaperDir: '', weAssetsDir: '', customMediaPath: mediaPath },
    } as any);
  }
  function withMedia(): { dir: string; id: string } {
    const mediaDir = mkdtempSync(join(tmpdir(), 'wp-local-file-'));
    writeFileSync(join(mediaDir, 'clip.gif'), 'GIFDATA');
    const list = scanLocalMedia(mediaDir);
    return { dir: mediaDir, id: list[0]!.id };
  }

  it('命中返回字节与 no-store', async () => {
    const { dir: mediaDir, id } = withMedia();
    mountWithMedia(mediaDir);
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeStreamRes();
    const done = res.done;
    await handler(makeBodyReq(`/wallpapers/local/${id}/file`), res);
    await done;
    expect(res.statusCode).toBe(200);
    expect(String(res.body)).toBe('GIFDATA');
    // sendSceneAsset 的头部 key 是原样大写（makeStreamRes 用 Object.assign 保留大小写）
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.headers['Content-Type']).toBe('image/gif');
    rmSync(mediaDir, { recursive: true, force: true });
  });

  it('Range 请求回 206 + Content-Range', async () => {
    const { dir: mediaDir, id } = withMedia();
    mountWithMedia(mediaDir);
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeStreamRes();
    const done = res.done;
    await handler(makeBodyReq(`/wallpapers/local/${id}/file`, { headers: { range: 'bytes=0-2' } }), res);
    await done;
    expect(res.statusCode).toBe(206);
    expect(res.headers['Content-Range']).toBe('bytes 0-2/7');
    expect(String(res.body)).toBe('GIF');
    rmSync(mediaDir, { recursive: true, force: true });
  });

  it('HEAD 只回头不回体', async () => {
    const { dir: mediaDir, id } = withMedia();
    mountWithMedia(mediaDir);
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeStreamRes();
    const done = res.done;
    await handler(makeBodyReq(`/wallpapers/local/${id}/file`, { method: 'HEAD' }), res);
    await done;
    expect(res.statusCode).toBe(200);
    expect(String(res.body)).toBe('');
    rmSync(mediaDir, { recursive: true, force: true });
  });

  it('未配置路径 / 未知 id → 404', async () => {
    mountWithMedia('');
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeRes();
    await handler({ url: '/wallpapers/local/local-aaaaaaaaaaaa/file' }, res);
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(String(res.body))).toEqual({ error: 'not found' });
  });

  it('id 含 .. → 400（isSafeToken 拦截）', async () => {
    mountWithMedia('');
    const handler = routes.get('prefix /wallpapers/local')!;
    const res = makeRes();
    await handler({ url: '/wallpapers/local/..%2F..%2Fetc/file' }, res);
    expect(res.statusCode).toBe(400);
  });
});
```

`tests/security-sandbox.test.ts` 末尾追加。**注意该文件的路由 key 是纯 path**（它的 `makeCtx` 用 `routes.set(route.path, ...)`，不拼 kind），且 `makeReq(url, headers, remoteAddress)` 已存在：

```ts
describe('本地媒体路由的安全边界（S1 同款）', () => {
  function registerLocal(customMediaPath: string): void {
    routes = new Map();
    registerWallpaperRoutes(makeCtx(), {
      staticDir: join(dir, 'static'),
      state: { wallpaperDir: dir, weAssetsDir: '', customMediaPath },
    });
  }

  it('probe 非回环来源 → 403', async () => {
    registerLocal('');
    const res = makeRes();
    await routes.get('/wallpapers/local')!(
      makeReq('/wallpapers/local/probe?path=' + encodeURIComponent(dir), {}, '192.168.1.9'), res,
    );
    expect(res.statusCode).toBe(403);
  });

  it('file 动作忽略 ?path=：只按 id 查映射表', async () => {
    registerLocal(''); // 未配置自定义路径
    const res = makeRes();
    await routes.get('/wallpapers/local')!(
      makeReq('/wallpapers/local/local-aaaaaaaaaaaa/file?path=' + encodeURIComponent(dir)), res,
    );
    // 即使 query 给了真实存在的目录，也不存在「按路径读文件」的通路
    expect(res.statusCode).toBe(404);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/routes.test.ts tests/security-sandbox.test.ts -t 'local'`
Expected: FAIL —— `/local/<id>/file` 目前回 404 `no such action`。

- [ ] **Step 3: 实现 file 分支**

`src/host/routes.ts` 的 prefix handler，把末尾的 `json(res, 404, { error: 'no such action' })` 替换为：

```ts
        if (segs.length >= 4 && segs[3] === 'file') {
          const id = segs[2];
          if (!isSafeToken(id)) return json(res, 400, { error: 'bad id' });
          // 路径只来自扫描映射表：请求里的任何 path 参数都不参与（同 boot 本地视频的 S1 加固）。
          const filePath = localMedia.resolve(opts.state?.customMediaPath ?? '', id);
          if (!filePath) return json(res, 404, { error: 'not found' });
          let size = 0;
          try { size = statSync(filePath).size; } catch { return json(res, 404, { error: 'not found' }); }
          // 复用场景素材管线：<video> 拖动进度条依赖 Range/206/HEAD；no-store 让替换同名文件立刻生效。
          return sendSceneAsset(req, res, basename(filePath), {
            size,
            readAll: () => readFileSync(filePath),
            openRange: (start, end) => createReadStream(filePath, { start, end }),
          }, opts.streamAssetBytes ?? STREAM_ASSET_BYTES);
        }
        json(res, 404, { error: 'no such action' });
```

确认 `src/host/routes.ts` 顶部已 import `statSync` / `readFileSync` / `createReadStream` / `basename`（既有文件已在用，无需新增）。

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/routes.test.ts tests/security-sandbox.test.ts tests/route-contract.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/host/routes.ts tests/routes.test.ts tests/security-sandbox.test.ts
git commit -m "feat(local-media): 按 id 映射表读取本地媒体文件"
```

---

### Task 4: 列表合并与缓存键

**Files:**
- Modify: `src/host/list-cache.ts:12-55`
- Modify: `src/host/routes.ts`（list handler 传自定义路径）
- Test: `tests/list-cache.test.ts`（扩）

**Interfaces:**
- Consumes: `scanLocalMedia`（Task 2）
- Produces: `WallpaperListGetOptions.customMediaPath?: string`；`get()` 返回的 `list` 中自定义条目追加在 workshop 条目之后

- [ ] **Step 1: 写失败测试**

`tests/list-cache.test.ts` 追加：

```ts
describe('自定义媒体来源（customMediaPath）', () => {
  function makeMediaDir(files: string[]): string {
    const dir = mkdtempSync(join(tmpdir(), 'wp-media-src-'));
    roots.push(dir);
    for (const name of files) writeFileSync(join(dir, name), 'x');
    return dir;
  }

  it('自定义条目追加在 workshop 之后', async () => {
    const root = makeRoot();
    makeWallpaper(root, '1', 'WE 壁纸');
    touchDir(root, FIXED);
    const media = makeMediaDir(['a.png']);
    const cache = createWallpaperListCache();
    const { list } = await cache.get(root, { customMediaPath: media });
    expect(list.map((w) => w.title)).toEqual(['WE 壁纸', 'a']);
    expect(list[1]!.source).toBe('custom');
  });

  it('未配置自定义路径时列表与不带该参数完全一致', async () => {
    const root = makeRoot();
    makeWallpaper(root, '1', 'WE 壁纸');
    touchDir(root, FIXED);
    const cache = createWallpaperListCache();
    const a = await cache.get(root);
    const b = await cache.get(root, { customMediaPath: '' });
    expect(b.list).toEqual(a.list);
    expect(b.etag).toBe(a.etag);
  });

  it('workshop 目录不变、自定义目录 mtime 变化 → 必须重扫', async () => {
    const root = makeRoot();
    makeWallpaper(root, '1', 'WE 壁纸');
    touchDir(root, FIXED);
    const media = makeMediaDir(['a.png']);
    const cache = createWallpaperListCache();
    await cache.get(root, { customMediaPath: media });
    writeFileSync(join(media, 'b.png'), 'x');
    utimesSync(media, LATER, LATER);
    const second = await cache.get(root, { customMediaPath: media });
    expect(second.list.map((w) => w.title)).toEqual(['WE 壁纸', 'a', 'b']);
  });

  it('换成另一个自定义路径 → 不命中上一个的缓存', async () => {
    const root = makeRoot();
    makeWallpaper(root, '1', 'WE 壁纸');
    touchDir(root, FIXED);
    const mediaA = makeMediaDir(['a.png']);
    const mediaB = makeMediaDir(['b.png']);
    touchDir(mediaA, FIXED);
    touchDir(mediaB, FIXED); // 两个目录 mtime 相同：只能靠缓存键区分
    const cache = createWallpaperListCache();
    await cache.get(root, { customMediaPath: mediaA });
    const second = await cache.get(root, { customMediaPath: mediaB });
    expect(second.list.map((w) => w.title)).toEqual(['WE 壁纸', 'b']);
  });

  it('ETag 随自定义内容变化', async () => {
    const root = makeRoot();
    makeWallpaper(root, '1', 'WE 壁纸');
    touchDir(root, FIXED);
    const media = makeMediaDir(['a.png']);
    const cache = createWallpaperListCache();
    const first = await cache.get(root, { customMediaPath: media });
    writeFileSync(join(media, 'b.png'), 'x');
    const second = await cache.get(root, { customMediaPath: media, refresh: true });
    expect(second.etag).not.toBe(first.etag);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/list-cache.test.ts`
Expected: FAIL —— `customMediaPath` 未生效，自定义条目不出现在列表里。

- [ ] **Step 3: 实现**

`src/host/list-cache.ts`：

```ts
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { scanWallpapers } from './scanner.js';
import { scanLocalMedia } from './local-media.js';
import type { WallpaperInfo } from '../shared/types.js';

export interface WallpaperListResult {
  list: WallpaperInfo[];
  etag: string;
}

export interface WallpaperListGetOptions {
  /** 强制重扫（「刷新」按钮用） */
  refresh?: boolean;
  /** 自定义媒体路径（文件或文件夹）；未配置传 '' / undefined。 */
  customMediaPath?: string;
}

export interface WallpaperListCache {
  get(dir: string, opts?: WallpaperListGetOptions): Promise<WallpaperListResult>;
}

const CACHE_MAX = 4;
const EMPTY_ETAG = 'W/"0-0"';

/** 内容指纹 etag：refresh 改了内容而 mtime 不变时也必须变，否则旧 If-None-Match 会被误判 304。 */
function etagOf(list: WallpaperInfo[]): string {
  const hash = createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 12);
  return `W/"${list.length}-${hash}"`;
}

// 两个来源的 mtime 组成签名：任一根目录变化都要重扫（只看 workshop 会漏掉自定义文件夹的增删）。
function stampOf(dir: string, customMediaPath: string): string {
  const mtime = (p: string): string => {
    if (!p) return '0';
    try { return String(statSync(p).mtimeMs); } catch { return '0'; }
  };
  return `${mtime(dir)}|${mtime(customMediaPath)}`;
}

export function createWallpaperListCache(): WallpaperListCache {
  const cache = new Map<string, { stamp: string; list: WallpaperInfo[]; etag: string }>();
  return {
    async get(dir, opts = {}) {
      const customMediaPath = opts.customMediaPath ?? '';
      const key = `${dir}\u0000${customMediaPath}`;
      let dirReadable = true;
      try { statSync(dir); } catch { dirReadable = false; }
      const stamp = stampOf(dir, customMediaPath);
      const hit = cache.get(key);
      if (!opts.refresh && hit && hit.stamp === stamp) return { list: hit.list, etag: hit.etag };
      // workshop 在前、自定义追加尾部：既有壁纸位置不变（默认排序保持入参顺序）。
      const list = [...(await scanWallpapers(dir)), ...scanLocalMedia(customMediaPath)];
      // 既有契约（tests/list-cache.test.ts:116-124）：壁纸目录不存在/不可读且没有任何条目的 ETag
      // 恒为 W/"0-0"、且不写缓存。自定义条目存在时不能再走这条，否则内容变化会被 304 吞掉。
      if (!dirReadable && list.length === 0) return { list, etag: EMPTY_ETAG };
      const etag = etagOf(list);
      cache.set(key, { stamp, list, etag });
      if (cache.size > CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      return { list, etag };
    },
  };
}
```

`src/host/routes.ts` 的 list handler 改为：

```ts
        const { list, etag } = await listCache.get(dir(), {
          refresh: search.get('refresh') === '1',
          customMediaPath: opts.state?.customMediaPath ?? '',
        });
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/list-cache.test.ts tests/routes.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/host/list-cache.ts src/host/routes.ts tests/list-cache.test.ts
git commit -m "feat(local-media): 壁纸列表合并自定义来源并按双根 mtime 缓存"
```

---

### Task 5: client 播放计划

**Files:**
- Modify: `src/client/background-layer.ts:9-27`
- Modify: `src/client/index.ts:41-45`
- Test: `tests/background-layer.test.ts`（扩）

**Interfaces:**
- Consumes: `WallpaperInfo.source` / `WallpaperInfo.fileUrl`（Task 1）
- Produces: `BackgroundPlan` 的 `image` 分支支持原图 URL；`video` 分支优先用 `info.fileUrl`

- [ ] **Step 1: 写失败测试**

`tests/background-layer.test.ts` 的 `describe('resolveBackground')` 内追加：

```ts
  it('自定义图片用原图铺满（不退回 preview 缩略图）', () => {
    const plan = resolveBackground({
      ...base, id: 'local-aaa', type: 'image', source: 'custom',
      fileUrl: '/wallpapers/local/local-aaa/file', previewUrl: '/wallpapers/local/local-aaa/file',
    } as any);
    expect(plan).toEqual({ kind: 'image', url: '/wallpapers/local/local-aaa/file', kenBurns: true });
  });

  it('自定义视频用 fileUrl（不再按 id 拼 /media）', () => {
    const plan = resolveBackground({
      ...base, id: 'local-bbb', type: 'video', file: 'clip.mp4', source: 'custom',
      fileUrl: '/wallpapers/local/local-bbb/file', previewUrl: '',
    } as any);
    expect(plan).toEqual({ kind: 'video', url: '/wallpapers/local/local-bbb/file' });
  });

  it('workshop 视频（无 fileUrl）仍拼 /media/<id>/file —— 零回归', () => {
    const plan = resolveBackground({ ...base, id: '2', type: 'video', file: 'scene.mp4' } as any);
    expect(plan).toEqual({ kind: 'video', url: '/wallpapers/media/2/file' });
  });

  it('workshop 的 image 类型（无 fileUrl）仍走 previewUrl —— 零回归', () => {
    const plan = resolveBackground({ ...base, id: '3', type: 'image', previewUrl: '/p3.png' } as any);
    expect(plan).toEqual({ kind: 'image', url: '/p3.png', kenBurns: true });
  });
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/background-layer.test.ts -t '自定义'`
Expected: FAIL —— 自定义图片得到 `{kind:'image', url: previewUrl}` 之外的差异不影响此例，但自定义视频会得到 `/wallpapers/media/local-bbb/file`。

- [ ] **Step 3: 实现**

`src/client/background-layer.ts` 的 `resolveBackground`，把 video 与 web 两个分支之间改为：

```ts
  if (info.type === 'video' && (info.file || info.fileUrl)) {
    // hasAudio 由 host 扫描时探测（false = 素材无音轨，面板提示且不解锁声音）。
    // fileUrl 由来源提供（自定义媒体走 /local）；缺省仍按 id 拼 /media（workshop 行为不变）。
    return { kind: 'video', url: info.fileUrl ?? mediaFileUrl(info.id), hasAudio: info.hasAudio };
  }
  // 自定义图片：直接用原图铺满。workshop 的 image 壁纸没有 fileUrl ⇒ 仍走下方 previewUrl（零回归）。
  // kenBurns 跟随全局开关（showImage 内与 kenBurnsEnabled 相与），与既有图片壁纸一致。
  if (info.type === 'image' && info.fileUrl) {
    return { kind: 'image', url: info.fileUrl, kenBurns: true };
  }
```

`src/client/index.ts` 的 `videoWallpaperId` 正则改为同时认两种前缀：

```ts
  const m = /\/wallpapers\/(?:media|local)\/([^/]+)\/file/.exec(url);
```

- [ ] **Step 4: 运行确认通过**

Run: `npx vitest run tests/background-layer.test.ts`
Expected: PASS（含既有的 gif/jpg kenBurns 用例）。

- [ ] **Step 5: 提交**

```bash
git add src/client/background-layer.ts src/client/index.ts tests/background-layer.test.ts
git commit -m "feat(local-media): 自定义图片按原图播放，视频 URL 改由来源提供"
```

---

### Task 6: 设置面板（路径输入 / 校验 / 本地标 / 视频占位）

**Files:**
- Modify: `src/client/settings-section.tsx`（props、default 函数、state、saveDirs、JSX、文案函数）
- Modify: `src/client/styles.ts`（末尾追加 CSS）
- Test: `tests/dom/settings-section.dom.test.tsx`（扩）

**Interfaces:**
- Consumes: `localMediaProbeUrl`、`LocalMediaProbe`、`ClientSettings.customMediaPath`
- Produces: props `fetchLocalProbe?: (path: string) => Promise<LocalMediaProbe>`；DOM 类名 `wss-dir-media` / `wss-probe-media` / `wss-media-probe-result` / `wss-local-tag`

- [ ] **Step 1: 写失败测试**

`tests/dom/settings-section.dom.test.tsx` 追加（沿用该文件的 `mount` / `flush` / `container`）：

```ts
describe('自定义媒体路径', () => {
  it('保存路径时把三个字段一起写入', async () => {
    const writeSettings = vi.fn(async () => true);
    mount({ writeSettings });
    await flush();
    const input = container.querySelector('.wss-dir-media') as HTMLInputElement;
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, 'E:/Pictures/Wallpapers');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    const save = container.querySelector('.wss-save-dirs') as HTMLButtonElement;
    await act(async () => { save.click(); });
    await flush();
    expect(writeSettings).toHaveBeenCalledWith({
      wallpaperDir: '', weAssetsDir: '', customMediaPath: 'E:/Pictures/Wallpapers',
    });
  });

  it('校验按钮回显图片/视频数量', async () => {
    const fetchLocalProbe = vi.fn(async () => ({ ok: true, isDir: true, imageCount: 12, videoCount: 3, total: 15 }));
    mount({ fetchLocalProbe });
    await flush();
    const btn = container.querySelector('.wss-probe-media') as HTMLButtonElement;
    await act(async () => { btn.click(); });
    await flush();
    expect(fetchLocalProbe).toHaveBeenCalledWith('');
    expect(container.querySelector('.wss-media-probe-result')!.textContent)
      .toContain('12 个图片、3 个视频');
  });

  it('校验失败按错误码给中文结论', async () => {
    const fetchLocalProbe = vi.fn(async () => ({ ok: false, error: 'not-absolute' }));
    mount({ fetchLocalProbe });
    await flush();
    await act(async () => { (container.querySelector('.wss-probe-media') as HTMLButtonElement).click(); });
    await flush();
    expect(container.querySelector('.wss-media-probe-result')!.textContent).toContain('请填绝对路径');
  });

  it('自定义条目显示「本地」标；自定义视频占位写「视频」而不是「无预览」', async () => {
    mount({
      fetchWallpapers: async () => [
        { id: 'local-a', title: '我的图', type: 'image', source: 'custom', fileUrl: '/x', previewUrl: '/x', hasScene: false, hasPreviewGif: false },
        { id: 'local-b', title: '我的视频', type: 'video', source: 'custom', fileUrl: '/y', previewUrl: '', hasScene: false, hasPreviewGif: false },
      ] as any,
    });
    await flush();
    expect(container.querySelectorAll('.wss-local-tag')).toHaveLength(2);
    const videoCard = container.querySelector('[data-id="local-b"]')!;
    expect(videoCard.querySelector('.wss-no-preview')!.textContent).toBe('视频');
    const weCardPlaceholder = container.querySelector('[data-id="1"] .wss-no-preview');
    expect(weCardPlaceholder).toBeNull(); // workshop 卡片仍走 preview 图
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx vitest run tests/dom/settings-section.dom.test.tsx -t '自定义媒体路径'`
Expected: FAIL —— `.wss-dir-media` 不存在。

- [ ] **Step 3: 实现 default 函数与 props**

`src/client/settings-section.tsx`：

import 行改为（在既有 `../shared/types.js` 的类型导入里加 `LocalMediaProbe`）：

```ts
import type {
  WallpaperInfo, WallpaperKind, ProbeResult, WallpaperUserProperty, UserPropertyValue, LocalMediaProbe,
} from '../shared/types.js';
```

路由 import 改为：

```ts
import { WALLPAPER_ROUTES, wallpaperListUrl, localMediaProbeUrl } from '../shared/routes.js';
```

props 接口里 `fetchProbe` 之后加：

```ts
  /** 校验自定义媒体路径（默认 GET /wallpapers/local/probe） */
  fetchLocalProbe?: (path: string) => Promise<LocalMediaProbe>;
```

`defaultFetchProbe` 之后加：

```ts
async function defaultFetchLocalProbe(path: string): Promise<LocalMediaProbe> {
  return (await fetch(localMediaProbeUrl(path))).json();
}

// 校验结果 → 面板文案（后端只回错误码，中文结论在这一层给）。
function localProbeText(p: LocalMediaProbe): string {
  if (p.ok) {
    if (!p.isDir) return `单个文件 · ${p.kind === 'image' ? '图片' : '视频'}（${p.ext.toUpperCase()}）`;
    return `文件夹 · 找到 ${p.imageCount} 个图片、${p.videoCount} 个视频`;
  }
  if (p.error === 'not-absolute') return '请填绝对路径（例如 D:/Pictures/Wallpapers）';
  if (p.error === 'not-found') return '路径不存在或没有读取权限';
  return '文件夹里没有支持的图片或视频（只扫描一层：jpg/jpeg/png/webp/gif/avif、mp4/webm/mov/m4v/ogv）';
}
```

组件内取默认实现：

```ts
  const fetchLocalProbe = props.fetchLocalProbe ?? defaultFetchLocalProbe;
```

- [ ] **Step 4: 实现 state 与动作**

在 `const [weAssetsDir, setWeAssetsDir] = useState('');` 之后加：

```ts
  const [customMediaPath, setCustomMediaPath] = useState('');
  const [mediaProbe, setMediaProbe] = useState<LocalMediaProbe | null>(null);
  const [mediaProbing, setMediaProbing] = useState(false);
```

`fetchSettings` 那处 `setWeAssetsDir(s.weAssetsDir || '')` 之后加一行：

```ts
      setCustomMediaPath(s.customMediaPath || '');
```

`saveDirs` 改为：

```ts
  const saveDirs = useCallback(() => {
    void writeSettings({
      wallpaperDir: wallpaperDir.trim(),
      weAssetsDir: weAssetsDir.trim(),
      customMediaPath: customMediaPath.trim(),
    }).then((ok) => setMessage(ok === false ? '保存失败：设置未写入（详见控制台）' : '路径已保存'));
  }, [wallpaperDir, weAssetsDir, customMediaPath, writeSettings]);
```

`runProbe` 之后加：

```ts
  const runMediaProbe = useCallback(() => {
    setMediaProbe(null);
    setMediaProbing(true);
    void fetchLocalProbe(customMediaPath.trim())
      .then(setMediaProbe)
      .catch(() => setMediaProbe({ ok: false, error: 'not-found' }))
      .finally(() => setMediaProbing(false));
  }, [customMediaPath, fetchLocalProbe]);
```

- [ ] **Step 5: 实现 JSX**

「引擎目录」那个 `<label className="wss-field">…</label>` 之后、`<div className="wss-dir-actions">` 之前插入：

```tsx
          <label className="wss-field">
            <span className="wss-field-label">自定义媒体（可选）</span>
            <input
              className="wss-dir-media"
              value={customMediaPath}
              placeholder="例如 E:/Pictures/Wallpapers（文件夹或单个视频文件）"
              onChange={(e) => setCustomMediaPath(e.target.value)}
            />
            <span className="wss-field-hint">
              本机绝对路径；文件夹只扫描一层，里面的每个图片/视频各算一张壁纸（不复制文件）
            </span>
          </label>
```

`wss-dir-actions` 里「自动探测」按钮之后加：

```tsx
            <button type="button" className="wss-probe-media" onClick={runMediaProbe} disabled={mediaProbing}>
              {mediaProbing ? '校验中…' : '校验路径'}
            </button>
```

`wss-probe-result` 那个 `{probe && (...)}` 之前加：

```tsx
          {mediaProbe && (
            <p className="wss-media-probe-result" data-tone={mediaProbe.ok ? 'ok' : 'danger'}>
              {localProbeText(mediaProbe)}
            </p>
          )}
```

网格卡片里，`wss-badge` 之后加：

```tsx
                    {w.source === 'custom' && <span className="wss-local-tag">本地</span>}
```

占位文案改为：

```tsx
                    {w.previewUrl
                      ? <img src={w.previewUrl} alt={w.title} loading="lazy" />
                      : <span className="wss-no-preview">
                          {w.source === 'custom' && w.type === 'video' ? '视频' : '无预览'}
                        </span>}
```

- [ ] **Step 6: 同步既有的 `saveDirs` 断言（必须做，否则既有用例红）**

`tests/dom/settings-section.dom.test.tsx:306` 的断言从两字段改为三字段：

```ts
expect(writeSettings).toHaveBeenCalledWith({
  wallpaperDir: 'D:/Custom/431960', weAssetsDir: 'D:/Custom/we', customMediaPath: '',
});
```

> 该文件里另外两条 `toHaveBeenCalledWith({ wallpaperDir: ... })`（第 221、288 行）来自「采用探测结果」（`adopt`），不走 `saveDirs`，**不要改**。

- [ ] **Step 7: 追加样式**

`src/client/styles.ts` 的文件末尾（`const CSS = \`…\`;` 闭合反引号**之前**）追加：

```css
.wss-thumb-media .wss-local-tag{position:absolute;right:4px;bottom:4px;padding:1px 5px;border-radius:6px;font-size:10px;line-height:1.4;background:rgba(0,0,0,.55);color:#fff;pointer-events:none}
.wss-media-probe-result{margin:0;font-size:11px;line-height:1.5}
.wss-media-probe-result[data-tone="ok"]{color:var(--wp-accent)}
.wss-media-probe-result[data-tone="danger"]{color:#e5484d}
```

- [ ] **Step 8: 运行确认通过**

Run: `npx vitest run tests/dom/settings-section.dom.test.tsx tests/styles.test.ts`
Expected: PASS。`styles.test.ts` 若按旧文本断言，追加规则不应触发失败；若失败，把断言改成「包含既有片段」而不是全等。

- [ ] **Step 9: 提交**

```bash
git add src/client/settings-section.tsx src/client/styles.ts tests/dom/settings-section.dom.test.tsx
git commit -m "feat(local-media): 面板支持配置与校验自定义媒体路径"
```

---

### Task 7: 文档与决策笔记

**Files:**
- Modify: `README.md:438-451`（隐私与数据）、`:190-230` 附近配置项表
- Modify: `AGENT.md`（§2.2 host 模块列表、§5 新增条目）
- Modify: `CHANGELOG.md`
- Create: `.agents/notes/implemented/feature/2026-12-10-custom-media-wallpaper.md`

**Interfaces:**
- Consumes: 前 6 个任务的实现
- Produces: 无代码接口

- [ ] **Step 1: README 隐私表加一行**

`README.md` 的「数据与隐私」节，表格里「浏览器本地状态」那行之后加：

```markdown
| 自定义媒体（可选） | **不落盘**：只读取用户填在 `customMediaPath` 的路径 | 图片/视频不复制、不改名；清空该配置即停止读取；文件由用户自己管理 |
```

并把该节首句 `本插件**不联网、无遥测、不上传任何数据**。落盘只有两处：` 改为：

```markdown
本插件**不联网、无遥测、不上传任何数据**。落盘只有两处（外加一处**只读**的用户自选路径）：
```

- [ ] **Step 2: README 配置项表加一行**

在「配置项」表格里空行前加：

```markdown
| `customMediaPath` | `''` | 自定义图片/视频的绝对路径（文件或文件夹）。文件夹只扫描一层，每个媒体文件各算一张壁纸；`''` = 未配置 |
```

- [ ] **Step 3: AGENT.md 模块清单加一行**

§2.2 的 `src/host/` 条目里，在 `scanner.ts` 之后插入：

```markdown
`local-media.ts`（自定义媒体来源：扫描用户指定路径 → `WallpaperInfo`、id→路径映射表与 probe，见 §5.65）
```

- [ ] **Step 4: AGENT.md 硬约束新增一条**

§5 末尾追加一条。**先确认当前最大编号**（`§5.x` 的编号被代码注释引用，不得重排，只能接续）：

```powershell
Select-String -Path AGENT.md -Pattern '^\d+\. \*\*' | ForEach-Object { [int]($_.Line -split '\.')[0] } | Sort-Object -Descending | Select-Object -First 1
```

把下条模板里的 `65.` 换成「上一条命令输出的数字 + 1」：

```markdown
65. **本地媒体路由只认扫描映射表**：`/wallpapers/local/<id>/file` 的路径**只能**来自 `createLocalMediaIndex()` 按当前 `customMediaPath` 扫描出的映射，请求里的 `?path=` 一概不参与（同 §5.55 给 boot 本地视频定的规矩——同源 web 壁纸 iframe 能 fetch 本插件的路由，按参数读文件等于开放任意文件读取）。`probe` 动作只回环来源、只回数量不回文件名；路由常量 `WALLPAPER_ROUTES.local` 的 prefix 内用段区分动作，**不要**另起 `/wallpapers/local-probe`（会被 prefix 抢先匹配）。
```

- [ ] **Step 5: CHANGELOG 条目**

`CHANGELOG.md` 顶部「未发布」区（若无则新建）加：

```markdown
## 未发布

### 新功能

- **自定义媒体壁纸**：设置页「素材目录」新增「自定义媒体」路径（图片/视频，文件或文件夹，文件夹只扫一层）。壁纸库直接列出其中媒体，可选中、收藏、参与轮播；**不复制文件**，清空路径即移除。
```

- [ ] **Step 6: 决策笔记**

新建 `.agents/notes/implemented/feature/2026-12-10-custom-media-wallpaper.md`，按该目录既有笔记的格式写，内容至少覆盖：

- 结论：本地路径引用（不复制）+ 独立 `/wallpapers/local` 命名空间 + 路径哈希 id
- 为什么不用「统一 ID 借道 /media」：`/media` 是全插件最热读入口，回归面最大
- 为什么 probe 放 prefix 内：`/wallpapers/local-probe` 会被 prefix 抢先匹配
- 已知差异：本地视频无封面（面板占位 + `auto` 文字色不测光）、解码失败无 preview 可回退
- 安全边界：路径只来自映射表、probe 只回环

- [ ] **Step 7: 全量验证与产物重建**

```bash
npm test
npx tsc -p tsconfig.json --noEmit
npm run typecheck:tests
npm run build          # 重建 lib/（tsc 产物，仓库要求提交）
npm run build:client   # 重建 dist/client.js 与 dist/static
npm run verify:arch
```

Expected：`npm test` 的失败集合与 `scripts/known-failures.json` 一致（无新增失败）；其余全部通过。

**产物必须一起提交**：`lib/` 是 `package.json` 的 `main`/`types` 入口，`dist/` 是 client bundle 与 wasm 静态产物。CI（`.github/workflows/ci.yml`）有「`lib/` 产物新鲜度」门禁——只改 `src/` 不重建会让分支收尾变红。前 6 个任务都没碰 `lib/`/`dist/`，所以这一步是唯一的重建点。

- [ ] **Step 8: 提交（含产物）**

```bash
git add README.md AGENT.md CHANGELOG.md lib dist .agents/notes/implemented/feature/2026-12-10-custom-media-wallpaper.md
git commit -m "docs(local-media): 自定义媒体壁纸的隐私说明与硬约束"
```

---

## 真机验收（需用户素材，不在自动化范围）

1. 启动 `dsh web`，打开设置 → Wallpaper 壁纸 → 素材目录。
2. 「自定义媒体」填一个真实图片文件夹 → 点「校验路径」应显示「文件夹 · 找到 N 个图片、0 个视频」→「保存路径」→ 壁纸库出现对应数量的卡片（带「本地」标）。
3. 选中其中一张 → 背景应为原图铺满，控制台无 404。
4. 改填一个 `.mp4` 文件路径 → 校验显示「单个文件 · 视频（.MP4）」→ 保存 → 选中应正常播放；音量受面板「壁纸音效」总开关控制。
5. 清空路径 + 保存 → 壁纸库回到只有 workshop 壁纸的形态，背景恢复默认。
6. 替换同名图片文件 → 刷新面板，卡片应显示新内容（`no-store` 生效）。
