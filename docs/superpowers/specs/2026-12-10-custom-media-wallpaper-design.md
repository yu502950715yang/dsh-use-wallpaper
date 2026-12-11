# 2026-12-10 自定义媒体壁纸设计（custom media wallpaper）

## 背景

壁纸列表目前**只有一个来源**：`settings.wallpaperDir`（Steam workshop 431960）。`scanner.ts` 逐子目录读 `project.json`，`list-cache.ts` 按该目录 mtime 缓存，`/wallpapers/media/<id>/file|preview` 把 id 拼回同一个目录。

用户想直接用自己的图片/视频当壁纸。已确认的需求边界：

- **只引用、不复制**：路径可以指向任意已有文件或文件夹，插件不搬文件、不占额外磁盘。
- **一条路径**：文件或文件夹自动判断；文件夹只扫**一层**，**不设数量上限**。
- **浏览器拿不到绝对路径**：`dsh web` 下只能用「手填 + 校验」；桌面壳有 `__DSH_HOST_PATHS__` 可给「选择文件」按钮（本次不做，见非目标）。

## 目标

- 配置一条本地路径后，其中的图片/视频作为壁纸出现在壁纸库，能选中、收藏、隐藏、进「最近使用」、参与自动轮播、冷启动恢复选中。
- 图片按**原图**铺满播放；视频按既有 `<video>` 链路播放（含 Range 拖动、声音开关）。
- **未配置 `customMediaPath` 时，行为与今天逐字节相同**。
- 不引入新依赖、不联网、不复制用户文件。

## 非目标

- 不做上传/复制/导入（与「只引用」前提冲突）。
- 不做多条路径（后续要加时只改数据形状）。
- 不做递归扫描、不做数量上限（用户明确要求只扫一层、不设限）。
- 不做视频封面生成（无 ffmpeg、无图像库；引入原生依赖不值得）。
- 不做分页/虚拟滚动：面板网格本身就是 `max-height: 372px; overflow-y: auto` 的滚动容器，缩略图已有 `loading="lazy"`，屏外卡片不会加载。
- 不做重命名/删除/「移除此来源」按钮（文件归用户自己管；清空输入框即移除）。
- 不做桌面壳的文件选择按钮（保留 `__DSH_HOST_PATHS__` 接缝，后续可加）。

## 接口

### `WallpaperInfo` 扩展（`src/shared/types.ts`）

两个**可选**字段，缺省即「Steam workshop 壁纸」，既有构造点与测试 mock 一行不改：

```ts
/** 来源：缺省 = Steam workshop（既有行为）；'custom' = 用户指定的本地路径。 */
source?: 'custom';
/** 媒体文件播放 URL。缺省时 client 仍按 id 拼 /media/<id>/file（既有行为不变）。 */
fileUrl?: string;
```

### 路由（`src/shared/routes.ts` 常量 + `src/host/routes.ts` 注册）

| 路由 | 语义 |
|---|---|
| `GET /wallpapers/local/<id>/file` | 按 **id → 扫描映射表** 读文件；支持 Range/206/HEAD；复用 `sendSceneAsset`（自带 `no-store`） |
| `GET /wallpapers/local/probe?path=` | 校验路径；**只回环来源**；只回数量与结论，不回文件名 |

两条路由共用**同一个 prefix 常量** `WALLPAPER_ROUTES.local = '/wallpapers/local'`，靠路径段区分：`segs[2] === 'probe'` 走校验，`segs[3] === 'file'` 读文件。

**不设独立路径 `/wallpapers/local-probe`**：它以 `/wallpapers/local` 开头，而 prefix 路由按路径前缀匹配，probe 会被文件路由抢先命中。同 prefix 内的 action 段既避开歧义，也与既有 `/wallpapers/media/<id>/preview|file` 的结构一致。`id` 恒为 `local-<hex>`，不可能与 `probe` 段混淆。

### 设置项（`src/host/settings.ts` + `src/host/index.ts` 的 `state`）

```ts
customMediaPath: z.string().default(''),   // 一条路径：文件或文件夹；'' = 未配置
```

与 `wallpaperDir` / `weAssetsDir` 同一持久化位置（profile config），host 经 `state.customMediaPath` 读实时值（热更新）。

### 本地条目形状（`WallpaperInfo`）

| 字段 | 值 |
|---|---|
| `id` | `local-` + `sha1(规范化绝对路径)` 前 12 位十六进制 |
| `title` | 文件名去扩展名 |
| `type` | `'image'` / `'video'`（按扩展名） |
| `file` | 文件名（仅展示与音轨探测，**不参与任何路径拼接**） |
| `fileUrl` | `/wallpapers/local/<id>/file` |
| `previewUrl` | 图片 → 同 `fileUrl`（原图给 `<img>` 缩放）；视频 → `''` |
| `source` | `'custom'` |
| `hasScene` | `false` |
| `hasPreviewGif` | `false`（该字段描述「preview 是动图缩略」，自定义条目的 preview 就是原图，不适用） |
| `hasAudio` | 仅 `.mp4` 走 `probeMp4HasAudio`；其他格式 `undefined`（未知，沿用旧行为） |

**路径规范化**（决定 id 稳定性）：先 `path.resolve()`（去尾斜杠、去 `.` 段、统一分隔符），**Windows 下再 `toLowerCase()`**，然后才哈希——使 `E:\Pics` 与 `e:/pics/` 得到同一 id。

### 扩展名白名单

| 类型 | 扩展名 |
|---|---|
| 图片 | `.jpg .jpeg .png .webp .gif .avif` |
| 视频 | `.mp4 .webm .mov .m4v .ogv` |

**白名单必须与 `routes.ts` 的 `MIME` 表对齐**：`sendSceneAsset` 走 `mimeOfAsset`，表里没有的扩展名一律回 `application/octet-stream`，`<img>` / `<video>` 拿到这个 MIME 不会渲染。当前表缺 `.avif`，需补一行 `'.avif': 'image/avif'`；`.bmp` 因文件体积与使用频率不收。

大小写不敏感；其余静默跳过。`.mkv` / `.avi` 明确排除（`<video>` 解不了）；`.svg` 排除（在 `DANGEROUS_EXTS` 里，同源 XSS 面）。

### probe 返回

```json
{ "ok": true, "isDir": true, "imageCount": 12, "videoCount": 3, "total": 15 }
{ "ok": true, "isDir": false, "kind": "video", "ext": ".mp4" }
{ "ok": false, "error": "not-absolute" | "not-found" | "empty" }
```

`empty` = 路径存在但没有白名单内的文件。非回环来源直接 403。

## 决策

| # | 问题 | 决策 | 理由 |
|---|---|---|---|
| 1 | 自定义媒体怎么接入列表 | 独立来源模块 `src/host/local-media.ts` + 独立路由命名空间 `/wallpapers/local/*` | `/media` 是全插件最热的读入口（所有 workshop 壁纸的预览与视频），不往里加第二模式；本地读取只留一条入口 |
| 2 | 自定义条目怎么让面板零改动显示 | `previewUrl` 下发完整 URL（该字段本来就是 URL，`scanner.ts:61`） | 面板网格/收藏/筛选/隐藏/最近使用全部自动生效 |
| 3 | id 用什么 | 路径哈希 `local-<sha1 前12位>` | 路径→id 稳定（收藏/最近/选中不漂）；不含分隔符，天然过 `isSafeToken`；id 本身不泄露路径 |
| 4 | 列表合并顺序 | workshop 在前，自定义追加尾部 | 既有壁纸位置不变（`library-view.ts` 默认排序保持入参顺序）；两边 id 空间互斥，无需去重 |
| 5 | 列表缓存怎么失效 | `get(dir, opts)` 的 `opts` 增加 `customMediaPath`；缓存 key 与 mtime 签名都含它 | 保 `list-cache.test.ts` 现有 7 个用例不改；「换了自定义文件夹但 workshop mtime 没变」必须能重扫 |
| 6 | ETag | 沿用内容指纹 `etagOf(list)` | 自定义条目自动计入，`If-None-Match` 语义不动 |
| 7 | 图片播放 | `resolveBackground` 新增 `type==='image' && fileUrl` → `{kind:'image', url:fileUrl, kenBurns:false}` | 现状 `image` 壁纸实际显示的是 preview 缩略图；自定义图片要用原图。**`kenBurns:false`（2026-12-11 订正）**：Ken Burns 是给低分辨率 preview 的补偿动效，原图全分辨率再缩放只会发糊 + 持续晃动；最初写成 `true` 是错的一致性判断 |
| 8 | 视频播放 | `url: info.fileUrl ?? mediaFileUrl(info.id)` | workshop 无 `fileUrl` ⇒ 拼法不变，零回归 |
| 9 | 本地文件缓存头 | 复用 `sendSceneAsset`，其已带 `Cache-Control: no-store` + `X-Content-Type-Options: nosniff` | 替换同名文件后刷新即见新图（对齐 §5.8「场景资源禁止浏览器缓存」）；本机回环重复读取可接受 |
| 10 | 目录变更检测 | 目录 mtime（增删/改名会更新） | 仅**修改**同名文件内容不更新目录 mtime，但那种情况 id 与文件名都不变，列表无需重扫（内容经 `no-store` 生效） |
| 11 | 排序 | 文件名 `localeCompare` 升序 | `readdir` 原生顺序不定；不定序会让列表与轮播随机跳动 |
| 12 | 无封面视频的卡片文案 | 本地来源视频占位显示「视频」，不用「无预览」 | 「无预览」是给损坏壁纸的措辞，用在正常运行的自定义视频上像报错 |
| 13 | 路径输入与保存 | 并入现有「素材目录」卡，与两个目录共用「保存路径」按钮（同一 patch）；另配独立「校验路径」按钮 | 不另起保存动作，用户不会漏保存；已有 `wss-field` / `wss-dir-actions` 结构直接复用 |
| 14 | `videoWallpaperId()` 正则 | 同时认 `/wallpapers/media/` 与 `/wallpapers/local/` | 否则 `show()` 手动路径的视频失败提示会打印整条 URL |

## 安全边界

1. **`?path=` 只出现在 probe 路由**；`/local/<id>/file` 只接受 id，请求里的路径参数被忽略。
2. **id → 路径只来自映射表**，映射表由「当前配置路径」扫描得出；配置改了映射即换。不存在「任意 id 读任意文件」的通路。
3. 配置路径必须是**绝对路径**（`path.isAbsolute`），相对路径直接拒。
4. probe 路由**只回环来源**（`isLoopbackRequest`），与 boot 两条路由同款。
5. 只服务白名单扩展名；只读不执行（`DANGEROUS_EXTS` 那套针对 web 静态资源，这里不适用也不放宽）。
6. **不做文件名列表下发**：probe 只回数量，避免把用户目录清单送进浏览器。

## 已知差异（「不复制文件」的固有代价）

| 差异 | 后果 |
|---|---|
| 本地视频没有封面图 | 面板格子显示「视频」占位；`auto` 文字色测不到亮度 ⇒ 回主题默认色 |
| 本地视频解码失败 | 无 preview 可回退 ⇒ 黑屏 + 面板「视频解码失败」提示（workshop 视频会回退 preview 图） |
| 文件改名/移走 | 视为壁纸消失；选中项恢复时找不到就静默放弃（既有 `controller` 行为） |
| 路径指向盘符根目录 | 一层内全部图片/视频进列表；面板给建议提示，不做技术拦截 |
| 大图重复读取 | `no-store` 使面板与播放各请求一次原图；回环读取，可接受 |

## 测试

| 文件 | 覆盖 |
|---|---|
| `tests/local-media.test.ts`（新） | 只扫一层、白名单含大小写、按名升序、同路径 id 稳定、大小写/尾斜杠规范化同 id、单文件、不存在/相对路径空、`.mp4` 才有 `hasAudio`、中文与空格文件名 |
| `tests/list-cache.test.ts`（扩） | 自定义路径 mtime 变化重扫、workshop 不变 custom 变也重扫、未配置时列表不变、ETag 含自定义条目、缓存 key 区分不同路径 |
| `tests/routes.test.ts`（扩） | `/local/<id>/file` 命中/Range 206/HEAD/未知 id/未配置/`../` id；`/local/probe` 的目录计数、单文件、不存在、相对路径、非回环 403 |
| `tests/security-sandbox.test.ts`（扩） | `/local/<id>/file` 带 `?path=` 也只用 id；probe 非回环拒绝 |
| `tests/background-layer.test.ts`（扩） | `image+fileUrl`、`video+fileUrl`、`video` 无 fileUrl 走旧拼法、workshop `image` 无 fileUrl 走 preview |
| `tests/dom/settings-section.dom.test.tsx`（扩） | 保存带 `customMediaPath`、校验文案、本地标、本地视频占位文案 |

`tests/route-contract.test.ts` 自动核对新常量与 host 注册集合，无需手写。

## 文档

- `README.md`：隐私表新增「**不落盘，只读取用户指定路径**」并修正「落盘只有两处」的表述；配置项表加 `customMediaPath`；新增「自定义图片/视频壁纸」小节。
- `AGENT.md`：§2.2 host 模块列表加 `local-media.ts`；§5 新增硬约束条目（本地媒体路由只认映射表，`?path=` 仅 probe 且只回环）。
- `CHANGELOG.md`：新条目。
- `.agents/notes/implemented/feature/2026-12-10-custom-media-wallpaper.md`：决策笔记（跨文件契约 + 安全边界变更）。

## 实施顺序

每步独立可回滚；1–7 步在 `customMediaPath` 为空时对既有行为零影响。

1. shared 契约：`WallpaperInfo` 两字段 + `local` / `localProbe` 路由常量与 URL 构造器。
2. host `local-media.ts`（`scanLocalMedia` / `createLocalMediaIndex`）+ 单测；**白名单与 `MIME` 表（`.avif`）同一批改**，否则扫描出来的文件会拿到 `application/octet-stream`。
3. host `/wallpapers/local` prefix 路由（先 probe 动作，再 file 动作）+ 单测。
4. host 列表合并 + 缓存键 + 单测。
5. host `/local/<id>/file` 动作（Range/HEAD 复用 `sendSceneAsset`）+ 单测。
6. client `resolveBackground` 两处 + 单测。
7. client 面板：路径输入、校验按钮、结果文案、「本地」标、视频占位文案。
8. 文档与隐私表。
9. 全量验证。

## 验收

```bash
npm test                 # 失败集合必须与 scripts/known-failures.json 基线相同（不是"全绿"）
npm run typecheck:tests
npm run build
npm run build:client
npm run verify:arch
```

真机（需用户素材）：

- 填一个图片文件夹 → 面板出现对应数量的壁纸 → 选中后原图铺满、无黑边。
- 填一个视频文件 → 面板出现 1 张（占位显示「视频」）→ 选中后正常播放，声音受总开关控制。
- 清空路径并保存 → 列表回到只有 workshop 壁纸的形态。

## 风险与回滚

- 风险最高的两处：`list-cache` 的缓存键（写错会返回过期列表）与 `/local/<id>/file` 的映射表（写错会读不到或读错文件）。两者都有独立单测，且第 4、5 步可单独回滚。
- 回滚方式：清空 `customMediaPath` 即回到今天的行为；代码层按第 1–7 步逐个 revert。
- 面板视觉（「本地」小标位置与大小）需真机看一眼。
