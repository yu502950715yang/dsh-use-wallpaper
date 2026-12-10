# Agent Note: 自定义媒体壁纸（本地路径引用）

Status: implemented

## Problem

壁纸库此前只认 Steam workshop 目录里的 Wallpaper Engine 项目，用户想拿自己的图片/视频当壁纸，只能走「开机动画的本地视频」这一条（且只服务开机动画，不是壁纸库条目：不能选中、收藏、参与轮播）。用户要的是「填一条路径 → 壁纸库里就出现这些图/视频」，并且**不能把文件复制进插件的数据目录**——素材是用户自己管理的，复制一份等于制造第二份真相（改名、删文件、换同名文件都会分叉）。

## Decision

- **本地路径引用（不复制）**：`customMediaPath` 是唯一的配置入口（默认 `''` = 未配置）。host 按当前值扫描一条**本机绝对路径**——文件则算一张，文件夹只扫**一层**，按扩展名白名单（图片 jpg/jpeg/png/webp/gif/avif，视频 mp4/webm/mov/m4v/ogv）产出与 workshop 条目同构的 `WallpaperInfo`（`source: 'custom'`、`fileUrl` 指向本地路由、`previewUrl` = 图片自身的 `fileUrl` / 视频为空）。清空配置即移除全部条目，用户文件一个字节都不动。
- **独立 `/wallpapers/local` 命名空间**：`/wallpapers/local/<id>/file` 读文件、`/wallpapers/local/probe` 做校验，两者共用一个 prefix、用段区分动作；文件读取复用 `sendSceneAsset`（Range/206/HEAD、`.mp4 → video/mp4` 流式、`no-store` 让同名替换立刻生效）。路由常量集中在 `src/shared/routes.ts` 的 `WALLPAPER_ROUTES.local`，client 侧只经 `localMediaFileUrl()` / `localMediaProbeUrl()` 拼 URL。
- **路径哈希 id**：`id = 'local-' + sha1(规范化路径).slice(0, 12)`。Windows 下规范化要小写（大小写不敏感），但文件访问仍用原始大小写；id 不含路径信息，不进 DOM 也不进日志。id 只是映射表的键——`createLocalMediaIndex()` 每次按当前 `customMediaPath` 重建 `id → 绝对路径` 映射（按路径 mtime 缓存），路由只认这张表。
- **列表合并与缓存**：`list-cache` 在 workshop 条目之后追加自定义条目；缓存键与 ETag 的 stamp 都带上 `customMediaPath`，只改本地目录时列表也会失效。默认 `''` 时该分支短路，未配置的用户看到的行为与改动前完全一致。

## Alternatives considered

**统一 ID 借道 `/media`（让自定义 id 也走 `/wallpapers/media/<id>/file`）。** URL 更少、client 侧的来源分支也能省掉，但 `/media` 是**全插件最热读入口**（所有视频壁纸播放 + 所有图片壁纸的 preview），且它按「`wallpaperDir` + id」拼路径。把「本地来源」塞进这条路径意味着每一次播放/缩略图请求都要先判来源、再判映射表，任何一个分支写错都会波及全部既有壁纸——**回归面最大**。独立 prefix 让权限闸门（probe 只回环、只认映射表）能单独演进，出问题也只影响自定义来源。否决。

**把用户文件复制/硬链接进数据目录。** 能复用既有扫描与 `/media`，但违背「不落盘、不复制」的隐私承诺，还会在磁盘上留副本、与用户的改名/删除/替换操作分叉。否决。

**走 `?path=` 直接传绝对路径。** 实现最省事，但同源 web 壁纸 iframe 能 fetch 插件路由 ⇒ 等于开放任意文件读取（同 §5.55 给 boot 本地视频定的规矩）。路由只收 `id`，路径只来自映射表。否决。

**另起 `/wallpapers/local-probe` 路由。** 语义更直白，但 prefix 路由按字符串前缀匹配、且先注册先命中——`/wallpapers/local-probe` 也以 `/wallpapers/local` 开头，会被 prefix 抢走（handler 收到的段数不足 ⇒ 404），独立路由永远轮不到。故 probe 作为 prefix 内的一个段动作。否决。

**递归扫描文件夹。** 素材目录可能是一整棵图片树，递归的扫描成本与列表体积都不可控；「文件夹只扫一层」也符合「一个文件 = 一张壁纸」的直觉，要更多就把路径指到更深的子目录。否决。

**probe 回文件名/路径。** 校验只需要「这条路径读不读得到、有几张」，回文件名会让能发回环请求的同源页面（如第三方 web 壁纸 iframe）拿目录清单。只回数量与结论。否决。

## Consequences

**收益：** 用户填一条路径就能把自有图片/视频当壁纸，选中、收藏、隐藏、轮播、声音/暂停等既有能力全部复用；文件始终只有一份，清空配置即彻底移除；同名替换文件因 `no-store` 与 mtime stamp 立刻生效。

**代价／已知差异：**

- **本地视频无封面**：`previewUrl` 为空，面板缩略图显示「视频」占位（不是抽帧图）；`textColorMode: auto` 无 preview 可测光 ⇒ 回主题默认色（不按画面亮度自动反色），手动档不受影响。
- **解码失败无 preview 可回退**：自定义图片的 `previewUrl` 就是同一个 `fileUrl`，视频则没有 `previewUrl` ⇒ 「渲染失败回退 preview」这一级对自定义媒体自然失效，失败时停在空态/占位，不像 workshop 壁纸有独立的 preview 兜底。
- 文件夹只扫一层（不递归）；白名单外扩展名被忽略（probe 的计数同样只算白名单内）；单文件形态下 probe 回「单个文件 · 类型」。
- 自定义视频的 `hasAudio` 只对 `.mp4` 探测（其它容器不解析），未知时不写该字段，面板按既有未知口径处理。
- 自定义 GIF 按普通图片走（`hasPreviewGif: false`）⇒ Ken Burns 生效，与 workshop 的 GIF 壁纸（`hasPreviewGif` 为真、关 Ken Burns）不一致；这是「本地条目无 preview 概念」的连带结果。
- 列表缓存只按**根路径 mtime** 判定（同 §5.50 的既有边界）：只换子目录内文件内容时普通 GET 仍可能吃缓存，点面板「刷新」才会重扫。

**安全边界（见 `AGENT.md` §5.67）：** 文件路径**只**来自 `createLocalMediaIndex()` 按当前 `customMediaPath` 扫描出的映射表，请求里的 `?path=` 一概不参与；UNC/网络路径在 `stat` 之前就拒绝（避免宿主发起 SMB/NTLM、也不让对黑洞 UNC 的同步 stat 阻塞事件循环）；probe 动作**只回环来源**、只回数量与结论。

任务 1–6 依次落在 `feat/custom-media-wallpaper` 分支上（分叉点 `f8cbc09` 同时也是 `master` 的尖端）；文档与产物见 Task 7 提交。

## Affected repositories

- `dsh-use-wallpaper` 分支 `feat/custom-media-wallpaper` commits `a9f8dcb` `f1e7bc7` `5257df9` `6b10759` `853cf5a` `6af53bd` `cab9626` `481592b` `fa5eb72` `7ac6079`
