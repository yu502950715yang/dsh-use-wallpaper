# Agent Note: 会话面板（右上「环境」卡）毛玻璃

Status: implemented

## Problem

DSH 新版本在对话区右上多了一块 Session 面板（`[data-session-panel]`，内置 Environment section 加其它插件注册的行，如「子智能体」）。它用 `.panel` 的不透明底 `--dsw-alias-bg-layer-1` + `--dsw-elevation-panel` 画成实心深色卡，在有壁纸的聊天页里像一块贴在壁纸上的砖。用户要求它跟中间对话区一致地呈毛玻璃。

## Decision

- **默认玻璃，不等开关**：有壁纸（`body[data-we-wallpaper]`）就生效——半透明底 + 渐变内高光 + 1px 边。对话区的玻璃默认是关的（§5.47），若面板也只在开关里浮现，用户开着壁纸却看不到任何变化，与「改成毛玻璃」的诉求直接冲突。
- **默认不加 `backdrop-filter`**：沿用输入框口径（2026-10-08 记录：桌面端「有壁纸 + 输出中」时它会引发滚动条闪现与样式跳动），底色不透明度 `.62` 补偿模糊的缺失。
- **开「对话区毛玻璃」后同源**：`body[data-we-glass]` 时改读 `--wp-glass-alpha` / `--wp-glass-blur`，与消息列、面板页共用同一组强度变量，强度滑杆一动一起变。
- **锚点用 `data-session-panel`**：DSH 给面板挂了稳定属性（值 = `docked` / `overlay`），不依赖 `.panel` 的 CSS module 哈希。
- **只补三边边框**：面板自带 `border-right: 2px` 透明是滚动条留白（`padding` 按它计算），写 `border` 简写会把它冲掉、滚动条右移 1px。

**同日后续**：用户把「内容区毛玻璃」默认改为开、强度默认 20（见 [2026-11-16 笔记](./2026-11-16-chat-column-glass.md) 的 Errata）。因此面板默认呈现为 32% 底 + 6px 模糊；上文的 62% 无模糊那一档，只在用户手动关掉内容区毛玻璃时才会出现。

## Alternatives considered

**只挂在 `data-we-glass` 下（严格零回归）**：改动面最小、符合既有「不开设置时零命中」纪律，但用户当前没开对话区玻璃，等于改了看不见——否决。

**做成独立设置开关**：多一个用户几乎不会去开的旋钮，而「一致」本来就有现成的强度变量可复用——先否决，需要时再加。

**默认就加 `backdrop-filter`**：视觉最接近「真毛玻璃」，但绕过了 2026-10-08 的桌面端合成层结论——否决。

## Consequences

**收益：** 面板不再是一块实心砖；深浅主题各一套值；开对话区玻璃后与消息列同强度，观感统一。

**代价：** 默认态不再是「与现状逐字节等价」，这是有意放宽（见 Decision 第一条）；面板是 `overflow-y: auto` + 圆角的容器，玻璃底与滚动条叠加的渲染成本尚未真机实测；面板宽 280–360px，比消息列小得多，风险面可控。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `ec081a1`
