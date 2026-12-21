# Agent Note: 插件页滚动后顶栏整行复用侧栏底色

Status: implemented

## Problem

DSH 0.3 的插件管理页把页头放进滚动容器 `[data-plugin-body]` 里，页头 `.pageBar[data-plugin-bar]` 由 `header-scroll.ts` 量完尺寸后挂 `data-natural`，并在滚动时维护 `data-scrolled`（`scrollTop > 0`）、`data-compact`（滚到收拢阈值）和 `--plugin-header-paint-height`（从完整页头高度缩到紧凑条高度）。`.pageBar[data-natural]::before` 是那层挡滚动内容的底，DSH 原生用 `background: var(--dsw-alias-bg-base)`；壁纸插件把 `--dsw-alias-bg-base` 设成 `transparent !important`，底没了，滚动后列表文字、卡片会从顶栏下透出来。而初始未滚动时页头在文档流里，没有东西需要遮，不该平白多出一条深色顶栏。

## Decision

- **只在滚动后出现**：选择器 `body[data-we-wallpaper][data-we-glass] [data-plugin-body] > [data-plugin-bar][data-natural][data-scrolled]::before`。用 `data-scrolled` 而不是 `data-compact`：前者在 `scrollTop > 0` 就置位，正是内容开始钻到页头下面的时刻；`data-compact` 要等收拢到阈值才置位，中间那段仍会漏出滚过的列表。`offset === 0` 时无 `data-scrolled`，规则不命中，页面保持原来的居中玻璃列。
- **整行铺满，不要只盖 1048px 内容列**：规则不设 `width` / `left` / `transform` / `border-radius`，沿用 DSH 原伪元素的 `inset: 0 0 auto` 与 pageBar 全宽 —— 顶栏从侧栏边界到窗口右缘是一整条同色，和聊天页标题栏一样宽。高度继续由 DSH 的 `--plugin-header-paint-height` 控制，滚动收拢时跟着页头缩短。
- **用聊天页标题栏的侧栏底色配方（三层 + 模糊）**：`background-color: var(--dsw-specific-sidebar-fill)`，叠两个同色 `background-image: linear-gradient(var(--dsw-specific-sidebar-fill), var(--dsw-specific-sidebar-fill))`，再加 `backdrop-filter: blur(var(--wp-page-glass-blur,10px)) saturate(140%)`（含 `-webkit-`）。顶栏下面在全局面板里还有 `mainPanel::before` 的居中玻璃带（中间比两侧多一层），滚动内容也在后面；只叠一两层侧栏 fill 时仍能看到列表字影、且中间比两侧深。三层（等效不透明度约 78%）加模糊后整条基本均匀、字影不再可辨。不新增 token，深浅主题跟着现有 `--dsw-specific-sidebar-fill` 与页面玻璃模糊变量走。
- **只命中插件页顶栏**：锚点用稳定的 `data-plugin-body` / `data-plugin-bar` / `data-natural` / `data-scrolled`，并用子组合符只选 pageBody 的直接子元素；header-scroll 的测量克隆会去掉 `data-natural` 且 `visibility:hidden`，不受影响。无壁纸、关闭内容区毛玻璃（`data-we-glass`）、非插件页都不命中；不改 `--dsw-alias-bg-base`，不碰其它全局面板。
- **验证**：`tests/styles.test.ts` 的「全局面板顶栏滚起来才出现，整行铺满侧栏底色（2026-12-21）」先红后绿，并断言不存在未门控的 `[data-natural]::before` 规则；用 DSH 0.3.0-rc.4 的真实 AppFrame / PluginManagerPage CSS + 插件 CSS 在 headless Edge 还原滚动后与未滚动两种页面，核对计算样式：未滚动 `::before` 的 `background-color` 仍是透明（原玻璃列），滚动后为三层侧栏 fill + 全宽（1385px）无圆角，截图是一整条同色。

## Alternatives considered

**只在中间 1048px 内容列上盖页面玻璃（第一版）**：能遮住滚动内容并沿用全局面板玻璃带，但两侧仍露出明亮壁纸，顶部只是中间一条有色，不是聊天页标题栏那样整行同色；用户反馈「应该像聊天区域那样，上面一整行都是一个颜色」。否决。

**不门控 `data-scrolled`，只要有 `data-natural` 就常驻整行底色（第二版）**：实现最简，但初始页面也多出一条深色顶栏；用户明确「一开始应该是没有的，页面向下滚才出现」。否决。

**改成只在 `data-compact` 时出现**：看起来只在收成短条后才有顶栏，但 `0 < scrollTop < 收拢阈值` 的中间段没有底色，列表照样从收缩中的页头下透出。`data-scrolled` 才和「内容开始滚到页头下面」的时刻对齐。否决。

**用 `--wp-page-glass-bg` 铺满整行**：颜色和下面内容列的玻璃一致，但少了上面那条玻璃带后两侧和中间仍不同深浅，且和聊天页标题栏的侧栏底色不是一个颜色。否决，改用 `--dsw-specific-sidebar-fill`。

**恢复 `--dsw-alias-bg-base` 为不透明 / 用不透明纯色块**：能完全遮住内容并保证一个颜色，但会让所有用该 token 的页面盖住壁纸；纯色块像黑板一块、浅色主题还要另配颜色。否决。

**只靠 `backdrop-filter` 糊掉、不叠色**：字影无法完全隐藏，且与聊天页标题栏的底色不一致。否决。**取消 sticky 让页头随滚动消失**：破坏 DSH 原生的折叠 / 动画交互（header-scroll.ts）。否决。

## Consequences

**收益：** 插件页初始保持原样（中间玻璃列，无额外顶栏）；一旦页面开始向下滚动，收缩中的页头变成从侧栏边界到右缘整行同色，和聊天页标题栏同一套侧栏底色，滚动内容不再透出。

**代价：** 依赖 DSH 插件页的 `data-plugin-*` / `data-natural` / `data-scrolled` DOM 契约与 `--plugin-header-paint-height`，上游改动会静默失效。顶栏叠了三层侧栏底色 + `backdrop-filter`，比下方内容列更厚：深色下等效不透明度约 78%，滚起来后中间还会叠到主玻璃带，看起来比别的栏更深、更实。**既有、本次未修：** `verify-note-anchors.ts` 基线存在历史笔记违规，不能直接用其退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `e0c07c9` `22522c3` `30584c7`
