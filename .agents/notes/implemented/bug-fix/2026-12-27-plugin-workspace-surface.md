# Agent Note: 插件页改版后的壁纸可读性与统一表面

Status: implemented

## Problem

DSH 0.4.0-rc.1 把插件管理页重构为两栏工作区（`MyPluginsWorkspace` 列表 + `UnifiedPluginDetail` 统一详情），DOM 与类名整体换新：已安装列表项从 `li[data-plugin-package]` 变成 `div[data-plugin-package]`，详情头部不再是 `[data-plugin-detail] [class*="detailMain"]` 而是 unified `hero`。壁纸插件给旧插件页卡片补底的规则只认旧锚点，全部失配；页面本身又依赖 `--dsw-alias-bg-base` 铺底，而壁纸模式把这个 token 置为 `transparent`，于是 sticky 顶栏、左列导航、右列详情连同旧卡片一起整片透出壁纸，文字直接压在壁纸上。0.4.0 的插件管理页 CSS 里读这个 token 的背景有三处：`.pageBody > .pageBar.pageBarWorkspace`、`.navigation[data-mobile] .searchHeader`、`.mobileBar`。

用户反馈历经三轮：第一轮指出顶栏常驻 92% 近实底与 62%/72% 工作区割裂、中间旧全局面板毛玻璃带不一致；第二轮指出顶栏改为同上同色后，吸顶瞬间叠 92% 近实底防透字，实际向下滚动时顶栏变成近黑实色；第三轮确认希望保留原生吸顶（原生 `.pageBarWorkspace` 是 `position: sticky; top: 0`），接受吸附时轻微毛玻璃质感。最终实现：把统一半透明表面挂在滚动容器上，原生吸顶的透明顶栏共享这一层底，吸附时只加同色系轻模糊，不叠深色实底。

## Decision

- **统一表面挂在滚动容器上**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body]:has(> [class*="myWorkspace"]){background:var(--wp-card-bg);border-radius:0 0 14px 14px}`。`myWorkspace` 是新版专属类名；`--wp-card-bg` 沿用旧版插件卡的浅 `.72` / 深 `.62`。表面不再挂在 `myWorkspace` 自身，而是挂在包含吸顶顶栏与工作区的 `pageBody` 滚动容器上——顶栏与内容共享同一层底，吸顶时不会因为两层半透明叠加而变暗。旧版规则原样保留。
- **「我的」工作区页顶栏恢复原生吸顶并保持透明**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body]:has(> [class*="myWorkspace"]) > [data-plugin-bar][class*="pageBarWorkspace"]{background:transparent;container-type:inline-size scroll-state}`。不覆盖 `position`（沿用原生 `sticky; top:0; z-index:5`）；`container-type` 保留原生 `plugin-page-bar` inline-size 容器查询并增加 scroll-state。另加 `::before`（absolute inset 0、z-index:-1、pointer-events:none，默认无背景/无滤镜）；仅当 `@container scroll-state(stuck: top)` 命中，给 `::before` 开 `backdrop-filter:blur(16px) saturate(130%)`（含 `-webkit-`）。顶栏本身始终透明、底色始终由同一层 `pageBody` 表面提供，滚动中不换底色、不叠黑；模糊只负责遮住滚过顶栏的内容。
- **非工作区 tab 仍用吸顶近实底**：发现页等没有工作区统一表面，保留 `body[data-we-wallpaper] ... > [data-plugin-bar][class*="pageBarWorkspace"]` 的浅 `rgba(255,255,255,.92)` / 深 `rgba(24,26,30,.92)`。
- **去掉工作区页中间的旧毛玻璃带**：`body[data-we-wallpaper][data-we-glass] [class*="mainPanel"][data-global-panel]:has([data-plugin-panel] [class*="myWorkspace"])::before{display:none}`。限定在含 `myWorkspace` 的全局面板；非工作区 tab 的旧毛玻璃保持原样。
- **紧凑布局单独兜底**：`[class*="navigationShell"][data-mobile] [class*="searchHeader"]` 与 `[class*="mobileBar"]` 也读 `bg-base`，在壁纸模式改回 `--wp-card-bg`。
- **复位新版里仍会命中的旧补丁**：旧规则 `[class*="pageTitle"]` 的 chip 底、`[data-plugin-rows]` 内 `sectionHead` 的 chip 底与 `li[data-plugin-row]` 的行卡在新版工作区里已由统一表面替代；限定在大卡/顶栏/`data-plugin-rows` 内复位为透明背景与原生 `padding:12px 2px`，避免卡中卡。旧版（≤0.3）选择器完全不命中这些新锚点，行为不变。
- **兼容声明**：`engines.dsh` = `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`（DSH 校验带 `includePrerelease`；`-0` 排除 0.5 预发布）。实测 DSH semver：0.2.0-rc.1、0.3.0-rc.4、0.4.0-rc.1、0.4.9 通过，0.5.0-rc.1 不通过。已随 `1.4.0` 发布并写入市场索引。
- **验证**：`tests/styles.test.ts` 的「DSH 0.4.0-rc.1 插件页改版…」断言 `pageBody` 表面、透明顶栏 + 原生吸顶、scroll-state 与 `::before` 轻模糊，且无吸附态深色底。`e2e:plugin-workspace` 用从 app.asar 提取的真实 0.4.0 主题 CSS + 插件管理页三个 CSS module + 插件真实 CSS，在 headless Edge（Chromium 152）实测：深浅主题 `pageBody` 背景为 `rgba(16,18,24,.62)` / `rgba(255,255,255,.72)`、圆角 `0 0 14px 14px`；顶栏静止 `position:sticky; top=0`、`backgroundColor` 透明、`::before` 无底色且 `backdrop-filter:none`；`scrollTop=320` 后顶栏仍 `top=0` 且 sticky，底色与 `::before` 底色仍透明，`::before` 的 `backdropFilter` 包含 `blur(`；工作区页 `mainPanel::before` 为 `display:none`；非工作区 tab 对照保留毛玻璃带、吸顶 `.92` 顶栏；紧凑布局、旧补丁复位、无壁纸对照通过。桌面窗口截图授权不可用，真机外观待用户复验。

## Alternatives considered

**把 `--dsw-alias-bg-base` 在有壁纸时改回不透明。** 一行就能让新插件页恢复原生底，但会同时影响所有依赖该 token 的页面与弹层，壁纸不再透出；旧版有意把它设成 transparent，否决。

**顶栏吸顶并常驻 92% 近实底（第一版）。** 实现最简单、滚动内容绝不会穿过，但用户反馈「我的/发现」与下方 62%/72% 工作区是两种材质，割裂明显，否决。

**顶栏吸顶、静止同底，吸附时叠同色系近实底（第二版）。** 静止时统一了顶栏与卡片，但吸附态实际叠成近黑实底，用户反馈「向下滚动，顶部头会变成黑色」，否决。

**顶栏不吸顶，随内容同底同色滚出（第三版，提交 `ac5e621`）。** 任何滚动位置都保持同一表面、无模糊无叠字，但原生是吸顶的；用户追问并确认「希望吸顶」，不愿牺牲原生导航/操作入口，否决该版。

**顶栏吸顶 + 直接在透明顶栏后透出滚动内容。** 不引入模糊，但滚过去的标题/按钮会与「我的/发现」等标签叠字，可读性差，否决。

**统一表面挂到 `pageBody`，原生吸顶的透明顶栏共享该层底，吸附时仅追加同色轻模糊（当前方案）。** 不增加任何深色底，顶栏与工作区色相一致；代价是滚动吸附时顶栏呈现轻微毛玻璃（用户已确认接受），接受。

**给左列导航和右侧详情分别补卡底。** 更贴近「一块块卡片」的旧观感，但需要多组类名锚点、两栏之间会出现缝隙/深浅叠加，且与 0.4.0 原生「一体页面」的观感不一致；整块工作区一张底已足够可读，否决。

**改写旧锚点规则以兼容新版。** 旧规则依赖 `li[data-plugin-package]` 等元素形态；新版工作区详情头部根本没有 `detailMain`，无法靠改元素选择器补全所有区域，且需改旧规则/旧测试文本。选择只新增 0.4.0 规则，旧规则原样保留，否决。

**直接修改 DSH 安装包内的插件管理页 CSS，或保留顶部/中间旧材质。** 前者会被升级覆盖且破坏原生；后者正是前几轮用户反馈的不一致，否决。

## Consequences

**收益：** 0.4.0-rc.1「我的」插件页在壁纸下始终保持一张统一半透明表面：顶栏、左列导航、右列详情共底；原生吸顶保留，「我的 / 发现」与刷新 / 添加插件在滚动时仍可用；滚动过程中顶栏不再变黑或变暗，仅叠加同色系轻模糊遮住滚过的内容；中间的旧全局面板毛玻璃带被移除，壁纸在整块表面后均匀透出。非工作区 tab、旧版 0.2/0.3、无壁纸路径不受影响。

**代价：** 吸附态依赖 Chromium 的 `@container scroll-state(stuck: top)` 与 `backdrop-filter`（0.4.0-rc.1 桌面内核 Chromium 152 与校验 Edge 152 均支持；DSH 后续改版或内核能力变化可能失配，需随升级复验）；滚动时顶栏有轻微毛玻璃质感，且强背景模糊在长列表滚动时有合成层开销，需真机关注流畅度。新规则还依赖 0.4.0 的 DOM 类名片段（`myWorkspace`、`pageBarWorkspace`、`navigationShell` 等）与 `data-plugin-body` / `data-plugin-rows` 等属性；复位规则把原生 `.row` 的 `padding:12px 2px` 写死。统一表面底仍只有 62%/72%，亮壁纸透出的人物区域上，左侧小号灰字与第三方插件自身灰字对比度仍偏低（下一步可提高卡片底不透明度）。**既有、本次未修：** `npm run e2e:card` 的 CSS 提取仍按 0.3 产物格式，在 0.4.0-rc.1 上取不到样式（与本次改动无关）；`verify-note-anchors.ts` 有历史笔记基线违规。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `0ac50ce` `6b2cdc6` `bdd6d6d` `ac5e621` `ad1e956`
