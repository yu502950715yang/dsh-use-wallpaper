# Agent Note: Windows 窗口标题栏复用侧栏底色

Status: implemented

## Problem

用户红框里的最顶部那一条不是会话标题栏，而是 Windows 窗口标题栏（「应用 / 编辑」菜单 + 窗口按钮所在的带）。DSH 的 `AppFrame` 用 `[data-windows-titlebar] .frame::before` 画它，背景只有一层 `--dsw-specific-sidebar-fill`。插件给左侧栏的 fill 是半透明（深色 40% / 浅色 50%），而侧栏实际是 `sidebarCol` + `SidebarRoot.root` 两层叠加，所以窗口标题栏比侧栏浅、壁纸星星透得更明显，用户反馈「显示不一样」。

## Decision

- **在 DSH 画窗口标题栏的那个伪元素上叠两层**：`html[data-windows-titlebar] body[data-we-wallpaper] #root [style*="grid-template-columns"]::before` 写 `background-color` + 同色 `linear-gradient`（都是 `var(--dsw-specific-sidebar-fill)`）。不新增 token / 设置、不加 `backdrop-filter`、不依赖 `data-we-glass`。
- **锚点复用既有透明化规则**：插件原本就用 `body[data-we-wallpaper] #root [style*="grid-template-columns"]` 把 AppFrame 的 `background` 透明化（`!important`）；这里用同一元素再加 `html[data-windows-titlebar]` 门控。不改 `frame` 自身的背景（否则整个中间窗格都会多一层 fill）。
- **只命中 Windows 桌面**：`data-windows-titlebar` 由 Desktop preload 写在 `<html>` 上，Web GUI 没有这条标题栏、也不会命中。
- **和[会话标题栏](./2026-12-18-conversation-header-fill.md)是两条栏**：2026-12-18 修的是会话页 `<header>`（会话标题、模式 / 费用标签、右上操作图标）；这里是最上面的窗口标题栏。两条都按侧栏的两层 fill 叠法处理。
- **验证**：`tests/styles.test.ts` 新增「Windows 窗口标题栏（frame::before）也叠侧栏同款两层底」断言，先红后绿；用 DSH 0.3.0-rc.4 的真实主题 / AppFrame / SidebarRoot / 会话 CSS + 插件 CSS 做同灰底 headless 页面，`::before` 标题栏与侧栏像素一致（深色 `(87,88,91)` vs `(87,87,91)`，仅 1 通道舍入；浅色都是 `(241,241,241)`）。

## Alternatives considered

**把侧栏改为单层 fill**：能少写一条 CSS、视觉也更轻，但改变了用户要照着的左侧栏本身；不改侧栏、只对齐标题栏。

**撤销插件对 `frame` 的透明化，让 DSH 原背景恢复**：这样标题栏的 `::before` 会叠在 frame 的 fill 上变成两层，但整个中间窗格都会多一层 fill，压暗壁纸并影响所有内容，范围过大。否决。

**用 `backdrop-filter` 把标题栏做成模糊玻璃**：标题栏很矮、成本低，但沿用输入框 / 侧栏的口径（2026-10-08 合成层抖动前科），而且用户要的是「像左侧菜单栏」的纯色半透明，不需要模糊。否决。

**新增设置开关 / 强度**：与[会话标题栏笔记](./2026-12-18-conversation-header-fill.md)一致：侧栏没有这个旋钮，先用现成 token；需要时再说。

## Consequences

**收益：** 窗口标题栏与左侧栏叠出同样的底色，菜单文字在亮壁纸上更清楚；不压暗壁纸、不动布局。

**代价：** 依赖 DSH 的 Windows 标题栏结构（`frame` 带内联 `grid-template-columns`，且 `::before` 由 DSH 的 CSS 建立）；上游改结构会静默失效，需要 headless 计算样式验收兜底。等效不透明度由侧栏 token 的两层叠加决定（深色约 64% / 浅色约 75%）。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `5350c2f`
