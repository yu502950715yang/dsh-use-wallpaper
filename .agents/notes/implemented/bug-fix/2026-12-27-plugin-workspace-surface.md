# Agent Note: 插件页改版后的壁纸可读性与统一表面

Status: implemented

## Problem

DSH 0.4.0-rc.1 把插件管理页重构为两栏工作区（`MyPluginsWorkspace` 列表 + `UnifiedPluginDetail` 统一详情），DOM 与类名整体换新：已安装列表项从 `li[data-plugin-package]` 变成 `div[data-plugin-package]`，详情头部不再是 `[data-plugin-detail] [class*="detailMain"]` 而是 unified `hero`。壁纸插件给旧插件页卡片补底的规则只认旧锚点，全部失配；页面本身又依赖 `--dsw-alias-bg-base` 铺底，而壁纸模式把这个 token 置为 `transparent`，于是 sticky 顶栏、左列导航、右列详情连同旧卡片一起整片透出壁纸，文字直接压在壁纸上。0.4.0 的插件管理页 CSS 里读这个 token 的背景有三处：`.pageBody > .pageBar.pageBarWorkspace`、`.navigation[data-mobile] .searchHeader`、`.mobileBar`。

用户反馈历经五轮：第一轮指出顶栏常驻 92% 近实底与 62%/72% 工作区割裂、中间旧全局面板毛玻璃带不一致；第二轮指出顶栏改为同底同色后，吸顶瞬间叠 92% 近实底防透字，实际向下滚动时顶栏变成近黑实色；第三轮确认希望保留原生吸顶（原生 `.pageBarWorkspace` 是 `position: sticky; top: 0`），先接受了吸附时轻模糊；第四轮明确「向下滚动时也不要玻璃模糊」；第五轮又指出插件市场 / 发现等贡献 tab 的顶栏仍是黑色。第五轮的根因：上一版只为 `myWorkspace` 做了统一表面与透明顶栏，宿主贡献的 tab 实际渲染为 `pageBody > .tabPanel`（进入详情时为 `pageBody > .tabPage`，宿主此时不渲染顶栏），仍命中 `pageBody > .pageBarWorkspace` 的 92% 深色兜底，并保留旧全局面板居中毛玻璃带。最终把同一套机制扩展到三类插件页内容：保留原生吸顶，顶栏透明并共享挂在 `pageBody` 上的统一表面，滚到顶栏下方的内容用 `clip-path` 裁掉。

## Decision

- **统一表面挂在滚动容器上，覆盖全部插件页内容**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body]:has(> [class*="myWorkspace"], > [class*="tabPanel"], > [class*="tabPage"]){background:var(--wp-card-bg);border-radius:0 0 14px 14px}`。`myWorkspace` 是新版工作区专属类名；`tabPanel` / `tabPage` 是宿主 `PluginManagerPage` 渲染贡献 tab 列表 / 贡献页详情的包装层（`plugins.tab` slot 的所有贡献者统一共用）。`--wp-card-bg` 沿用旧版插件卡的浅 `.72` / 深 `.62`。表面挂在包含顶栏与内容的 `pageBody` 滚动容器上——顶栏与内容共享同一层底，吸顶时不会因为两层半透明叠加而变暗。旧版规则原样保留。
- **所有插件页顶栏保持原生吸顶并保持透明**：`body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body] > [data-plugin-bar][class*="pageBarWorkspace"]{background:transparent}`。不覆盖 `position`，沿用原生 `sticky; top:0; z-index:5`；不再声明 `container-type: scroll-state`，不生成 `::before` 覆盖层，不使用 `backdrop-filter`。移除上一版的 `.92` 浅/深近实底兜底（用户反馈插件市场 / 发现顶栏仍是黑色）；顶栏区域始终只显示 `pageBody` 的统一表面。`tabPage` 视图下宿主不渲染该顶栏，天然无黑条。
- **滚动同步用 `clip-path` 裁掉顶栏下方的内容**：`src/client/plugin-page-clip.ts` 的 `installPluginPageClip(doc)` 在 `document` 捕获阶段监听 `scroll`，只处理目标为 `[data-plugin-body]` 的情况，把 `pageBody.scrollTop` 写入每个直接子内容（`myWorkspace` / `tabPanel` / `tabPage`）的 `--wp-plugin-page-clip-top`。另有 `MutationObserver` 监听新增节点：内容、`pageBody` 或整块页面稍后插入时（切换 tab、路由重挂、HMR）按当前 `scrollTop` 立即对齐；安装时先同步已存在的 `pageBody`（页面已滚动场景）。CSS 规则 `body[data-we-wallpaper] [data-plugin-panel] [data-plugin-body] > :is([class*="myWorkspace"], [class*="tabPanel"], [class*="tabPage"]){clip-path:inset(var(--wp-plugin-page-clip-top,0px) -100vmax -100vmax)}`：内容在正常流中紧跟 sticky 顶栏，裁剪起点 = 顶栏底边，滚到顶栏下方的内容被隐藏；其余三边用负 inset 放宽，只裁顶部，避免连带裁掉弹层/阴影。`index.ts` 在 `bootstrap` 安装、在 `teardown` 清理；保留原生 `pageBody` 滚动容器，不介入 DSH 自己的 `scrollTop` 重置/恢复逻辑。
- **去掉所有插件页中间的旧毛玻璃带**：`body[data-we-wallpaper][data-we-glass] [class*="mainPanel"][data-global-panel]:has([data-plugin-panel] :is([class*="myWorkspace"], [class*="tabPanel"], [class*="tabPage"]))::before{display:none}`。含贡献 tab 列表与页面详情；插件页改为统一表面后，全局毛玻璃带若保留会在表面后发糊且只覆盖中间 1048px。非插件页的全局面板毛玻璃保持原样。
- **紧凑布局单独兜底**：`[class*="navigationShell"][data-mobile] [class*="searchHeader"]` 与 `[class*="mobileBar"]` 也读 `bg-base`，在壁纸模式改回 `--wp-card-bg`。
- **复位新版里仍会命中的旧补丁**：旧规则 `[class*="pageTitle"]` 的 chip 底、`[data-plugin-rows]` 内 `sectionHead` 的 chip 底与 `li[data-plugin-row]` 的行卡在新版工作区里已由统一表面替代；限定在大卡/顶栏/`data-plugin-rows` 内复位为透明背景与原生 `padding:12px 2px`，避免卡中卡。旧版（≤0.3）选择器完全不命中这些新锚点，行为不变。
- **兼容声明**：`engines.dsh` = `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`（DSH 校验带 `includePrerelease`；`-0` 排除 0.5 预发布）。实测 DSH semver：0.2.0-rc.1、0.3.0-rc.4、0.4.0-rc.1、0.4.9 通过，0.5.0-rc.1 不通过。已随 `1.4.0` 发布并写入市场索引。
- **验证**：`tests/styles.test.ts` 的「DSH 0.4.0-rc.1 插件页改版…」断言三类内容的 `pageBody` 表面、所有顶栏透明、`--wp-plugin-page-clip-top` 裁剪变量、隐藏旧毛玻璃带的三类内容，且不存在 `scroll-state` / 顶栏 `::before` / 顶栏 `backdrop-filter` / `pageBarWorkspace` 的 `.92` 兜底。`tests/dom/plugin-page-clip.dom.test.ts` 覆盖：scroll 同步与归零、`myWorkspace` / `tabPanel` / `tabPage` 三类内容、安装时已滚动页面、忽略其它滚动目标、内容后插入、整块页面后插入、清理后不再写入且保留已有变量、只处理直接子内容。`tests/dom/plugin-lifecycle.dom.test.ts` 覆盖 bootstrap 安装 / teardown 清理（并修正测试收尾释放实例，避免全局监听跨用例泄漏）。`e2e:plugin-workspace` 用从 app.asar 提取的真实 0.4.0 主题 CSS + 插件管理页三个 CSS module + 插件真实 CSS，并打包真实 `plugin-page-clip.ts` 在 headless Edge（Chromium 152）实测：工作区深浅主题 `pageBody` 背景为 `rgba(16,18,24,.62)` / `rgba(255,255,255,.72)`、圆角 `0 0 14px 14px`；顶栏静止 `position:sticky; top=0`、`backgroundColor` 透明、`containerType:inline-size`、`::before` 无底色且 `backdrop-filter:none`；`scrollTop=320` 后顶栏仍 `top=0` 且 sticky、无模糊，内容 `clipPath` 由 `inset(0px -1256px -1256px)`（1280×800 视口）变为包含 `320px` 的 `inset(320px …)`；贡献 tab（`workspace=0`）在浅/深主题下 `pageBody` 为 `.72` / `.62` 表面、顶栏透明吸顶、`glassBandDisplay:none`、滚动后内容被裁；贡献页详情（`subpage=1`，无顶栏）同样统一表面、隐藏毛玻璃带并可滚动裁剪；无壁纸对照 `clipPath:none`；紧凑布局、旧补丁复位通过。真机外观待用户复验。

## Alternatives considered

**把 `--dsw-alias-bg-base` 在有壁纸时改回不透明。** 一行就能让新插件页恢复原生底，但会同时影响所有依赖该 token 的页面与弹层，壁纸不再透出；旧版有意把它设成 transparent，否决。

**顶栏吸顶并常驻 92% 近实底（第一版）。** 实现最简单、滚动内容绝不会穿过，但用户反馈「我的/发现」与下方 62%/72% 工作区是两种材质，割裂明显，否决。

**顶栏吸顶、静止同底，吸附时叠同色系近实底（第二版）。** 静止时统一了顶栏与卡片，但吸附态实际叠成近黑实底，用户反馈「向下滚动，顶部头会变成黑色」，否决。

**顶栏不吸顶，随内容同底同色滚出（第三版，提交 `ac5e621`）。** 任何滚动位置都保持同一表面、无模糊无叠字，但原生是吸顶的；用户追问并确认「希望吸顶」，不愿牺牲原生导航/操作入口，否决该版。

**统一表面挂到 `pageBody`，原生吸顶的透明顶栏共享该层底，吸附时仅追加同色轻模糊（第四版，提交 `ad1e956`）。** 不再变黑，顶栏与工作区色相一致，但滚动吸附时仍有毛玻璃；用户随后明确「向下滚动时也不要玻璃模糊」，否决。

**只修「我的」工作区，贡献 tab 保留 `.92` 深色兜底与居中毛玻璃带（第五版，提交 `bf0db01`）。** 工作区达到目标，但用户随后指出「插件市场和发现上面还是黑色的」；同一插件页内两种材质不一致，且贡献 tab 的滚动内容仍只有毛玻璃可遮，否决。

**顶栏吸顶 + 直接在透明顶栏后透出滚动内容。** 不引入模糊，但滚过去的标题/按钮会与「我的/发现」等标签叠字，可读性差，否决。

**只把贡献 tab 顶栏改透明，保留居中毛玻璃带且不裁剪。** 顶栏宽度是整个插件页，而旧毛玻璃带只有中间 1048px ⇒ 顶栏会在中间糊、两侧透出壁纸，滚动内容还会从透明顶栏后透字；必须同时统一表面与裁剪，否决。

**把滚动限制在顶栏下方的内容容器（再建内层滚动）。** 可让顶栏永不覆盖内容，但需要改动 DSH 原生 `pageBody` 滚动结构，并影响其自身的滚动位置恢复 / 焦点等逻辑，适配面大且易回归，否决。

**统一表面挂到 `pageBody`，透明吸顶顶栏 + 滚动同步 `clip-path` 裁掉顶栏下方内容，覆盖 `myWorkspace` / `tabPanel` / `tabPage`（当前方案）。** 不叠色、不模糊、保留原生吸顶与原生滚动容器，且插件页各 tab 一致；代价是滚动同步依赖 DOM 结构（内容必须是 `pageBody` 直接子元素、顶栏紧跟内容），接受。

**给左列导航和右侧详情分别补卡底。** 更贴近「一块块卡片」的旧观感，但需要多组类名锚点、两栏之间会出现缝隙/深浅叠加，且与 0.4.0 原生「一体页面」的观感不一致；整块工作区一张底已足够可读，否决。

**改写旧锚点规则以兼容新版。** 旧规则依赖 `li[data-plugin-package]` 等元素形态；新版工作区详情头部根本没有 `detailMain`，无法靠改元素选择器补全所有区域，且需改旧规则/旧测试文本。选择只新增 0.4.0 规则，旧规则原样保留，否决。

**直接修改 DSH 安装包内的插件管理页 CSS，或保留顶部/中间旧材质。** 前者会被升级覆盖且破坏原生；后者正是前几轮用户反馈的不一致，否决。

## Consequences

**收益：** 0.4.0-rc.1 插件页在壁纸下始终保持一张统一半透明表面：「我的」工作区、插件市场、发现等所有贡献 tab 以及贡献页详情共底；原生吸顶保留，滚动时顶栏不变黑、不变暗、没有毛玻璃模糊，滚到顶栏下方的内容被裁掉而非透出或叠字；所有插件页上的居中旧毛玻璃带移除，壁纸从统一表面后均匀透出。非插件页的全局面板玻璃、旧版 0.2/0.3、无壁纸路径不受影响（无壁纸时 `clipPath:none`）。

**代价：** 裁剪位置由客户端 JS 同步（`document` 捕获 `scroll` + 子树 `MutationObserver`，仅对新增节点做轻量筛选），依赖内容是 `pageBody` 直接子元素且紧跟 sticky 顶栏、顶栏高度与正常流位置对齐；DSH 若改滚动容器、`pageBody` 布局或类名，裁剪边界会失配，需随升级复验。插件页的「对话区毛玻璃」开关不再生效（改用统一表面），仅其它全局面板保留；贡献 tab 内容此后依赖 `pageBody` 表面提供可读底，不再有居中玻璃带。`clip-path` 会为内容建立裁剪/层叠上下文，三边放宽以避免误裁弹层/阴影，但贴边内容的绘制仍受内容盒限制。新规则依赖 0.4.0 的 DOM 类名片段（`myWorkspace`、`tabPanel`、`tabPage`、`pageBarWorkspace`、`navigationShell` 等）与 `data-plugin-body` / `data-plugin-rows` 等属性；宿主贡献 tab 的包装层若改名会失配。复位规则把原生 `.row` 的 `padding:12px 2px` 写死。统一表面底仍只有 62%/72%，亮壁纸透出的人物区域上，左侧小号灰字与第三方插件自身灰字对比度仍偏低（下一步可提高卡片底不透明度）。**既有、本次未修：** `npm run e2e:card` 的 CSS 提取仍按 0.3 产物格式，在 0.4.0-rc.1 上取不到样式（与本次改动无关）；`verify-note-anchors.ts` 有历史笔记基线违规。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `0ac50ce` `6b2cdc6` `bdd6d6d` `ac5e621` `ad1e956` `bf0db01` `db0cdb0`
