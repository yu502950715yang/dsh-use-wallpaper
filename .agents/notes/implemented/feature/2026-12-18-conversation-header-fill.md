# Agent Note: 会话标题栏底色与视图标签可读性

Status: implemented

## Problem

有壁纸时 DSH 会话页顶部的 `<header>`（会话标题、模式/费用标签、右上操作图标、下方视图标签）没有自己的底色，直接压在高亮或花纹复杂的壁纸上，文字发虚。左侧栏由 `AppFrame.sidebarCol` 与 `SidebarRoot.root` 两层 `--dsw-specific-sidebar-fill` 半透明底叠加，所以同样壁纸下菜单文字清晰。用户圈出标题栏，要求「像左侧菜单栏一样」处理。后来标题栏补到与侧栏一致的两层后，亮白壁纸字（截图里的「2026」）仍会透出 36%：13px 的视图标签行（对话 / 轨迹 / …）背景从深蓝变成约 108 灰，蓝色 / 灰色标签对比度只剩约 2.3–2.5，看不清。

## Decision

- **只给非空白会话的标题栏加底，叠三层同色侧栏 fill + 同源模糊**：选择器 `body[data-we-wallpaper] header[data-window-drag]:has(> [data-conversation-header-leading]):has(nav)`；`background-color: var(--dsw-specific-sidebar-fill)`，叠两个同色 `background-image: linear-gradient(...)`，再加 `backdrop-filter: blur(var(--wp-glass-blur,14px)) saturate(140%)`（含 `-webkit-`）。侧栏的视觉是两层侧栏 fill；标题栏最初用两层对齐它，但亮壁纸白字仍透出 36%。加到三层（等效约 78%）加模糊后，还原页最亮残留从约 108 降到 72 灰，和全局面板顶栏同一配方。无壁纸不命中；不新增 token / 设置。
- **不依赖内容区毛玻璃开关**：`data-we-glass` 只控制消息列 / 面板页 / 会话面板；标题栏只要有壁纸（`data-we-wallpaper`）就生效。模糊读 `--wp-glass-blur`（由 `setChatGlass` 写在 documentElement；关毛玻璃时 fallback 14px），底色不读 `--wp-glass-bg`。
- **视图标签字色提亮**：`body[data-we-wallpaper] [data-conversation-tabs] [role="tab"]` 用 `var(--dsw-alias-label-secondary)`（深色 207,211,214）；选中态 `[role="tab"][aria-selected="true"]` 用 `color-mix(in srgb, var(--dsw-alias-state-business-primary) 60%, var(--dsw-alias-label-primary))`（深色约 173,202,253）保留品牌蓝，选中下划线由 DSH 原样保留。最亮残留背景 72 下，选中 / 未选中对比度从原先的 2.25 / 2.45 提到约 5.5 / 6.1。
- **锚点不用旧 CSS module 哈希**：DSH 0.3.0-rc.4 的标题栏类名是 `an3WzG_header`，旧的 `[class*="wSkVaW_header"]` 文案规则已不命中（保留不动）。新规则用组件源码里的稳定属性：`<header data-window-drag>` 的直接子元素 `[data-conversation-header-leading]` 标识会话标题栏，`nav` 标识非空白会话（空白首页不铺条）；标签用 `[data-conversation-tabs]` 与 ARIA 的 `role="tab"` / `aria-selected`。
- **不是最顶部的 Windows 窗口标题栏**：那一条由 `AppFrame` 的 `frame::before` 绘制，另见 [Windows 窗口标题栏底色](./2026-12-21-windows-titlebar-fill.md)。
- **落实与验证**：规则在 `src/client/styles.ts`，样式文本单测在 `tests/styles.test.ts`（先红后绿）；另用 DSH 0.3.0-rc.4 真实主题、AppFrame、SidebarRoot、会话 CSS 与插件 CSS 在 headless Edge 还原「白字 2026 压在标签后面」的页面：两层时 2026 清楚透出、标签发灰；三层 + 模糊后 2026 成为暗底上的模糊残影，标签字色提亮后清晰可读（最亮像素统计与颜色计算见上）。早先的叠层 / 计算样式场景（深浅主题、关毛玻璃、无壁纸、空白会话、其它 `data-window-drag` 页头）仍通过。

## Alternatives considered

**把标题栏并入 `data-we-glass` 的内容区毛玻璃（用 `--wp-glass-bg`）**：能沿用强度滑杆，但 [2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 已否决「整块主区含标题栏」的玻璃（会把壁纸糊掉、且更透）；最终借的只是模糊，底色仍是侧栏 fill。

**新增「标题栏底色」开关 / 强度**：更可调，但侧栏本身没有这个设置；默认即要可读，先用现成 token（YAGNI）。

**只提亮文字、不压底**：在 108 灰的最亮处，普通蓝和 tertiary 灰都只有 2.3–2.5；把非选中改成近白也刚好 5.0，选中蓝要接近白才够，会失去蓝色选中态；所以同时压暗背景。

**只靠文字阴影**：能提升观感但挡不住亮白 2026 的对比度波动，且容易在 DSH 自带按钮上发脏。

**停在两层（与侧栏一致）/ 只叠一层**：保持「和侧栏完全一样」最省事，但用户截图已证明 13px 标签在亮白壁纸字上读不清；一层更浅。最终选可读性：标题栏比侧栏深（78% vs 64%）并带模糊。

**用不透明纯色块 / 恢复 `--dsw-alias-bg-base`**：能彻底遮住，但失去壁纸质感，浅色主题还要另配颜色；否决。

## Consequences

**收益：** 会话标题栏 / 视图标签在亮白壁纸后仍清晰可读（对比度约 5.5 / 6.1），选中态仍有品牌蓝与下划线；三层侧栏 fill + 模糊和全局面板顶栏同一配方；不新增设置、不改布局、不改 DSH 的 tab 交互。

**代价：** 标题栏比左侧栏更不透明（等效约 78% vs 64%）并带 `backdrop-filter`（较大区域每帧一次的模糊开销，和全局面板顶栏相同的取舍），壁纸在其后只剩模糊残影；背景层数增加后若用户希望回到「与侧栏完全一致」，要一起接受亮壁纸下标签的对比度下降。依赖 DSH 0.3 的 DOM 属性与 ARIA 选择器（`data-window-drag` / `data-conversation-header-leading` / `data-conversation-tabs` / `role="tab"` / `aria-selected`），上游改结构会静默失效。**既有、本次未修：** `verify-note-anchors.ts` 存在历史笔记违规，不能直接用它的退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `3112674` `d22e413` `7870405`
