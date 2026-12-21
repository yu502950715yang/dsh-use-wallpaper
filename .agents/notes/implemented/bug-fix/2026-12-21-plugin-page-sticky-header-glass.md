# Agent Note: 插件页固定顶栏补玻璃底

Status: implemented

## Problem

DSH 0.3 的插件管理页在滚动后会把页头收成 sticky 的紧凑顶栏（`header-scroll.ts` 给 `.pageBar` 挂 `data-natural` / `data-compact` / `data-scrolled`）。它用 `.pageBar[data-natural]::before` 的一层 `background: var(--dsw-alias-bg-base)` 挡住下方滚过的列表；壁纸插件把 `--dsw-alias-bg-base` 全部设成 `transparent !important`，这层遮罩也跟着透明了。结果「已安装 / 插件市场 / 发现」和刷新 / 添加插件所在的那一条下，列表文字与卡片直接透出来。

## Decision

- **只补插件页滚动后的 sticky 顶栏**：选择器 `body[data-we-wallpaper][data-we-glass] [data-plugin-body] > [data-plugin-bar][data-natural][data-scrolled]::before`。必须同时有 `data-scrolled`：没滚动时原玻璃带已经提供背景，不需要多一层暗顶栏。非插件页、无壁纸、关闭内容区毛玻璃（`data-we-glass`）时不命中。
- **宽度与圆角对齐全局面板内容列**：`left:50%; right:auto; width:min(1048px,100%); transform:translateX(-50%); border-radius:20px 20px 0 0`。DSH 原 `::before` 跟 pageBar 一样宽（几乎整个主区）；若直接铺底会变成一条比下面的 1048px 玻璃带更宽的深色横条，压暗两侧壁纸。
- **沿用全局面板玻璃的参数**：`background: var(--wp-page-glass-bg)`、`blur(var(--wp-page-glass-blur,10px)) saturate(140%)` + `-webkit-backdrop-filter`。这些变量由 `setChatGlass` 写入、继承自 `mainPanel[data-global-panel]`，和内容列同源同强度。
- **同色叠两层才盖得住**：`mainPanel[data-global-panel]::before` 已经有一层玻璃；顶栏 `::before` 只补一层时，headless 还原页里仍能看到滚动列表的模糊字影（「示例插件 2」）。再加一层同色 `background-image: linear-gradient(var(--wp-page-glass-bg), var(--wp-page-glass-bg))` 后字影消失。主内容列本身不动。
- **锚点不依赖 CSS module 哈希**：用 `data-plugin-body` / `data-plugin-bar` / `data-natural` / `data-scrolled`；header-scroll 的测量克隆会去掉 `data-natural` 且是 `visibility:hidden`，不会受影响。不改 `--dsw-alias-bg-base`，不碰其它全局面板。
- **验证**：`tests/styles.test.ts` 新增「全局面板滚动后的 sticky 顶栏补玻璃底」用例，先红后绿；用 DSH 0.3.0-rc.4 的真实 AppFrame / PluginManagerPage CSS 与插件 CSS 搭了滚动后的插件页 fixture，在 headless Edge 截图核对：修复前列表文字从顶栏下透出，补一层仍有残影，补两层后表头背景均匀。全部 vitest 与 `verify:arch` / `typecheck:tests` 通过。

## Alternatives considered

**把 `--dsw-alias-bg-base` 恢复成不透明**：能恢复 DSH 原生表头遮罩，但所有用它的页面/区域都会盖住壁纸，违背整个壁纸插件的前提。否决。

**不限制宽度，直接给原有 `::before` 上色**：改动最少，但 pageBar 几乎和主区同宽，会多出一条横跨主区的深色带，和 1048px 的居中玻璃列不是同一个形状。否决。

**只补一层玻璃底**：实现最小，但底下的主玻璃已经有一层，单层仍透出可辨的模糊字影；再加一层同色 gradient 才干净。否决。

**只用 backdrop-filter 糊掉 / 用不透明纯色块**：前者不能完全隐藏字形，且多一次大面积模糊；后者像黑板一块，浅色主题还要另配颜色，也与玻璃面板不一致。否决。

**取消 sticky 让页头随滚动消失**：可以绕开透明，但破坏 DSH 原生的折叠/动画交互（header-scroll.ts），不可取。

## Consequences

**收益：** 插件页滚动后固定顶栏不再透出列表文字，宽度与圆角和下面的玻璃带对齐，仍保留半透明玻璃质感；没滚动时保持原样，不增加额外暗带。

**代价：** 依赖 DSH 插件页的 `data-plugin-*` / `data-natural` / `data-scrolled` DOM 契约，上游改动会静默失效；该顶栏实际比下方内容列更厚（主玻璃带 + 顶栏两层），亮色壁纸下会更暗，这是完全盖住滚动内容的代价。`backdrop-filter` 与 `mainPanel::before` 的模糊叠加（原全局面板已经有一层）。**既有、本次未修：** `verify-note-anchors.ts` 基线存在历史笔记违规，不能直接用其退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `e0c07c9`
