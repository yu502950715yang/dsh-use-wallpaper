# Agent Note: 壁纸下中间列左上角拉平

Status: implemented

## Problem

DSH 在 Windows 标题栏模式下给 `AppFrame` 的 `.centerCol` 设 `border-radius: var(--dsh-windows-content-radius) 0 0 0`（16px）+ `corner-shape: round` + `overflow:hidden`，背景用 `var(--dsw-alias-bg-base)`。壁纸插件把 `--dsw-alias-bg-base` 设成透明，并用 `#root [style*="grid-template-columns"]{background:transparent!important}` 清掉 frame 的背景，于是中间列左上角那 16px 圆角外面直接露壁纸。聊天页标题栏（两层侧栏 fill）或插件页滚动后的顶栏（三层侧栏 fill）一旦画出矩形底，`overflow:hidden` 就会把矩形左上角按圆角裁掉，缺口里是更亮的壁纸，看起来像一块没盖住的圆弧。用户截图在聊天页和插件页都看到了这一点。

## Decision

- **有壁纸时把中间列这一角拉平**：`body[data-we-wallpaper] [class*="centerCol"]{border-radius:0}`。只消掉圆角裁切，让标题栏 / 插件页滚动顶栏的矩形底盖满左上角；不依赖 `data-we-glass`，聊天页和插件页一起生效。
- **只动 `border-radius`，不改中间列背景**：`centerCol` 仍然透明，`overflow:hidden` 不动（继续做矩形裁切），布局宽度、圆角以外的行为都不变；没有壁纸时这条规则不命中，原生 16px 圆角保持。
- **锚点用 DSH 的 CSS module 类名后缀 `centerCol`**（与 `_column`、`mainPanel` 的既有做法一致）：DSH 没有给中间列挂稳定的 `data-*` 属性，这一角只能按组件类名定位。上游改类名时规则会静默失效，圆弧缺口会回来。
- **既有测试收窄**：原「插件页卡片补底不碰共用中间列」的 `not.toMatch(/centerCol/)` 改成只禁止给 `centerCol` 挂背景；圆角修正本身是独立的一条规则。
- **验证**：`tests/styles.test.ts` 新增「壁纸下中间列左上角拉平（2026-12-21）」先红后绿；用 DSH 0.3.0-rc.4 的真实 AppFrame CSS + 插件 CSS 在 headless Edge 核对：修复后 `.centerCol` 的 `borderTopLeftRadius` 是 `0px`；聊天页（灰底 fixture）左上角像素从原壁纸色变成和标题栏一致 `(88,89,91)`，插件页滚动顶栏左上角 `(28,32,45)` 与顶栏内部同色，不再有亮楔形。

## Alternatives considered

**在圆角缺口后面补一块侧栏底色的方形色块**：能保留原生圆角轮廓，但要根据 `--dsh-windows-sidebar-width` / 标题栏高度精确对齐一个 16px 的底层补丁，侧栏折叠/拖宽都可能错位；而且标题栏本身就是侧栏底色，补齐后和「方形角」视觉等价。否决，直接拉平更小更稳。

**恢复 `frame` 的 `background: var(--dsw-specific-sidebar-fill)` 让圆角下露出侧栏底色**：只要补回 DSH 的 frame 背景，缺口就自然有色，但 `centerCol` 背景透明后这层 fill 会铺到整个中间区，改变所有页面的壁纸亮度和既有叠层计数。否决。

**在整个 frame 上把 `--dsh-windows-content-radius` 设成 0**：也能让 `centerCol` 变方，但同一个变量还被右侧栏全屏面板的左上角圆角使用，影响面比只改 `centerCol` 大。否决。

**把 `overflow:hidden` 改成 visible**：能绕过裁切，但可能放内容溢出并破坏布局约束。否决。

**保留它（原生 DSH 的圆角设计）**：在无壁纸的原生主题里圆角外是背景色；壁纸模式把背景设透明后缺口露的是高对比壁纸，用户已明确当作「背景没被覆盖」的缺陷。否决。

## Consequences

**收益：** 聊天页标题栏和插件页滚动后的整行顶栏左上角不再缺一块，深色条从侧栏边界开始完整铺满；没有新增设置、没有改变叠层与布局。

**代价：** 有壁纸时 Windows 的中间列左上角不再保留 DSH 原生 16px 圆角（只在这模式下）；规则依赖 CSS module 类名后缀 `centerCol`，上游改名会静默失效。**既有、本次未修：** `verify-note-anchors.ts` 基线存在历史笔记违规，不能直接用其退出码判断本次笔记。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `b0ed4f5`
