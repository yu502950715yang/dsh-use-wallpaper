# 更新日志

`@dsh-use/wallpaper-engine` 的对外可见变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

- **0.1.0–0.8.2** 的历史记录见 GitHub Releases 与 git tag（其中 4 个早期 tag 未建 Release），本文件从 0.9.0 起逐版本记录。
- 单次发布的用户文案（GitHub Release）按 [`.github/RELEASE_NOTES_TEMPLATE.md`](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/.github/RELEASE_NOTES_TEMPLATE.md) 写；本文件面向长期回溯，按「破坏性变更 / 新增 / 变更 / 修复 / 移除」归类。
- 兼容性、已知限制与素材边界的**现状**以[使用手册](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/user-guide.md)、[配置参考](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/configuration.md)与 [`AGENT.md`](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/AGENT.md) §7 为准，本文件不重复维护。

## [1.4.1] - 2026-12-29

### 修复（Fixed）

- **插件页向下滚动时顶栏变黑 / 玻璃模糊**：有壁纸的「我的」工作区把统一半透明表面挂在滚动容器上，顶栏保持原生吸顶并保持透明；新增滚动同步，把滚到顶栏下方的工作区内容用 `clip-path` 裁掉，不再叠 92% 深色实底、也不再使用 `scroll-state` + `backdrop-filter` 毛玻璃。无壁纸保持原行为。
- **插件市场 / 发现等贡献 tab 顶栏仍是黑色**：上一版只把统一表面与透明顶栏给了「我的」工作区，贡献 tab 仍命中 92% 近实底兜底。现在 `tabPanel` / `tabPage` 也纳入统一半透明表面、透明吸顶顶栏与滚动裁剪，并隐藏这些页上的居中毛玻璃带，所有插件页 tab 一致不变黑、不模糊。
- **底部统计栏在壁纸下可读性不足**：轮次 / 缓存 / 费用 / 上下文等统计原先直接叠在壁纸上，现加实底圆角胶囊并提亮文字与分隔符，不加背景模糊；无统计或未开壁纸时不生效。
- **浅色模式发灰、白花花**：浅色不再用大面积近白玻璃；浅色玻璃改用独立的有效不透明度（30 档约 62%，深色仍约 39%），并换成冷蓝灰底（对话列 / 环境卡 `rgba(209,219,230,α)`、侧栏 / 顶栏 `rgba(212,222,234,.5)`、输入框 `rgba(218,228,239,.88)`、统计胶囊 `rgba(234,239,246,.92)`），侧栏 / 顶栏改为接近深色模式的透壁纸程度；白色卡片与按钮保留为最亮层，深色模式不变。

## [1.4.0] - 2026-12-27

### 修复（Fixed）

- **DSH 0.4.0-rc.1 插件页壁纸下透底、读不清**：新版插件页改为两栏工作区（`MyPluginsWorkspace`）与统一详情（`UnifiedPluginDetail`），旧版列表项 / 详情头部的补底锚点全部失配。现按新结构给「我的」工作区整块补 `--wp-card-bg` 大卡底，顶栏与工作区同底同色、吸附滚动时才叠同色系近实底（`scroll-state` 容器查询），紧凑布局的 sticky 搜索头与返回条同步补底，并复位新版仍会被旧规则加上的 chip / 行卡；旧版规则不动，0.2 / 0.3 支持保留。
- **插件页去掉中间毛玻璃带**：「我的」工作区已有统一表面后，禁用旧全局面板（`mainPanel[data-global-panel]::before`）在该页居中叠加的毛玻璃，避免只有中间一块发糊；非工作区 tab 仍保留原样。
- **DSH 0.4 宿主 HMR 后 Web 类型壁纸空白**：宿主插件被重载 / 替换后，Web 壁纸的伴生源随机端口与 capability 失效，旧 iframe 仍指向旧地址且不再恢复。现在桌面 Web 壁纸每 2 秒复核伴生源地址：地址变化时自动重建 iframe，复核或首次领取失败后恢复也会自动切回；切走或清空壁纸即停止复核。

### 变更（Changed）

- **兼容声明**：`engines.dsh` 扩为 `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`，增加 0.4.0-rc.1 及 0.4.x 正式版；0.5 的预发布不在范围内。验证：`tests/styles.test.ts` 与 `npm run e2e:plugin-workspace`（0.4.0 真实主题 / 插件页样式计算，深浅主题、紧凑布局、无壁纸对照），桌面整页待复验。

## [1.3.0] - 2026-12-22

### 变更（Changed）

- **DSH 兼容范围扩到 0.3.0-rc.4**：`engines.dsh` 上界从 `<0.3.0` 抬到 `<0.4.0`（下限仍是 `>=0.2.0-rc.1`）。Windows 版 DSH Desktop `0.3.0-rc.4` 已完成真机复验；0.3.0 正式版尚未测试，0.2.x 的既有支持保留。
- **会话标题栏、Windows 标题栏与侧栏统一底色**：有壁纸时，会话标题栏复用左侧栏的两层半透明底色，最顶部的 Windows 窗口标题栏也补成同款；深色主题下提亮会话视图标签与行尾按钮并加文字阴影，亮色壁纸下仍可读。
- **插件页滚动顶栏只在滚动后出现**：内容滚到固定顶栏下时，整行使用侧栏底色并加模糊遮罩；未滚动时保持原样，不再多出深色条，也不会透出列表文字。
- **有壁纸时中间列左上角拉平**：去掉会裁出亮色圆弧缺口的圆角，让会话标题栏与插件页顶栏的底色盖满角部。

### 修复（Fixed）

- **DSH 0.3 桌面版 web 壁纸空白**：DSH 0.3 收紧桌面认证后，旧的自定义协议页面把 web 壁纸 iframe 直接指向宿主 HTTP 地址，被路由认证与跨站来源校验拦下（401/403）。桌面版现在改用插件自有的本机回环只读伴生源，恢复「废墟、飞瀑与佩丽卡」等 web 壁纸的本地资源、视频播放、WebGL 贴图与窗口缩放重建；iframe 仍与 DSH 宿主跨源、与壁纸素材同源，`dsh web` 原有路径不变。
- **桌面 web 壁纸控制请求失败时的回退**：伴生源地址暂不可用时只告警一次并回退旧承载；等待期间切走壁纸不会复活旧 iframe，窗口缩放也会以 iframe 落地时的视口为基准。

### 安全（Security）

- 桌面 web 壁纸伴生源只监听 `127.0.0.1` 的随机端口，每次插件启动生成独立的访问 capability；只读配置目录内 `type: web` 条目的静态素材，只接受 GET/HEAD，无 CORS，不接触 DSH 私有凭据。

## [1.2.0] - 2026-12-17

### 变更（Changed）

- **会话面板（对话区右上「环境」卡）改为毛玻璃**：有壁纸时半透明并透出壁纸，与底部输入框同款（不加背景模糊）；打开「对话区毛玻璃」后与对话消息列同源，强度与模糊一起跟随设置。面板原有的圆角与滚动条留白不变。
- **内容区毛玻璃默认开启，强度默认 20**（原默认关 / 45）：20 档 = 不透明度 32% + 模糊 6px；面板页内容列仍按 45% / 8px 下限计。已保存过这两项设置的用户沿用保存值；想恢复旧外观，在「设置 → 壁纸 → 内容区」关闭「内容区毛玻璃」，或把强度调回 45。

### 重构（Refactor）

- **设置默认值收敛到单一来源**（`src/shared/settings-spec.ts`）：host schema、client `DEFAULTS`、面板滑块范围与各处兜底改为同源引用，`tests/settings.test.ts` 增加「schema 默认值 == client DEFAULTS」守卫。唯一可见变化：面板里强度 ≤5% 时打开开关，补回的值从硬编码 45 改为默认 20。

## [1.1.0] - 2026-12-11

### 新增（Added）

- **自定义媒体壁纸**：壁纸库顶部新增「我的媒体」条，指定一条本机绝对路径（文件夹或单个图片/视频文件；文件夹只扫一层、不设数量上限）作为壁纸来源。图片按**原图**铺满播放，视频走既有 `<video>` 链路（Range 拖动、声音总开关照常）。路径经**系统对话框**选择（浏览器拿不到选中项的绝对路径，由 host 弹窗回传）。**不复制、不移动、不改名**用户文件；「移除」只清配置，原文件不动。
- **打开所在目录**：壁纸卡片与「我的媒体」条都能一键在资源管理器中打开所在文件夹。
- **本地视频首帧预览**：没有封面图的本地视频卡片改用 `<video>` 显示第 1 秒画面（浏览器解码，host 不参与），只对视口附近的卡片加载。
- **「仅本地」筛选**：壁纸库筛选行新增，与类型 / 搜索 / 仅收藏取交集。

### 变更（Changed）

- 「素材目录」卡恢复为只管 Steam 的两个目录（workshop 壁纸目录、引擎目录）。自定义媒体改由「我的媒体」条单点管理——此前同一配置在「素材目录」输入框与壁纸库按钮两处可编辑，改一处另一处不同步。
- 自定义图片**不再套 Ken Burns 缩放动效**。该动效本是给低分辨率 `preview` 缩略图的补偿，原图全分辨率再缩放只会发糊并持续晃动。workshop 图片壁纸行为不变。

### 修复（Fixed）

- **中文路径显示成乱码**：选择对话框回传的路径经 PowerShell stdout 时按控制台代码页（中文 Windows 为 GBK）编码，被按 UTF-8 解码成 `?????`。改为 base64(UTF-8) 回传，与控制台代码页无关。
- **自定义条目混入开机动画选择器**：选中后按 `/wallpapers/media/<id>` 取不到文件、静默 404，而卡片缩略图正常显示，看起来完全合法。选择器现在只列 workshop 壁纸。
- **路径校验会读文件内容**：`/wallpapers/local/probe` 原先复用完整扫描，目录里每个 `.mp4` 都会读最多 64 MiB 的 `moov`。改为只列目录名并按扩展名计数，不读文件内容。

### 安全（Security）

- 所有新增本地路由（`/wallpapers/local/*`、`/wallpapers/reveal`、`/wallpapers/pick`）**只回环**；文件路径只来自扫描映射表或配置项，请求参数一律不参与，因此不存在「任意路径读取」通路。
- 拒绝 UNC / 网络路径（`\\host\share`、`//host/share` 等），避免宿主发起 SMB/NTLM 连接。`probe` 的威胁模型（同源 web 壁纸可把它当作路径存在性/数量探针）已记录在 `SECURITY.md` §5.7，属已知接受的边界。

## [1.0.5] - 2026-12-08

### 修复（Fixed）

- **重启 DSH 后插件偶发加载失败**：依赖锁定的 schemastery 3.18.1 缺 `volatile()`，`settings` schema 初始化抛错导致 host 导入失败、插件不加载。依赖升到 `^3.19.0`，`package-lock.json` 与 `pnpm-lock.yaml` 同步（此前两者与 `package.json` 声明不一致，CI 的 frozen-lockfile 也会在安装阶段失败）。
- **快速连点/取消壁纸后后台仍在装配与渲染**：`select` 取消后仍会重试 fg2，且过期的装配完成时覆盖当前 render、player 无人释放（RAF 永续 + WebGL 资源泄漏）。现在按代际校验、stale 装配直接 dispose，renderer 在 `current === result` 时释放 player 与 sims。
- **调整窗口大小后效果链重新加载纹理**：resize 走 `setPlan` 会清空已加载纹理槽，重挂后重新 load 且旧纹理无人释放。现在 `setPlan` 保留纹理槽、在途加载按 key 去重（换壁纸仍由 `setChains` 清）。
- **关闭壁纸后晚到的 update / 纹理仍继续执行**：`EffectRunner` 在 dispose 后仍会跑完在途 `update`，并把晚到的纹理放进缓存。现在 dispose 幂等置位，`update` 开头与每 pass 前中止，晚到的纹理 resolve 后立即释放且不入缓存。
- **未配置壁纸目录时按进程工作目录解析目录路由**：`wallpaperDir` 为空时 `/media`、`/scene`、`/web`、`/properties` 会落到进程 CWD（fail-open）。现在统一 404、`/list` 返回空列表、`/particle-texture` 只跳过 pkg 查询。
- **超大文件整读内存**：元数据（`project.json`、pkg 内 `scene.json`）限 1 MiB；`/web` 静态资产与 `/media/.../preview` 限 128 MiB（超限 413）；`PkgReader` 单包 ≤512 MiB、缓存 ≤32 包/256 MiB，超过缓存预算的单包不入缓存。扫描器跳过超限 `project.json`——该壁纸不出现，而不是整个列表 500。
- **粒子数值无上限，畸形素材可让画面异常或内存膨胀**：wasm 侧 clamp `rate ≤4096`、`lifetime ≤3600s`、`size ≤16384`、spec `alpha ∈[0,1]`、override `alpha` 乘数 `∈[0,16]`（保留 WE 的 overbright，真实素材到 2）、override `speed ≤256`、`count ≤16384`；`dt` 非有限/≤0/`>0.25s` 丢弃，每帧 spawn ≤ `maxcount`；JS 侧场景级预算 32768（每层按 `min(maxcount,16384)` 计，未声明按 1024），超出跳过该层。粒子数字字段改为严格十进制解析（拒绝 hex / 下划线 / 指数 / 前缀），未声明 `maxcount` 按 wasm 的 `rate × 平均寿命` 估算计预算。
- **畸形 `.tex` / shader / `.mdl` / 具名 RT 可打崩渲染进程或卡死页面**：非 LZ4 `.tex` 同样按 `format + 宽高` 推导 expected、短数据在翻转前拒绝；shader include 展开 ≤64 次、入口源与输出 ≤4 MiB（保护段还原改为函数式替换，源码里的 `$&` 与嵌套占位符不再被当替换模式）；`.mdl` 索引字节在分配前校验、候选扫描 ≤256 个 offset；具名 RT 的 `fbo` scale ∈[1,16]、单边 ≤4096。

### 安全（Security）

- **web 壁纸沙箱的 GUI Host 集合不再 FIFO 淘汰**：此前伪造带 `Sec-Fetch-Site` 的别名 Host 可把真正的 GUI Host 挤出集合，重新打开 `/web` 的 403 绕过路径。现在上限 64、只增不淘汰（空集合仍放行以兼容桌面壳代理请求）。
- 完整上限、边界与残余清单见 [`SECURITY.md`](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/SECURITY.md) §5.6 与 [`AGENT.md`](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/AGENT.md) §7.48；取舍见[决策笔记](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/.agents/notes/implemented/bug-fix/2026-12-07-must-fix-hardening.md)。

## [1.0.4] - 2026-11-27

### 变更（Changed）

- **「对话区毛玻璃」改名「内容区毛玻璃」（设置 → 壁纸 →「显示效果」）**：同一开关现在也糊自动化任务等面板页的内容列，面板页按最低 45% 底色 / 8px 模糊兜住 12–14px 小字；会话页观感不变，壁纸仍不压暗。

### 修复（Fixed）

- **粒子尺寸口径按对象分两档（`3819637149` 星点偏大一倍 / `3825702259` 鸟群不能缩）**：带**衰减型** `oscillatesize`（区间均值 <1，如 `0.6..1.2`）的对象按 `sizerandom/4`，其余仍 `sizerandom/2`。桌面 1:1 实测：星斑 14~16 px ≈ `/4`；鸟群 `/4` 时明显偏小、`/2` 正常。
- **`oscillatesize` 不漂移导致星点/光斑偏大（`3819637149`「Somewhere In Nowhere」的 Big Stars）**：OWE 的振荡算子是乘到当前值上（随存活时间漂移），我们原来每帧回基准 ⇒ 星一直停在 0.6–1.2× 大端。现在按区间均值漂移（`0.6..1.2` ⇒ 每秒 ×0.9），桌面实测星径 15~16 px 与本实现一致；区间均值为 1 的对象（萤火虫 `0.9..1.1`）不受影响。
- **流星类粒子看不见（`3819637149`/`3765967112`/`3840341648`/`3743126786`）**：`renderer[0] = ropetrail` 的粒子此前被当普通精灵画成 1~2 px 的点。现在按 spritetrail 近似（拖尾长度按 rope 的 `length` 秒数 = 速度×length，宽度=粒子尺寸），流星恢复成可见的拖尾。
- **粒子飞行方向与桌面相反（`3825702259`「Where the World Falls Asleep」的鸟群）**：`controlpointattract` 此前整段阈值半径内都按满力作用，漏了官方的线性衰减 `scale·dt·(1 − d/threshold)`；现在按官方公式，掠过吸引点只受很小的力。
- **同一张壁纸鸟群扇开、且整体飘到天空上缘**：`instanceoverride.controlpointN` 此前被**累加**到 spec 的 offset 上，吸引点被推到发射点外 4~7k px，差动力把鸟群扇开（散布 sd 345 px）；现在按 OWE `UpdateControlpoints` 的口径**替换**（`offset = position`），两个吸引点落回横穿路径上的 `scene (41,974)/(1790,1077)`，鸟群被压回天空中段、宽度 ~550 px、单向穿屏（桌面截图实测 582×657 中心 (1099,1003)）。
- **镜像粒子对象（负 scale）的精灵朝向与桌面左右相反**：quad 角点此前用 `abs(objScale)`（只缩放不镜像），而 WE 把对象 model 矩阵乘到每个顶点上；镜像粒子对象（数量随素材漂移）的精灵朝向随之一致，正 scale 对象位级不变。
## [1.0.3] - 2026-11-23

### 修复（Fixed）

- **光束类壁纸整层缺光**：Wallpaper Engine 里没有图片的 `shape` 纯效果对象（`3840341648`「Tokyo Sunset City Sky」的阳光光柱、`3819697503`「鸣潮·爱弥斯」的窗光）此前被当作空粒子丢弃，壁纸自带的 `lightshafts` 光束整层不显示；现在按全屏效果层实时渲染。
- **光束位置与桌面不一致**：quad 的尺寸与中心按 WE 桌面实测标定（含 `g_Point0..3` 包围盒），光柱源头落在太阳上，不再偏左上。

## [1.0.2] - 2026-11-17

### 变更（Changed）

- **光晕 / 壁纸 bloom 的亮部口径对齐 Wallpaper Engine（观感变淡）**：亮部取值从 `(luma − 阈值) / (1 − 阈值)` 改成 WE `downsample_quarter_bloom.frag` 同式 `clamp(max(r,g,b) − 阈值, 0, 1)`（按 max 通道判阈值）；合成从硬 `clamp` 改成带软膝（`< 0.9` 恒等、之上指数压向 1，且已到白的底图不被压暗）。同一组滑杆值比旧版淡约 `1/(1 − 阈值)` 倍（默认阈值 0.65 → 2.86×）；**想恢复旧观感把「光晕强度」调到 ≈ `1.0`**。公式与单元测试在 `src/client/glow-math.ts`。

### 修复（Fixed）

- **亮部刺眼 / 整片死白**：太阳、灯串一类大面积亮部此前被「壁纸 bloom + 应用级光晕」两级串联推到纯白（`3817739578` 左上 1/4 纯白占比 21.4%，同帧桌面 WE 10.1%；全图 6.6% vs 2.4%）。新口径后分别为 9.8% 与 2.4%，壁纸 bloom 的强度/阈值仍按作者 `scene.json` 原样使用。

### 新增（Added）

- **对话区毛玻璃（可选，默认关）**：设置 → 壁纸 →「显示效果」新增「对话区」分组，含「对话区毛玻璃」开关与「毛玻璃强度」滑杆（默认 45%）。只给 DSH 的 920px 消息列加一层玻璃，标题栏/侧栏/输入框不受影响，**壁纸不压暗**（遮罩是独立滑杆，面板提供「设为 0」入口，不自动改）。玻璃开启时该区域文字回主题色，不再按壁纸亮度反色。设置页统一为「一张卡 = 一个主题」：原「显示效果」拆成壁纸画面 / 对话区 / 光晕 / 媒体集成四张同级卡片，卡片头统一为「accent 竖条 + 标题 + 右侧说明」，折叠卡（声音 / 性能 / 文字可读性）补同款标题条；背景模糊半径拖到 0 自动关闭开关、打开时半径 0 补 12，毛玻璃强度 ≤5% 视为关、打开时补 45。取舍与实测对比见[决策笔记](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/.agents/notes/implemented/feature/2026-11-16-chat-column-glass.md)。

## [1.0.1] - 2026-11-13

### 修复（Fixed）

- **桌面版 web 壁纸**：桌面版 App 里所有 web 壁纸被拒绝加载（403、背景空白）——桌面壳的代理请求不再被登记为 GUI 页面 Host，与浏览器版一致正常显示。
- **web 壁纸入口**：入口页不是 `index.html` 的 web 壁纸（如 `3818900270`「荷塘观鱼」）此前一直空白——按素材 `project.json` 的 `file` 字段解析入口，不再写死 `index.html`。
- **壁纸时钟**：部分壁纸的时间脚本此前整层空白（`3819637149` 的 12 小时制时钟）——`thisLayer.text` 写回生效，正常显示当前时间并随时间更新。
- **基线**：没有效果链的纯色细条此前整层不渲染（`3819637149`）——solid util 层按素材颜色与透明度显示。
- **音频条**：部分壁纸的音频条此前与背景同色、看不见（`3819637149`）——BLENDMODE 按效果输入分叉（util 层走官方 mix）恢复着色；image 层的彩色竖条（`2832263418`）保持内容色不回归。
- **媒体封面占位**：系统媒体没有封面时（如浏览器播放视频），带占位图的封面图层此前显示灰白方块（`3819637149`）——回退对象默认纹理（WE 占位图语义），有封面再切回。
- **视差错位**：开启视差后移动指针，封面与其边框此前错开约 7px（`3819637149`）——子层继承父层锚点（含 `disablepropagation` 阻断），两者一起位移。

## [1.0.0] - 2026-11-10

> **1.0.0 已发布（2026-11-10，基线 v0.13.1）**。
>
> 1.0.0 本身**不新增渲染能力**，重点是契约声明、可观测性与发布工程；v0.9.0 以来的用户可见能力见下方各版本条目与「v0.9.0 → 1.0.0 能力汇总」。

### 破坏性变更（Breaking）

- **最低 DSH 版本抬升**：`package.json` 新增 `engines.dsh = ">=0.2.0-rc.1 <0.3.0"`（此前无任何 DSH 版本约束）。DSH 0.1.x 全线不再支持；DSH 0.2.1 起会按该字段做安装/加载兼容检查。
- **删除 DSH ≤0.1.6 的旧设置适配层**：设置只认 profile `cordis.patch.yml` 中条目 `dsh-wallpaper-engine` 的 `config`；`$DSH_HOME/settings.yaml` 旧路径、旧 `settings.register` 分支与 `wallpaper-engine` 短名候选均已移除。仍在 DSH 0.1.x 上的用户请停留在 `0.13.1`。
- **声明平台为 `win32`**：`dsh.bundle.platforms = ["win32"]`。macOS / Linux 从未实测，DSH 在其它平台会跳过本插件并报告原因（自行安装时自动探测、媒体集成、系统音频不可用）。
- **声音默认行为与 0.12 及更早不同**：视频壁纸与开机动画自 0.13.0 起默认出声（面板可关）。这不是 1.0 的新变化，但升级跨度较大时容易误判为故障。
- 设置字段、localStorage 键、数据目录结构**无重命名、无删除**；从 0.13.1 升级不需要手工迁移（步骤见下方「从 0.x 升级到 1.0」）。

### 新增（Added）

- 面板「关于」显示插件版本，并提供「复制诊断信息」：把版本、环境（WebGL2 / WE 目录是否配置）、当前壁纸与健康快照一键复制进 issue；**不含本地路径、媒体标题与封面**。
- 「实时渲染」卡新增环境自检提示：WebGL2 不可用、WE 引擎目录未配置、web 壁纸失败无回退，三类只提示原因与自救建议，不自动修复。
- 发布工程：`.github/workflows/release.yml`（tag 触发，publish 前跑发布门禁）；npm 包启用 provenance（GitHub Actions OIDC + `npm publish --provenance`）；`scripts/check-release.mjs` 发布前检查；`scripts/gen-wasm-manifest.mjs` + `dist/static/WASM_BUILD.json` 记录 wasm 三件产物的 sha256 / 构建工具版本 / 源码 commit。
- 协作与合规文件：`CHANGELOG.md`、`CONTRIBUTING.md`、`SECURITY.md`、`THIRD-PARTY-NOTICES.md`、`.github/ISSUE_TEMPLATE/`、`icon.svg`；`package.json` 的 `files` 同步收录。
- README 新增「支持矩阵」「数据与隐私」「升级」与卸载清理章节（平台、DSH 版本、浏览器、WE 依赖一句可得）。
- `package.json` 补齐 `types`、`engines.node = ">=20"`、`icon` / `dsh.icon`。

### 变更（Changed）

- 发布说明模板与发布 checklist 升级为 1.x 语义：breaking → major、新增用户可见能力 → minor、修复 → patch；定义废弃窗口与 DSH 兼容策略（抬上界 = minor，抬下界 / 删旧适配 = major）。
- `index.json` 修正历史 `publishTimestamp` 时区偏差（0.9.0 差 26s、0.12.0 早 16h、0.13.0 早 8h）；新版本条目按 npm `time` 的真实时间填写。
- 最低 DSH 版本声明统一：README 兼容段与 `package.json` 的 `engines.dsh` 都是 `>=0.2.0-rc.1 <0.3.0`；发布后补 `index.json` 的 1.0.0 条目时同步该值（历史 0.x 条目保留当时的 `>=0.1.5-rc.3` 声明）。
- 面板「关于」区从纯链接扩展为版本 + 诊断入口（Star / 反馈 / 文档三个链接保留）。

### 修复（Fixed）

- `cargo test` 从 exit 101 恢复：`wasm/tests/particle_stagger_test.rs` 的 `include_str!` 夹具从 gitignore 的 `research/` 移入 `wasm/tests/fixtures/` 入库；`override_rate_keeps_duty_cycle` 的期望值订正。
- 粒子自旋轴序改为 WE 的 `Rz·Rx·Ry`（此前 `Rz·Ry·Rx`）：只影响多于一个轴的旋转，单轴（z-only）逐像素等价；对象 `angles` 路径不受影响。
- 类型错误棘轮收紧已修复的 2 个键（`synthetic-library.test.ts|TS2339`、`verify-real-library.test.ts|TS2339`）；新增类型错误仍判红。
- 发布前 P1（client）：web 壁纸 resize 重建不再累积 `pointermove` 监听（抽 `PointerPostBridge` 可单测）；`localStorage.getItem` 抛错（隐私模式/禁用存储）兜底（面板不崩）；图片对象纹理缺失白图兜底时 warn 一次（含壁纸/对象 id，可排查）。
- 发布前 P1（Rust）：粒子 `randomframe` 帧号改用**实际**精灵表帧数（旧实现硬编码 4，非 4 帧表随机帧错位）；`maxcount` 缺失/为 0 时按 `rate × 平均寿命` 估算容量（旧实现永不发射）。

### 安全（Security）

- **web 壁纸沙箱加固**（2026-11-10，全项目安全审查发现）：
  - 开机动画的 `/wallpapers/boot/local-video` 与 `/wallpapers/boot/probe` **不再接受任意 `?path=`**，只读设置里配置的那一个路径（`bootAnimationLocalPath`）。此前 web 壁纸 iframe 与插件路由同源，可借它把用户磁盘上**任意本地视频**读成字节并外传。
  - `/wallpapers/web/*` 拒绝「已知 GUI 页面 Host」的请求：阻断壁纸 iframe 自我导航回 GUI origin、取回「GUI origin + 壁纸 HTML」组合后访问 `parent.document` / `localStorage` 的逃逸路径。
  - `.html` / `.svg` / `.js` / `.xml` 等危险后缀在 scene / media 资产下载时强制 `application/octet-stream` + `Content-Disposition: attachment`；所有 `/wallpapers/*` 响应带 `X-Content-Type-Options: nosniff`；系统媒体封面 MIME 只放行 `image/*`。
  - **`.tex` 解压炸弹**：mip 的「解压字节数 / 宽高」是第三方素材声明的，此前按其直接分配内存（`64 image × 256 mip` 各声明 1GB + 空载荷即可让渲染进程 OOM）。现在分配大小按「格式 + 宽高」推导，声明不一致 / 空载荷 / 解压长度不符 / 超预算一律拒绝（该纹理缺失、走降级链）；4 个阈值可通过 profile config 的 `texMax*` 字段调整（默认 512MiB / 1GiB / 4096 / 16384，正常素材用不到）。
  - **粒子素材的解析与分配加固**（Rust/wasm）：非法粒子 JSON 不再 panic（转 JS 异常、跳过该粒子层而不是整页崩）；`maxcount` 加硬上限 16384（防构造期按素材声明无界分配导致 OOM）；角度归一化改用 `rem_euclid`（旧的 `while` 对 inf/超大值会不可中断死循环、卡死整页）；非有限数值与非有限 `dt` 一律过滤。
  - **渲染层并发与显存泄漏**：快速连点壁纸时多次 `select`/`render` 并发，后完成者覆盖当前播放器、先完成者装配的 player 无人释放（RAF 永续 + WebGL 资源泄漏）。现在 `select` 串行化（同一时刻只装配一次），renderer 侧另有代际守卫兜底；粒子/折射/文字画布/动态网格纹理由装配期统一登记并在 teardown 释放（此前切壁纸泄漏 VRAM）。
- **质量门禁加固**（1.0，2026-11-10）：测试规模下限守卫（`scripts/check-test-floor.mjs`——用例数/文件数不得低于下限、跳过超限或报告为空判红）；三个基线文件（known-failures / known-type-errors / test-floor）不得随 PR 静默改动（CI `gate-baseline`，合法更新打 label `gate-baseline-update`）；`verify:local` 先删旧 vitest 报告，防 vitest 崩溃时读到上一轮全绿结果。

### 移除（Removed）

- DSH ≤0.1.6 旧设置路径相关代码与测试：`src/client/settings.ts` 的旧命名空间候选回退阶梯、`src/host/index.ts` 的旧 `settings.register` 分支、只为旧路径保留的非 volatile schema，以及 `tests/host-apply.test.ts` / `tests/client-settings.test.ts` 的 legacy 用例。

### 从 0.x 升级到 1.0（迁移步骤）

1. 先把 DSH 升级到 **`>=0.2.0-rc.1 <0.3.0`**；仍在 DSH 0.1.x 的请继续用 `0.13.1`。
2. 按安装方式升级插件（npm / GitHub / 桌面版插件页 / 插件市场索引，见[安装文档的「升级」](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/install.md#7-升级)）。
3. **设置无需迁移**：字段名与默认值未变。若你曾在 DSH ≤0.1.6 的 `~/.dsh/settings.yaml` 里手写过壁纸配置，1.0 不再读取该文件——把值抄进 profile `cordis.patch.yml` 的 `dsh-wallpaper-engine` 条目 `config`（字段名见[配置参考](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/configuration.md)）。
4. 桌面版 App 必须**完全退出再启动**（client bundle 在启动时快照）；`dsh web` 重启命令、浏览器刷新页面即可。
5. 回滚：重装 `@dsh-use/wallpaper-engine@0.13.1`。0.13.1 没有 `engines.dsh` 约束，在 DSH 0.2.x 上通常仍可用，但该组合未按 1.0 口径验收；若回滚后异常，把 DSH 一并降回 0.1.x。

### v0.9.0 → 1.0.0 能力汇总

- **v0.9.0**：用户属性面板全类型、父可见性继承、自定义 visualizer 家族、浏览器模式系统音频、WE 预设壁纸。
- **v0.10.0**：开机动画（全屏层 + 接管 DSH 启动页）、Windows SMTC 媒体集成 + 时间线属性动画、设置面板设计系统。
- **v0.11.0**：首次安装引导（素材目录一张卡 + 一次性入口提示）。
- **v0.12.0**：视频壁纸可观测性（播放健康采样 + Range 路由）。
- **v0.13.0**：壁纸声音全面可控（视频音轨 / 音量 / web 壁纸声音 / 开机动画声音）。
- **v0.13.1**：人物动画与清晰度修复（puppet 骨骼动画、对象级效果链、shimmer 编译、云/雾 tint）。

## [0.13.1] - 2026-11-09

### 修复（Fixed）

- **puppet 骨骼动画**：「影之刃零1」（`3828798871`）等人物在桌面有动画、这里静止——按真实素材的 MDLS/MDLA 布局重写 `.mdl` 解析与骨骼绑定，角色蒙皮动画恢复。
- **绑定姿势**：改回 MDLS 骨骼矩阵链（`frame0` 只是播放起点，不是蒙皮 bind），修正人物姿态歪斜与运动方向偏移。
- **披风 / 衣摆 / 刀鞘飘带**：puppet 对象级效果链改为贴图空间合成，布料的水波、摆动效果重新生效。
- **效果链 v 约定**：修正贴图坐标方向，波动不再落到盔甲/脸/刀等错误部位，上方红衣人物同样生效。
- **人物清晰度**：puppet 效果链的中间画布按贴图源分辨率渲染，不再被隔离预算降采样；人物区锐度回到桌面水平（e2e Laplacian 5.60 → 7.32，WE 真机同相位 7.16）。
- **云 / 雾偏亮**：`colorBlendMode ≠ 0` 的静态作者色照常烘进 tint，云与雾回到桌面质感（雾带亮度 55.3 → 45.4，WE 48.8）。
- **shimmer 等水波/闪光效果**：修复 shader 方言的 HLSL 隐式向量截断与 sampler `default` 默认资产（本机 294 个 effect shader 中命中 1 个 shimmer，另 29 处默认槽位）。

### 变更（Changed）

- 4K 贴图的 puppet 效果链按源分辨率渲染，显存上升（单人物约 +100MB）；低显存机器卡顿可回退旧版本。
- 多动画层模型仍只应用第一条可见层（如 leon 壁纸的 4 条动画层只播第一条）。

## [0.13.0] - 2026-11-04

### 新增（Added）

- 视频壁纸音轨可播放（此前一律静音）；无音轨素材在面板提示「当前视频壁纸没有音轨」。
- 新增音量滑杆（default 100%）：scene 音效与视频壁纸共用，拖动即时生效。
- web 壁纸页内 `<audio>/<video>` 跟随同一个「声音」开关与音量；页面脚本自己改静音也会被兜住。
- 开机动画独立「播放声音」开关与音量（默认开启 100%）；片头播放期间壁纸声音自动静音，播完按设置恢复。

### 变更（Changed）

- 「壁纸音效」从「性能与省电」移出，独立成「声音」卡（开关 + 音量 + 无音轨提示）。
- **默认行为变化**：升级后视频壁纸与开机动画默认出声，不想听可在「声音」卡关闭。

### 修复（Fixed）

- 开机动画播放期间仍能听到壁纸声音（片头与壁纸层同时起播）。
- 关闭「壁纸音效」后个别 web 壁纸仍出声（声音 shim 增加播放时兜底与启动期重发）。
- 高级区卡片头右侧说明文字未对齐到折叠箭头前。

## [0.12.0] - 2026-11-03

### 新增（Added）

- 视频壁纸播放期间，「实时渲染」卡新增状态行：分辨率、实测 FPS、近 1 秒丢帧与最近循环停顿。
- 新增排查入口 `window.__wallpaperEngine.videoHealth()`，返回同一份视频健康快照。

### 修复（Fixed）

- 视频壁纸的媒体出口支持 Range / HEAD（206 / 416）：循环回绕与进度拖动不再依赖整文件全量响应，大文件不再同步整读阻塞宿主事件循环。
- 视频健康采样在缺少播放质量接口的环境按 0 处理并继续播放，不抛错。

## [0.11.0] - 2026-11-02

### 新增（Added）

- 首次安装引导：空壁纸库时「素材目录」卡默认展开（引导说明 + 两个目录 + 自动探测 + 保存路径 + 帮助），探测结果只显示一次，点「采用」即写入设置并自动刷新列表。
- 未配置素材目录时，右下角一次性入口提示（15 秒淡出、可关闭、localStorage 只提示一次）。
- 快捷导航新增「素材目录」锚点；空库时隐藏搜索/筛选工具栏。

### 变更（Changed）

- 首版的「独立引导卡 + 素材目录卡」合并为一张卡（原实现里探测结果、输入框、帮助各出现两次）。

### 修复（Fixed）

- 采用探测路径后，卡片右侧仍显示「未配置」。
- 采用后列表为空时无任何反馈（现在说明可能原因与期望路径）。

## [0.10.0] - 2026-10-30

### 新增（Added）

- **开机动画**：设置页新增独立 tab（与日常壁纸互不影响、默认关闭）；素材可用 WE 库的视频/图片壁纸或本地视频文件（桌面端系统文件选择器）；四种展示方式；固定播放策略（每次会话只播一次、8 秒未就绪静默跳过、点击/按键/Esc 跳过、30 秒硬上限）；DSH 启动加载页显示期间持续接管，主界面就绪后淡出。
- **媒体集成（Windows SMTC）**：壁纸的专辑封面 / 歌名 / 歌手 / 主色与播放状态实时联动；仅内存、不落盘、面板可关；新增时间线属性动画运行时与 SceneScript media 事件。
- **设置面板设计系统**：单入口 + 顶部 tab（日常壁纸 / 开机动画）；统一设计 token（浅色与深色两套）；开机动画面板重设计；素材区改可视化网格（含标题搜索与当前选中高亮）；「当前壁纸」hero 彩色化。

### 修复（Fixed）

- 安全加固（开机动画本地视频路由）：仅回环来源 + `Host` 头双闸门（防 DNS rebinding），拒绝 UNC / 混合分隔符网络路径（防 SMB/NTLM 泄露），扩展名白名单，Range/HEAD 语义对齐既有资源路由。
- 开机动画启动时序与启动页覆盖竞态、重复试播的旧 Promise 悬挂、probe 语义与 MIME 对齐（`.mov` / `.m4v` / `.ogv`）。
- 切到非 scene 壁纸后不再重播旧场景音频。
- 媒体：封面方向翻转与 bitmap 生命周期、集成开关恢复、白框残留、面板状态与颜色回归、SMTC watcher 封面缓存 / rev / 错误处理。
- scene：文本锚点偏移刷新、alpha 脚本守卫。
- UI：选中态可辨性（accent 描边 + 浅 accent 底 + ✓ 角标 + 标题加粗）。

## [0.9.0] - 2026-10-27

### 新增（Added）

- 用户属性面板覆盖全部类型（bool / slider / color / combo）：condition 不满足时禁用并标灰、支持恢复默认、slider/color 300ms 防抖提交。
- 父可见性继承：对象可见性沿父链继承（修复 `3812518176` 两套时钟叠字、`2911105183` 三态时钟叠加）。
- 自定义 visualizer 家族：按脚本参数（条数 / 间距 / 最小高度 / 条纹理）代建音频条，静音也显示最小高度。
- 系统音频（浏览器模式）：面板授权 `getDisplayMedia` 捕获系统音频驱动可视化；桌面 App 受宿主权限限制不可用，面板提示改用浏览器。
- WE 预设壁纸：`dependency` 预设项按依赖的主壁纸渲染并套用预设参数，类型筛选新增 PRESET。

### 修复（Fixed）

- 用户属性颜色按 shader 的 0–1 语义解析并修正写回时的双重归一。
- 「恢复默认」不再误删旧全局键；颜色提交防抖。
- 类型筛选选项统一为 SCENE / VIDEO / WEB / IMAGE / PRESET。

[1.3.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/compare/v1.1.0...v1.2.0
[1.0.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/compare/v0.13.1...v1.0.0
[0.13.1]: https://github.com/yu502950715yang/dsh-use-wallpaper/releases/tag/v0.13.1
[0.13.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/releases/tag/v0.13.0
[0.12.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/releases/tag/v0.12.0
[0.11.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/releases/tag/v0.11.0
[0.10.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/releases/tag/v0.10.0
[0.9.0]: https://github.com/yu502950715yang/dsh-use-wallpaper/releases/tag/v0.9.0
