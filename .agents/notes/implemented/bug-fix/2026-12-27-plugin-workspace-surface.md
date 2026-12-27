# Agent Note: 插件页改版后的壁纸可读性补底

Status: implemented

## Problem

DSH 0.4.0-rc.1 把插件管理页重构为两栏工作区（`MyPluginsWorkspace` 列表 + `UnifiedPluginDetail` 统一详情），DOM 与类名整体换新：已安装列表项从 `li[data-plugin-package]` 变成 `div[data-plugin-package]`，详情头部不再是 `[data-plugin-detail] [class*="detailMain"]` 而是 unified `hero`。壁纸插件给旧插件页卡片补底的规则只认旧锚点，全部失配；页面本身又依赖 `--dsw-alias-bg-base` 铺底，而壁纸模式把这个 token 置为 `transparent`，于是 sticky 顶栏、左列导航、右列详情连同旧卡片一起整片透出壁纸，文字直接压在壁纸上。0.4.0 的插件管理页 CSS 里读这个 token 的背景有三处：`.pageBody > .pageBar.pageBarWorkspace`、`.navigation[data-mobile] .searchHeader`、`.mobileBar`。

## Decision

- **新版工作区整块一张卡底**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body] > [class*="myWorkspace"]{background:var(--wp-card-bg);border-radius:14px}`。`myWorkspace` 是新版专属类名；`--wp-card-bg` 沿用旧版插件卡的浅 `.72` / 深 `.62`，作为工作区唯一承载面覆盖左列导航与右列详情，避免逐块补底出现多层色差。旧版规则原样保留。
- **sticky 顶栏独立近实底**：`.pageBarWorkspace` 背景被 `--dsw-alias-bg-base: transparent` 置空，由 `body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body] > [data-plugin-bar][class*="pageBarWorkspace"]` 给浅 `rgba(255,255,255,.92)` / 深 `rgba(24,26,30,.92)`；不依赖 `data-we-glass`，没有新增 `backdrop-filter`。
- **紧凑布局单独兜底**：`[class*="navigationShell"][data-mobile] [class*="searchHeader"]` 与 `[class*="mobileBar"]` 也读 `bg-base`，在壁纸模式改回 `--wp-card-bg`。
- **复位新版里仍会命中的旧补丁**：旧规则 `[class*="pageTitle"]` 的 chip 底、`[data-plugin-rows]` 内 `sectionHead` 的 chip 底与 `li[data-plugin-row]` 的行卡（旧版「包含的组件」样式）在新版工作区里已由大卡底替代；限定在大卡/顶栏/`data-plugin-rows` 内复位为原生透明背景与原生 `padding:12px 2px`，避免卡中卡。旧版（≤0.3）选择器完全不命中这些新锚点，行为不变。
- **兼容声明**：`engines.dsh` = `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`（DSH 校验带 `includePrerelease`；`-0` 排除 0.5 预发布）。实测 DSH semver：0.2.0-rc.1、0.3.0-rc.4、0.4.0-rc.1、0.4.9 通过，0.5.0-rc.1 不通过。当前提交未 bump 版本号，发布时以新版本 + `index.json` 条目落地。
- **验证**：`tests/styles.test.ts` 的「DSH 0.4.0-rc.1 插件页改版…」先红后绿；新增 `e2e:plugin-workspace` 用从 app.asar 提取的真实 0.4.0 主题 CSS + 插件管理页三个 CSS module + 插件真实 CSS，在 headless Edge 计算样式：深色工作区 `rgba(16,18,24,0.62)` / 顶栏 `rgba(24,26,30,0.92)`，浅色 `.72/.92`，紧凑搜索头与 `mobileBar` `.72`，页标题/rows 复位透明，无壁纸对照工作区透明且顶栏保持原生 `rgb(255,255,255)`。桌面窗口截图授权在本次会话不可用，真机整页外观待用户刷新后复验。

## Alternatives considered

**把 `--dsw-alias-bg-base` 在有壁纸时改回不透明。** 一行就能让新插件页恢复原生底，但会同时影响所有依赖该 token 的页面与弹层，壁纸不再透出；旧版有意把它设成 transparent，否决。

**给左列导航和右侧详情分别补卡底。** 更贴近「一块块卡片」的旧观感，但需要多组类名锚点、两栏之间会出现缝隙/深浅叠加，且与 0.4.0 原生「一体页面」的观感不一致；整块工作区一张底已足够可读，否决。

**改写旧锚点规则以兼容新版。** 旧规则依赖 `li[data-plugin-package]` 等元素形态；新版工作区详情头部根本没有 `detailMain`，无法靠改元素选择器补全所有区域，且需改旧规则/旧测试文本。选择只新增 0.4.0 规则，旧规则原样保留，否决。

**直接修改 DSH 安装包内的插件管理页 CSS。** 能恢复原生不透明底，但改动打包副本会被升级覆盖，也破坏其他用户的原生样式；问题根源是壁纸插件的透明化与 DSH 新 DOM 失配，应在插件侧适配，否决。

## Consequences

**收益：** 0.4.0-rc.1 插件页（我的工作区）在壁纸下恢复可读：列表、详情、版本信息在同一张半透明卡上；sticky 顶栏近实底后滚动内容不再穿过；紧凑布局的 sticky 条同样可读；无壁纸时零影响。旧版 0.2/0.3 路径未改。

**代价：** 新规则依赖 0.4.0 的 DOM 类名片段（`myWorkspace`、`pageBarWorkspace`、`navigationShell` 等）与 `data-plugin-body` / `data-plugin-rows` 等属性，DSH 后续改版可能再次静默失配，需随每次升级复验；复位规则把原生 `.row` 的 `padding:12px 2px` 写死。**既有、本次未修：** `npm run e2e:card` 的 CSS 提取仍按 0.3 产物格式，在 0.4.0-rc.1 上取不到样式（与本次改动无关）；`npm run check:release` ④ 因版本未 bump、`index.json` 仍记录已发布的 1.3.0 旧 engines 而失败，发布新版本时一并更新；`verify-note-anchors.ts` 有历史笔记基线违规。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `0ac50ce`
