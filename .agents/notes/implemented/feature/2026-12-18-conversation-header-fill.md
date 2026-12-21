# Agent Note: 会话标题栏底色与视图标签可读性

Status: implemented

## Problem

有壁纸时 DSH 会话页顶部的 `<header>`（会话标题、模式/费用标签、右上操作图标、下方视图标签）没有自己的底色，直接压在高亮或花纹复杂的壁纸上，文字发虚。左侧栏由 `AppFrame.sidebarCol` 与 `SidebarRoot.root` 两层 `--dsw-specific-sidebar-fill` 半透明底叠加，所以同样壁纸下菜单文字清晰。用户圈出标题栏，要求「像左侧菜单栏一样」处理。补到与侧栏一致的两层后，亮白壁纸字（截图里的「2026」）仍会透出 36%：13px 的视图标签行（对话 / 轨迹 / …）背景从深蓝变成约 108 灰，蓝色 / 灰色标签对比度只剩约 2.3–2.5，看不清。

## Decision

- **标题栏与左侧栏同款两层侧栏底色、不加模糊**：选择器 `body[data-we-wallpaper] header[data-window-drag]:has(> [data-conversation-header-leading]):has(nav)`；`background-color: var(--dsw-specific-sidebar-fill)` + 一层同色 `background-image: linear-gradient(...)`。侧栏的视觉就是 `sidebarCol` + `SidebarRoot.root` 两层；不加 `backdrop-filter`，不改底色层数（曾试三层 + 模糊让标题栏压住白字，但比侧栏深，用户明确「标题栏与左侧边栏要同样的」，已回退）。
- **不依赖内容区毛玻璃开关**：`data-we-glass` 只控制消息列 / 面板页 / 会话面板；标题栏只要有壁纸（`data-we-wallpaper`）就生效；无壁纸不命中。
- **只在深色主题下提亮标签字色、解决亮底可读性**：`body[data-ds-dark-theme][data-we-wallpaper] [data-conversation-tabs] [role="tab"]` 改用 `var(--dsw-alias-label-primary)`（约 249,250,251；比原来的 tertiary 173,178,184 亮）并加 `text-shadow: 0 1px 2px rgba(0,0,0,.55)`；选中态 `[role="tab"][aria-selected="true"]` 用 `color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, var(--dsw-alias-label-primary))` 的浅蓝，保留 DSH 原本的蓝色下划线作选中标记。标签行尾部「…」按钮（`[data-conversation-tabs] ~ button`）同样用主文字色 + 阴影。浅色主题、字重、布局都不动。
- **可读性数字**：两层底色下满白壁纸的最亮残留约 108 灰；原蓝色选中 2.25、原灰 2.45，改后选中约 4.58、未选中约 5.01（12% 混合为 234,240,251）。白色 2026 仍隐约可见，但标签文字已是浅色并带阴影，明显压得住。
- **锚点不用旧 CSS module 哈希**：DSH 0.3.0-rc.4 的标题栏类名是 `an3WzG_header`，旧的 `[class*="wSkVaW_header"]` 文案规则已不命中（保留不动）。新规则用组件源码里的稳定属性：`<header data-window-drag>` 的直接子元素 `[data-conversation-header-leading]`，`nav` 标识非空白会话（空白首页不铺条）；标签用 `[data-conversation-tabs]` 与 ARIA 的 `role="tab"` / `aria-selected`。
- **不是最顶部的 Windows 窗口标题栏**：那条由 `AppFrame` 的 `frame::before` 绘制，另见 [Windows 窗口标题栏底色](./2026-12-21-windows-titlebar-fill.md)。
- **落实与验证**：规则在 `src/client/styles.ts`，样式文本单测在 `tests/styles.test.ts`（先红后绿）；另用 DSH 0.3.0-rc.4 真实主题、AppFrame、SidebarRoot、会话 CSS 与插件 CSS 在 headless Edge 还原「白字 2026 压在标签后面」的页面，比较两层 / 三层 / 模糊 / 标签字色的组合，最终两层底色 + 深色提字方案里标题栏底色与侧栏像素一致，标签对比度按上面的颜色计算达标。

## Alternatives considered

**标题栏加厚到三层 + 同源模糊**：能压暗 2026（最亮残留约 72 灰），标签对比度可到 5.5 / 6.1；但标题栏因此比左侧栏深（等效约 78% vs 64%）并带模糊，用户直接要求「标题栏与左侧侧边栏要同样的」，回退。可读性改由字色解决。

**把左侧栏也加厚到三层 / 加模糊来跟标题栏一致**：能保持两者一致，但改掉了用户一直当作参照的侧栏观感；而且 `backdrop-filter` 挂在侧栏会影响挂在其下的设置对话框 portal（既有记录），影响面远大于一条 header。否决。

**把标题栏并入 `data-we-glass` 的内容区毛玻璃（`--wp-glass-bg`）**：更透、和下面内容列一样，不是用户要的「像左侧栏」；且 [2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 已否决把标题栏并入整块玻璃。否决。

**只提亮到 secondary / 选中色调 60% 蓝**：在同一 108 灰底上对比度只有约 3.5 / 3.1，仍偏低；改到 primary + 12% 蓝才过 4.5。

**加独立设置开关 / 滑块**：侧栏本身没有这个旋钮，默认就要可读；YAGNI。

**用不透明纯色块 / 恢复 `--dsw-alias-bg-base`**：能彻底盖住白字，但失去壁纸质感、也就不再与侧栏同色。否决。

## Consequences

**收益：** 会话标题栏底色与左侧栏完全同款（同两层侧栏半透明，不加模糊）；深色主题下 13px 视图标签和「…」从约 2.3–2.5 的对比度提到约 4.6–5.0，仍保留下划线、品牌浅蓝；不新增设置、不改布局、不动浅色主题。

**代价：** 标题栏与侧栏同透明，亮白壁纸字（如 2026）仍会透过约 36%——只能靠提亮字色和阴影压住，最坏处对比只是刚刚过线，并非像不透明底那样彻底；文字阴影/浅蓝选中态也偏离 DSH 默认的灰 + 品牌蓝。依赖 DSH 0.3 的 DOM 属性与 ARIA 选择器（`data-window-drag` / `data-conversation-header-leading` / `data-conversation-tabs` / `role="tab"` / `aria-selected`），上游改结构会静默失效。**既有、本次未修：** `verify-note-anchors.ts` 存在历史笔记违规，不能直接用其退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `3112674` `d22e413` `7870405` `5cadaf2`
