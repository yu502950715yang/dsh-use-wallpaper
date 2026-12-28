# Agent Note: 对话区文字列毛玻璃（issue #7）

Status: implemented

## Problem

用户希望"把对话框和背景壁纸隔离、呈现毛玻璃特效"，并明确反对用「遮罩不透明度」压暗壁纸换可读性（issue #7 作者：遮罩会让背景亮度降低、失去美感）。插件当时只有全局 scrim + 背景模糊 + 文字反色，没有"文字面"这一层。竞品 `elysia395/dsh-wallpaper-engine` 的玻璃铺在「本来就有底的面」上（用户气泡 / 输入卡 / 工具卡 / 设置窗 / 侧栏），助理长文仍贴壁纸，靠 `scrim 0.25–0.6` 兜可读性——即"照抄竞品"会回到用户反对的压暗。设计过程见 `research/glass-mock/`（一次性 mock，未入库）。

## Decision

- **只给消息列加玻璃**：选择器 `body[data-we-wallpaper][data-we-glass] [data-conversation-scroll] [class*="_column"]`。DSH 的 `.V4vHZW_column` 是 `max-width: var(--dsh-chat-content-width)`（920px）的居中列，在滚动区内、输入框外——标题栏/侧栏/输入框天然不参与，且它是**一个连续面**，不产生"每条消息一个框"的接缝。
- **默认关、零回归**：新增 `chatGlassEnabled`（默认 false）与 `chatGlassStrength`（默认 45）。未挂 `data-we-glass` 时新规则零命中；强度 45 = 底色不透明度 48% + 模糊 14px（映射 `0.20 + 0.62×v`、`round(32×v)`）。
- **不压暗壁纸**：遮罩仍是独立旋钮，不自动联动；面板在「开启且遮罩 > 0」时给一行提示 + 「设为 0」按钮，只改用户主动点击的那一次。
- **文字色回主题**：玻璃上文字不再按壁纸亮度反色/描边——`setChatGlass` 清 `--wp-chat-fg` / `--wp-chat-outline`，且开启期间 `setChatFg` / `setChatOutline` 变空操作；关闭后由 `controller.applyTextStyle()` 恢复。
- **不做每条消息框**：mock 实测"每条消息一个框"在长对话里是"一条条玻璃页 + 硬缝"，工具卡/代码块会出现盒中盒，用户自己也反馈过效果不好；仅给用户气泡加玻璃（F2）虽好看但助理侧仍碎，最终否决。对比图见 mock `compare-current.jpg` / `compare-tool-turn.jpg`。

## Errata

- **2026-11-17 面板重排（第二轮，一张卡 = 一个主题）**：首轮只加小标题 + 虚线分隔，用户反馈"分区不明显"；第二轮先做"显示效果"内嵌 4 张子卡，用户又反馈其他模块样式不一致；最终统一为**全页面一张卡 = 一个主题**——原「显示效果」拆成壁纸画面 / 对话区 / 光晕 / 媒体集成四张同级 `.wss-section`，所有卡片头统一为「accent 竖条 + 标题 + 右侧一句话说明」，折叠卡（声音 / 性能 / 文字可读性）补同款标题条；`.wss-pair` 两列布局移除，全页单列。开关与滑杆联动不变。

- **2026-11-23 面板页扩展（实验 B）**：自动化任务、插件页等全局面板原本无底（`--dsw-alias-bg-base` 被全局透明化），白字压壁纸读不清；用户从三种方案（页面底 / 内容列玻璃 / 逐项小底）里选了“内容列玻璃”。实现为 `mainPanel[data-global-panel]` 上的 1048px 居中 `::before` 玻璃带（`z-index:-1` 垫在内容下；**不用 `isolation`**——它会成为 backdrop root，`backdrop-filter` 采不到壁纸），面板页底色/模糊下限 45% / 8px（小字多，聊天列的 17% 等强度不够）。会话视图没有 `data-global-panel`，聊天列行为不变；设置卡「对话区」相应改名「内容区」。

- **2026-12-14 默认值变更**：用户要求默认打开毛玻璃、强度 20。`DEFAULTS.chatGlassEnabled` false→true、`chatGlassStrength` 45→20，host zod schema 与 `setChatGlass` 的非有限数兜底同步改。上文「默认关、零回归」的口径随之作废（新装或未保存过该项的用户启动即带玻璃）；面板页 45% / 8px 下限**未动**，故强度 20 时面板页比消息列更厚；强度 ≤5 仍视为关。

- **2026-12-21 全局面板顶栏**：插件页的 `.pageBar[data-natural]::before` 原本用 `--dsw-alias-bg-base` 遮滚动内容，壁纸模式把它置透明后列表会透出。现在滚动后（`data-scrolled`）`[data-plugin-body] > [data-plugin-bar][data-natural][data-scrolled]::before` 整行用三层 `--dsw-specific-sidebar-fill` + 同源 blur（与聊天页标题栏同色；初始不出现；只盖 1048px 或常驻的初版都被否）。详见[这篇](../bug-fix/2026-12-21-plugin-page-sticky-header-glass.md)。

- **2026-12-28 底部统计栏与可读性调参**：用户预览并确认一版偏保守的调法——毛玻璃强度 17→30（约 38.6% 底 + 10px）、壁纸遮罩 0→8%。同时在有壁纸且存在 `[data-composer-stat]` 时给 `[data-composer-dock]`（轮次 / 缓存 / 费用 / 上下文，DSH 稳定属性）加实底圆角胶囊（浅 `rgba(255,255,255,.72)` / 深 `rgba(18,20,25,.68)`，1px 边框，**不加 blur**），仅在 dock 内把 `--dsw-alias-label-tertiary` / `--dsw-alias-label-secondary` / `--dsw-alias-separator-primary` 重绑为胶囊前景色以提亮统计小字。设置值是桌面 profile 的个人选择，不改插件默认（overlay `.35` / strength `20`）；胶囊是插件 CSS，无统计或未开壁纸时不命中。预览对照图在本地 `e2e/.out/preview/`（不入库）。

- **2026-12-28 浅色模式单独适配（B 版，后被否）**：用户反馈浅色模式发灰发丑；根因是浅色近白玻璃沿用深色的 `--wp-glass-alpha`（30 档约 39%），且侧栏 `.5` / 输入框 `.62` / 胶囊 `.72` 都落在中间灰。`setChatGlass` 另写 `--wp-glass-alpha-light = min(.86, alpha × 1.6)`（30 档约 62%，深色仍读 `--wp-glass-alpha`），浅色消息列与 `[data-session-panel]` 改读它；浅色 `--dsw-specific-sidebar-fill` 改 `rgba(247,249,252,.72)`、输入框 `.84`、统计胶囊 `.88` 且前景更深；深色全部不变。取舍：浅色更干净，但内容区后的壁纸更淡；更透的 A 档仅作备选。对照图 `e2e/.out/preview/light_compare_recommended.png`（不入库）。

- **2026-12-28 B → 冷蓝灰修正（最终）**：B 版把浅色玻璃、侧栏、输入框、胶囊都推近白，用户反馈「白花花、什么也看不清」——白色卡片 / 按钮 / 灰色图标与白底失去层次。最终改为冷蓝灰材质：浅色玻璃 `rgba(209,219,230,var(--wp-glass-alpha-light))`（α-light 映射不变，30 档约 62%），浅色 `--wp-panel-glass-bg` 同步用冷蓝灰；`--dsw-specific-sidebar-fill` 改 `rgba(212,222,234,.84)`、输入框 `rgba(218,228,239,.88)`、统计胶囊 `rgba(234,239,246,.92)`；白色内容卡 / 按钮 / 选中项保留，作为最亮层。深色分支不变。对照图 `e2e/.out/preview/K2_exact_from_B_compare.png`（不入库）。

- **2026-12-28 浅色侧栏 / 顶栏透壁纸（最终）**：用户反馈冷蓝灰后内容区好多了，但左侧和上面不如深色模式能透出壁纸。只把浅色 `--dsw-specific-sidebar-fill` 从 `rgba(212,222,234,.84)` 降到 `rgba(212,222,234,.5)`（深色仍 `.4`）；壁纸透出从 16% 提到 50%，文字仍是深色，内容玻璃 / 输入框 / 胶囊 / 白色卡片 / 深色分支均未动。对照图 `e2e/.out/preview/light_side_0_5.png`（不入库）。

## Alternatives considered

**整块主区/整个对话框玻璃（含标题栏）**：把壁纸几乎全糊掉，用户明确说"看不清背景"；否决。（2026-12-18 的[标题栏底色](./2026-12-18-conversation-header-fill.md)不是这条：只给会话标题栏复用侧栏同款半透明底，不糊壁纸、不碰消息区。）

**每条消息一个框**：缝隙 + 盒中盒 + 阴影叠加 + N 个 backdrop-filter 采样区；否决，见 mock。

**只给用户气泡加玻璃（竞品做法）+ 助理框**：用户气泡侧好看，但助理侧仍是一块块整屏玻璃，且需额外排除 tooltip（`_bubble_` 类名与提示框共享）；否决。

**自动把遮罩降到 0**：会改用户已设的值、滑杆跳变；改为提示 + 一键按钮。

## Consequences

**收益：** 文字列有稳定的磨砂底，壁纸两侧/标题栏保持原亮度；短对话是一张卡片，长对话是一条连续的玻璃页（滚动时玻璃看起来静止，只有文字在动）。

**代价：** 玻璃列宽 920px，宽屏下两侧壁纸只剩窄边；强度 45% 在亮壁纸 + 浅色主题下偏轻（滑杆可调）；`[class*="_column"]` 是 DSH CSS 模块的后缀约定，DSH 改列结构时静默失效（退化为无玻璃，不影响可读性兜底）；一个大面积 `backdrop-filter` 的每帧重采样成本需真机验证（只有一个面，比每条消息框可测）。

**已知边界：** 玻璃只覆盖聊天视图的 `.V4vHZW_column`，trajectory 等其它视图不生效；列内已有底的面（气泡、代码块、工具卡）仍是原生材质，因此玻璃上会看到"两层材质"（刻意保留，避免二次改色）。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `0f8bb81` `b695725` `8960eb6` `37f062d` `b43fefa`
