# Agent Note: 插件页顶栏整行复用侧栏底色

Status: implemented

## Problem

DSH 0.3 的插件管理页在滚动后会把页头收成 sticky 的紧凑顶栏（`header-scroll.ts` 给 `.pageBar` 挂 `data-natural` / `data-compact` / `data-scrolled`）。它用 `.pageBar[data-natural]::before` 的一层 `background: var(--dsw-alias-bg-base)` 挡住下方滚过的列表；壁纸插件把 `--dsw-alias-bg-base` 全部设成 `transparent !important`，这层遮罩也跟着透明了。结果「已安装 / 插件市场 / 发现」和刷新 / 添加插件所在的那一条下，列表文字与卡片直接透出来。

## Decision

- **整行铺满，不再只盖 1048px 内容列**：选择器 `body[data-we-wallpaper][data-we-glass] [data-plugin-body] > [data-plugin-bar][data-natural]::before`。不设 `width` / `left` / `transform` / `border-radius`，沿用 DSH 原伪元素的 `inset: 0 0 auto` 与 pageBar 全宽 —— 从侧栏边界到窗口右缘是一整条同色顶栏，和聊天页标题栏一样宽。不按 `data-scrolled` 门控：滚动前后都是这一条，仍由 DSH 的 `--plugin-header-paint-height` 控制当前高度（收起来时就是紧凑条）。
- **用聊天页标题栏的侧栏底色配方（三层 + 模糊）**：`background-color: var(--dsw-specific-sidebar-fill)`，叠两个同色 `background-image: linear-gradient(var(--dsw-specific-sidebar-fill), var(--dsw-specific-sidebar-fill))`，再加 `backdrop-filter: blur(var(--wp-page-glass-blur,10px)) saturate(140%)`（含 `-webkit-`）。层数少了不行：顶栏下面在全局面板里还有 `mainPanel::before` 的居中玻璃带（中间比两侧多一层），滚动内容也在后面；两层侧栏 fill 仍能透出列表文字、且中间比两侧深。三层（等效不透明度约 78%）加模糊后整条基本均匀、字影不再可辨。不新增 token，深浅主题都跟着现有的 `--dsw-specific-sidebar-fill` 与页面玻璃模糊变量走。
- **只命中插件页顶栏**：锚点用稳定的 `data-plugin-body` / `data-plugin-bar` / `data-natural`，并用子组合符只选 pageBody 的直接子元素；header-scroll 的测量克隆会去掉 `data-natural` 且 `visibility:hidden`，不受影响。无壁纸、关闭内容区毛玻璃（`data-we-glass`）、非插件页都不命中；不改 `--dsw-alias-bg-base`，不碰其它全局面板。
- **验证**：`tests/styles.test.ts` 的「全局面板顶栏整行用侧栏底色（2026-12-21）」先红后绿；用 DSH 0.3.0-rc.4 的真实 AppFrame / PluginManagerPage CSS + 插件 CSS 在 headless Edge 还原滚动后与未滚动两种插件页，截图核对：修前列表文字透出；初版 1048px 居中玻璃只有中间一块、被用户否决；整行两层侧栏底 + blur 仍有字影且中心偏深；最终整行三层 + blur 在两种状态下都是一整条同色。

## Alternatives considered

**只在中间 1048px 内容列上盖页面玻璃（初版做法）**：能遮住滚动内容并沿用全局面板玻璃带，但两侧仍露出明亮壁纸，顶部只是中间一条有色，不是聊天页标题栏那样整行同色；用户直接反馈「应该像聊天区域那样，上面一整行都是一个颜色」。否决。规则全部退掉 width / left / transform / 圆角，玻璃色也换成聊天页顶栏的侧栏 fill。

**只在滚动后补（初版门控 `data-scrolled`）**：没滚动时保持原样，改动面最小；但顶栏时有时无，与聊天页常驻的标题栏不一致。改为 `data-natural`（测量完成后）即生效。

**用 `--wp-page-glass-bg` 铺满整行**：颜色和下面内容列的玻璃一致，但少了上面那条玻璃带后两侧和中间仍不同深浅，且和聊天页标题栏的侧栏底色不是一个颜色。否决，改用 `--dsw-specific-sidebar-fill`。

**恢复 `--dsw-alias-bg-base` 为不透明 / 用不透明纯色块**：能完全遮住内容并保证一个颜色，但会让所有用该 token 的页面盖住壁纸；纯色块像黑板一块、浅色主题还要另配颜色。否决。

**只靠 `backdrop-filter` 糊掉、不叠色**：字影无法完全隐藏，且与聊天页标题栏的底色不一致。否决。

**取消 sticky 让页头随滚动消失**：可以绕开透明，但破坏 DSH 原生的折叠 / 动画交互（header-scroll.ts）。否决。

## Consequences

**收益：** 插件页顶栏（收起来后的标签 / 操作条，以及未滚动时的页头）从侧栏边界到右缘整行同色，和聊天页的标题栏同一套侧栏底色；滚动内容不再透出，宽度形状也一致。

**代价：** 依赖 DSH 插件页的 `data-plugin-*` / `data-natural` DOM 契约，上游改动会静默失效。顶栏叠了三层侧栏底色 + `backdrop-filter`，比下方内容列更厚：深色下等效不透明度约 78%，亮色壁纸下中间还会叠到主玻璃带，看起来比别的栏更深、更实；未滚动时插件页也会多一条深色顶区（为了与聊天页一致）。**既有、本次未修：** `verify-note-anchors.ts` 基线存在历史笔记违规，不能直接用其退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `e0c07c9` `22522c3`
