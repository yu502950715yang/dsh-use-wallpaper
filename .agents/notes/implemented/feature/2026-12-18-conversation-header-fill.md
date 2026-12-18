# Agent Note: 会话标题栏复用侧栏底色

Status: implemented

## Problem

有壁纸时 DSH 会话页顶部的 `<header>`（会话标题、模式/费用标签、右上操作图标）没有自己的底色，直接压在高亮或花纹复杂的壁纸上，文字发虚。左侧栏有一层 `--dsw-specific-sidebar-fill` 半透明底，所以同样壁纸下菜单文字清晰。用户圈出标题栏，要求「像左侧菜单栏一样」处理。

## Decision

- **只给非空白会话的标题栏加底**：`body[data-we-wallpaper] header[data-window-drag]:has(> [data-conversation-header-leading]):has(nav)`，底色直接复用侧栏实际使用的 `var(--dsw-specific-sidebar-fill)`，不新增 token / 设置。深浅主题、遮罩口径与侧栏一致；无壁纸不命中。
- **不依赖内容区毛玻璃开关**：侧栏底色本来就不依赖 `chatGlassEnabled`，`data-we-glass` 只控制消息列 / 面板页 / 会话面板；标题栏同侧栏，只要有壁纸（`data-we-wallpaper`）就生效（与 [会话面板](./2026-12-14-session-panel-glass.md)「有壁纸即生效」同口径）。
- **不加 `backdrop-filter`**：沿用侧栏与输入框口径（2026-10-08 桌面端模糊会抖），只用半透明底；不改点击/拖拽行为与布局。
- **锚点不用旧 CSS module 哈希**：DSH 0.3.0-rc.4 的标题栏类名是 `an3WzG_header`，旧的 `[class*="wSkVaW_header"]` 文案规则已不命中（保留不动）。新规则用组件源码里的稳定属性：`<header data-window-drag>` 的直接子元素 `[data-conversation-header-leading]` 标识会话标题栏，`nav` 标识非空白会话（空白首页不铺条）。
- **不改文字颜色**：默认开启内容毛玻璃时 `setChatGlass` 已清掉 `--wp-chat-fg`，文字/图标走 DSH 主题色；与套上侧栏底的侧栏文字是同一套对比关系。
- **落实与验证**：规则在 `src/client/styles.ts`，样式文本单测在 `tests/styles.test.ts`（先红后绿）；另用 DSH 0.3.0-rc.4 真实主题 CSS、会话 CSS 与插件 CSS 在 headless Edge 测计算样式：深浅主题、关毛玻璃、无壁纸、空白会话、其它 `data-window-drag` 页头、`backdrop-filter:none` 全部通过。

## Alternatives considered

**把标题栏并入 `data-we-glass` 的毛玻璃（带 blur）**：能沿用 `--wp-glass-*` 强度滑杆；但 [2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 已否决「整块主区含标题栏」的玻璃，且 `backdrop-filter` 有合成层抖动前科。标题栏只需要可读，不需要把壁纸糊掉。

**新增「标题栏底色」开关/强度**：更可调，但侧栏本身也没有这个设置；多一个默认开启的开关是噪音，先用现成 token。

**只改文字阴影 / 颜色，或提高遮罩**：解决不了亮花纹底；提高遮罩会压暗整个壁纸（[2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 记录的 issue #7 已否决）。

## Consequences

**收益：** 标题栏与侧栏是同一层半透明底，亮壁纸下标题/图标可读；不糊壁纸、不动布局、不新增设置。

**代价：** 不透明度固定跟随侧栏（深色 40% / 浅色 50%）；极亮壁纸 + 白字的对比上限与侧栏相同，必要时仍需调高整体遮罩。规则依赖 DSH 0.3 的 DOM 属性（`data-window-drag` / `data-conversation-header-leading` / `nav`），上游若改结构会静默失效——样式文本单测抓不到真 DOM，需保留 headless 计算样式验收。**既有、本次未修：** `verify-note-anchors.ts` 存在历史笔记违规，不能直接用它的退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `3112674`
