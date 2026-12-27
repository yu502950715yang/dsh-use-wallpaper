# Agent Note: 插件页改版后的壁纸可读性与统一表面

Status: implemented

## Problem

DSH 0.4.0-rc.1 把插件管理页重构为两栏工作区（`MyPluginsWorkspace` 列表 + `UnifiedPluginDetail` 统一详情），DOM 与类名整体换新：已安装列表项从 `li[data-plugin-package]` 变成 `div[data-plugin-package]`，详情头部不再是 `[data-plugin-detail] [class*="detailMain"]` 而是 unified `hero`。壁纸插件给旧插件页卡片补底的规则只认旧锚点，全部失配；页面本身又依赖 `--dsw-alias-bg-base` 铺底，而壁纸模式把这个 token 置为 `transparent`，于是 sticky 顶栏、左列导航、右列详情连同旧卡片一起整片透出壁纸，文字直接压在壁纸上。0.4.0 的插件管理页 CSS 里读这个 token 的背景有三处：`.pageBody > .pageBar.pageBarWorkspace`、`.navigation[data-mobile] .searchHeader`、`.mobileBar`。

用户反馈又指出两点材质不一致：顶栏补成常驻 92% 近实底后与 62%/72% 的整块工作区底割裂；旧版全局面板居中毛玻璃带（`mainPanel[data-global-panel]::before`，只在 `data-we-glass` 时出现）仍叠在中间，只有中间一块发糊。

## Decision

- **新版工作区整块一张卡底**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body] > [class*="myWorkspace"]{background:var(--wp-card-bg);border-radius:0 0 14px 14px}`。`myWorkspace` 是新版专属类名；`--wp-card-bg` 沿用旧版插件卡的浅 `.72` / 深 `.62`，作为工作区唯一承载面覆盖左列导航与右列详情。顶角不圆是为了和下方同底顶栏拼成一整块表面，底角保留 14px。旧版规则原样保留。
- **「我的」工作区页顶栏与工作区同底同色**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body]:has(> [class*="myWorkspace"]) > [data-plugin-bar][class*="pageBarWorkspace"]` 用 `background:var(--wp-card-bg)`，并加 `container-type:inline-size scroll-state`（保留原生 `plugin-page-bar` 命名容器查询）。滚动到吸附前它与卡片同色同底；吸附时由 `::before`（absolute inset 0、z-index:-1）在 `@container scroll-state(stuck: top)` 内叠同色系近实底：浅 `rgba(255,255,255,.92)` / 深 `rgba(16,18,24,.92)`，只提高不透明度防止滚动内容穿过。非工作区 tab（发现页等）没有工作区卡片，保留通用近实底（浅 `rgba(255,255,255,.92)` / 深 `rgba(24,26,30,.92)`）。
- **去掉工作区页中间的旧毛玻璃带**：`body[data-we-wallpaper][data-we-glass] [class*="mainPanel"][data-global-panel]:has([data-plugin-panel] [class*="myWorkspace"])::before{display:none}`。限定在含 `myWorkspace` 的全局面板；非工作区 tab 的旧毛玻璃保持原样。
- **紧凑布局单独兜底**：`[class*="navigationShell"][data-mobile] [class*="searchHeader"]` 与 `[class*="mobileBar"]` 也读 `bg-base`，在壁纸模式改回 `--wp-card-bg`。
- **复位新版里仍会命中的旧补丁**：旧规则 `[class*="pageTitle"]` 的 chip 底、`[data-plugin-rows]` 内 `sectionHead` 的 chip 底与 `li[data-plugin-row]` 的行卡在新版工作区里已由大卡底替代；限定在大卡/顶栏/`data-plugin-rows` 内复位为透明背景与原生 `padding:12px 2px`，避免卡中卡。旧版（≤0.3）选择器完全不命中这些新锚点，行为不变。
- **兼容声明**：`engines.dsh` = `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`（DSH 校验带 `includePrerelease`；`-0` 排除 0.5 预发布）。实测 DSH semver：0.2.0-rc.1、0.3.0-rc.4、0.4.0-rc.1、0.4.9 通过，0.5.0-rc.1 不通过。当前提交未 bump 版本号，发布时以新版本 + `index.json` 条目落地。
- **验证**：`tests/styles.test.ts` 的「DSH 0.4.0-rc.1 插件页改版…」断言所有规则；`e2e:plugin-workspace` 用从 app.asar 提取的真实 0.4.0 主题 CSS + 插件管理页三个 CSS module + 插件真实 CSS，在 headless Edge（Chromium 152）实测：深/浅主题静止时 `barBg == workspaceBg`、顶栏 `::before` 透明；`scrollTop=320` 吸附后 overlay 为 `rgba(16,18,24,.92)` / `rgba(255,255,255,.92)`；工作区页 `mainPanel::before` 计算 `display:none`；非工作区 tab 对照仍保留毛玻璃带（display:block）和 `.92` 顶栏；紧凑布局、旧补丁复位、无壁纸对照通过。桌面窗口截图授权在本次会话不可用，真机整页外观待用户刷新后复验。

## Alternatives considered

**把 `--dsw-alias-bg-base` 在有壁纸时改回不透明。** 一行就能让新插件页恢复原生底，但会同时影响所有依赖该 token 的页面与弹层，壁纸不再透出；旧版有意把它设成 transparent，否决。

**顶栏常驻 92% 近实底（上一版实现）。** 实现最简单、滚动内容绝不会穿过，但用户反馈「我的/发现」与下方 62%/72% 工作区是两种材质，割裂明显；最终改为静止同底、吸附时才叠近实底，否决常驻实底。

**让顶栏放弃 sticky、随内容滚动。** 可以纯 CSS 做到同底且无穿透，但会失去滚动时切换「我的/发现」和刷新/添加插件的入口，破坏原生交互，否决。

**给左列导航和右侧详情分别补卡底。** 更贴近「一块块卡片」的旧观感，但需要多组类名锚点、两栏之间会出现缝隙/深浅叠加，且与 0.4.0 原生「一体页面」的观感不一致；整块工作区一张底已足够可读，否决。

**改写旧锚点规则以兼容新版。** 旧规则依赖 `li[data-plugin-package]` 等元素形态；新版工作区详情头部根本没有 `detailMain`，无法靠改元素选择器补全所有区域，且需改旧规则/旧测试文本。选择只新增 0.4.0 规则，旧规则原样保留，否决。

**直接修改 DSH 安装包内的插件管理页 CSS，或保留顶部/中间旧材质。** 前者会被升级覆盖且破坏原生；后者正是本次用户反馈的不一致，否决。

## Consequences

**收益：** 0.4.0-rc.1「我的」插件页在壁纸下是一种统一材质：顶栏与工作区同一张半透明底，静止时无缝连成一块（顶栏只保留原生部分隔线）；滚动吸附时才变为同色系近实底，不牺牲可读性；中间的旧全局面板毛玻璃带被移除，壁纸在整块卡片后均匀透出。非工作区 tab、旧版 0.2/0.3、无壁纸路径不受影响。

**代价：** 新规则依赖 0.4.0 的 DOM 类名片段（`myWorkspace`、`pageBarWorkspace`、`navigationShell` 等）与 `data-plugin-body` / `data-plugin-rows` 等属性；顶栏吸附态依赖 Chromium 的 `@container scroll-state(stuck: top)`（0.4.0-rc.1 桌面内核 Chromium 152 与校验 Edge 152 均支持），DSH 后续改版可能再次静默失配，需随升级复验；复位规则把原生 `.row` 的 `padding:12px 2px` 写死。整块工作区底仍只有 62%/72%，亮壁纸透出的人物区域上，左侧小号灰字与第三方插件自身灰字对比度仍偏低（下一步可提高卡片底不透明度）。**既有、本次未修：** `npm run e2e:card` 的 CSS 提取仍按 0.3 产物格式，在 0.4.0-rc.1 上取不到样式（与本次改动无关）；`npm run check:release` ④ 因版本未 bump、`index.json` 仍记录已发布的 1.3.0 旧 engines 而失败，发布新版本时一并更新；`verify-note-anchors.ts` 有历史笔记基线违规。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `0ac50ce` `6b2cdc6` `bdd6d6d`
