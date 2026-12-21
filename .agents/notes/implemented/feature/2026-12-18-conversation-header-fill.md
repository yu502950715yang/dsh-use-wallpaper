# Agent Note: 会话标题栏复用侧栏底色

Status: implemented

## Problem

有壁纸时 DSH 会话页顶部的 `<header>`（会话标题、模式/费用标签、右上操作图标）没有自己的底色，直接压在高亮或花纹复杂的壁纸上，文字发虚。左侧栏由 `AppFrame.sidebarCol` 与 `SidebarRoot.root` 两层 `--dsw-specific-sidebar-fill` 半透明底叠加，所以同样壁纸下菜单文字清晰。用户圈出标题栏，要求「像左侧菜单栏一样」处理。

## Decision

- **只给非空白会话的标题栏加底，并叠同色两层**：`body[data-we-wallpaper] header[data-window-drag]:has(> [data-conversation-header-leading]):has(nav)` 上写 `background-color: var(--dsw-specific-sidebar-fill)` 与一层同色 `background-image: linear-gradient(...)`。侧栏实际是 `sidebarCol` + `SidebarRoot.root` 两层半透明 fill 叠加（`AppFrame.frame` 自己的 fill 被插件既有的 `#root [style*="grid-template-columns"]{background:transparent!important}` 盖掉）；标题栏只叠一层会明显偏浅，两层后与侧栏在同灰底上的像素一致（深色仅 1 通道舍入差、浅色完全一致）。不新增 token / 设置；无壁纸不命中。
- **不依赖内容区毛玻璃开关**：侧栏底色本来就不依赖 `chatGlassEnabled`，`data-we-glass` 只控制消息列 / 面板页 / 会话面板；标题栏同侧栏，只要有壁纸（`data-we-wallpaper`）就生效（与 [会话面板](./2026-12-14-session-panel-glass.md)「有壁纸即生效」同口径）。
- **不加 `backdrop-filter`**：沿用侧栏与输入框口径（2026-10-08 桌面端模糊会抖），只用半透明底；不改点击/拖拽行为与布局。
- **锚点不用旧 CSS module 哈希**：DSH 0.3.0-rc.4 的标题栏类名是 `an3WzG_header`，旧的 `[class*="wSkVaW_header"]` 文案规则已不命中（保留不动）。新规则用组件源码里的稳定属性：`<header data-window-drag>` 的直接子元素 `[data-conversation-header-leading]` 标识会话标题栏，`nav` 标识非空白会话（空白首页不铺条）。
- **不改文字颜色**：默认开启内容毛玻璃时 `setChatGlass` 已清掉 `--wp-chat-fg`，文字/图标走 DSH 主题色；与套上侧栏底的侧栏文字是同一套对比关系。
- **不是最顶部的 Windows 窗口标题栏**：「应用 / 编辑」菜单那一条由 `AppFrame` 的 `frame::before` 绘制，另见 [Windows 窗口标题栏底色](./2026-12-21-windows-titlebar-fill.md)。
- **落实与验证**：规则在 `src/client/styles.ts`，样式文本单测在 `tests/styles.test.ts`（先红后绿）；另用 DSH 0.3.0-rc.4 真实主题、AppFrame、SidebarRoot、会话 CSS 与插件 CSS 在 headless Edge 还原同灰底叠层页面，截图像素比较标题栏与侧栏：深色 `(87,87,91)` vs `(87,88,91)`、浅色 `(241,241,241)` 两边一致。单层计算样式场景（深浅主题、关毛玻璃、无壁纸、空白会话、其它 `data-window-drag` 页头、`backdrop-filter:none`）也全部通过。

## Alternatives considered

**把标题栏并入 `data-we-glass` 的毛玻璃（带 blur）**：能沿用 `--wp-glass-*` 强度滑杆；但 [2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 已否决「整块主区含标题栏」的玻璃，且 `backdrop-filter` 有合成层抖动前科。标题栏只需要可读，不需要把壁纸糊掉。

**新增「标题栏底色」开关/强度**：更可调，但侧栏本身也没有这个设置；多一个默认开启的开关是噪音，先用现成 token。

**只改文字阴影 / 颜色，或提高遮罩**：解决不了亮花纹底；提高遮罩会压暗整个壁纸（[2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 记录的 issue #7 已否决）。

**只叠一层 `--dsw-specific-sidebar-fill`（首版做法）**：实现最简单，但侧栏视觉本来就是两层 fill 叠加，单层标题栏偏浅，用户直接反馈「跟左侧区域看起来不一样」；两层才对齐。

## Consequences

**收益：** 标题栏与侧栏叠出相同的半透明底色，亮壁纸下标题/图标可读；不糊壁纸、不动布局、不新增设置。

**代价：** 视觉不透明度固定跟随侧栏 token 的两层叠加（深色等效 64% / 浅色等效 75%）；极亮壁纸 + 白字的对比上限与侧栏相同，必要时仍需调高整体遮罩。规则依赖 DSH 0.3 的 DOM 属性（`data-window-drag` / `data-conversation-header-leading` / `nav`），上游若改结构会静默失效——样式文本单测抓不到真 DOM，需保留 headless 计算样式验收。**既有、本次未修：** `verify-note-anchors.ts` 存在历史笔记违规，不能直接用它的退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `3112674` `d22e413`
