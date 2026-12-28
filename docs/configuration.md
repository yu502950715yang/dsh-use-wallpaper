# 配置参考

> 现行参考：集中说明插件设置字段、默认值与生效方式。
> 安装步骤见[安装、升级与卸载](install.md)，功能与边界见[使用手册](user-guide.md)，完整导航见[文档中心](README.md)。

设置字段的默认值、范围与面板控件的**单一来源**是 `src/shared/settings-spec.ts`。如本文与面板实际表现或源码不一致，以源码为准并同步修正本文。

## 面板分区

下表的**设置字段**都能写进 profile `cordis.patch.yml` 的 `config`（面板里改过的值优先）。面板按分区暴露的是：

- **当前壁纸 / 壁纸目录**：`selectedWallpaperId`（缩略图点选）、`wallpaperDir` / `weAssetsDir`（手填 +「自动探测」）。
- **画面与玻璃**（面板按卡片分区）：`overlayOpacity`、`blurEnabled` / `blurRadius`、`kenBurns`、`fitMode`（「壁纸画面」卡）；`chatGlassEnabled` / `chatGlassStrength`（「内容区」卡，含面板页内容列）；`glowEnabled` / `glowThreshold` / `glowStrength`（「光晕」卡）。
- **声音**：`soundEnabled` + `soundVolume`（壁纸音效：scene 音效对象 + 视频壁纸自带音轨，共用音量）。
- **性能与省电**：`paused`、`pauseOnHidden`、`qualityScale`。
- **轮播**：`rotationEnabled`、`rotationIntervalMs`、`rotationOrder`。
- **文字可读性**：`textColorMode`、`textColor`、`textOutline`。
- **开机动画**（设置页顶部 tab「日常壁纸 / 开机动画」切换，与壁纸设置互不影响）：`bootAnimationEnabled`、`bootAnimationSource`、`bootAnimationWallpaperId` / `bootAnimationWallpaperKind`、`bootAnimationLocalPath`、`bootAnimationFitMode`、`bootAnimationMaxDurationMs`、`bootAnimationSoundEnabled`、`bootAnimationVolume`。

`frameCacheEnabled` **没有面板控件**（默认 `true`；要改只能写 profile `config`）。壁纸库的**收藏 / 隐藏 / 最近使用**与用户属性不是设置字段，只存 localStorage（见本节末尾）；**搜索 / 类型 / 排序是面板临时状态**，刷新即恢复默认。

## 设置字段

| 字段 | 默认 | 说明 |
|---|---|---|
| `selectedWallpaperId` | 空 | 选中的壁纸（空 = 恢复 DSH 默认背景） |
| `wallpaperDir` | 空 | Steam workshop 壁纸目录 |
| `weAssetsDir` | 空 | Wallpaper Engine 安装目录（读内置粒子/效果纹理） |
| `customMediaPath` | `''` | 自定义图片/视频的绝对路径（文件或文件夹）。文件夹只扫描一层，每个媒体文件各算一张壁纸；`''` = 未配置 |
| `overlayOpacity` | `0.35` | 壁纸层上方遮罩的不透明度；面板「壁纸画面」卡可调 |
| `blurEnabled` / `blurRadius` | `false` / `12` | 背景模糊与半径；面板「壁纸画面」卡可调，半径拖到 0 会自动关掉开关 |
| `chatGlassEnabled` | `true` | 内容区毛玻璃：给 920px 消息列与面板页（自动化任务等）内容列加一层玻璃（壁纸不压暗）；面板「内容区」卡可调 |
| `chatGlassStrength` | `20` | 毛玻璃强度 0–100：20 = 不透明度 32% + 模糊 6px（映射 20%–82% / 0–32px）；面板页内容列下限 45% / 8px；≤5% 视为关，面板可调 |
| `kenBurns` | `true` | 图片壁纸的缓慢缩放动效；面板「壁纸画面」卡可调 |
| `fitMode` | `cover` | 画面适配：`cover` 裁剪铺满 / `contain` 完整显示（可能留边）/ `stretch` 拉伸铺满；面板可调 |
| `glowEnabled` | `true` | 应用级光晕（全屏后处理，仅 scene 壁纸） |
| `glowThreshold` | `0.65` | 光晕亮度门槛（0–0.99，越低发光区域越多） |
| `glowStrength` | `0.35` | 光晕强度（0–4；2026-11-17 起按 WE 口径计算，同一值比旧版淡约 2.9 倍 —— 想恢复旧观感调到 ≈ `1.0`） |
| `paused` | `false` | 暂停壁纸渲染（省电；视频壁纸同时停播） |
| `pauseOnHidden` | `true` | 页面切到后台/最小化时自动暂停，回到前台恢复 |
| `qualityScale` | `1` | 画质档位：渲染像素比倍率（0.5–1，越小越省显存） |
| `soundEnabled` | `true` | 壁纸声音总开关：scene 壁纸的音效对象 + 视频壁纸自带音轨；面板「声音」卡有开关，改完立即生效 |
| `soundVolume` | `1` | 壁纸声音音量 0–1：scene 音效对象与视频壁纸共用；面板「声音」卡滑杆，拖动即时生效 |
| `mediaIntegrationEnabled` | `true` | 系统媒体集成（Windows SMTC）：读系统播放器的歌曲/封面让壁纸联动；面板「媒体集成」卡可关，关闭后不启动轮询、立即隐藏媒体层 |
| `rotationEnabled` | `false` | 自动轮播开关 |
| `rotationIntervalMs` | `300000` | 轮播间隔（1–30 分钟；面板档位为 1 / 5 / 10 / 30 分钟） |
| `rotationOrder` | `sequential` | 轮播顺序：`sequential` 顺序 / `random` 随机 |
| `textColorMode` | `auto` | 贴壁纸的文字颜色：`auto` 按壁纸测光自动选黑/白 / `white` / `black` / `custom`（取 `textColor`）；面板「文字可读性」卡可调 |
| `textColor` | `#ffffff` | 自定义文字色，仅 `textColorMode: custom` 时生效 |
| `textOutline` | `0` | 文字描边档位 0–3（0 = 无描边），越深越耐浅色 / 花杂壁纸 |
| `frameCacheEnabled` | `true` | scene 首帧抓帧缓存（写入数据目录 `frames/`，供降级链使用）；面板无控件 |
| `bootAnimationEnabled` | `false` | 开机动画总开关（设置 →「Wallpaper 壁纸」→「开机动画」tab，默认关闭；默认不记忆 tab） |
| `bootAnimationSource` | `we` | 素材来源：`we` = WE 库壁纸 / `local` = 本地视频文件 |
| `bootAnimationWallpaperId` | 空 | WE 素材的壁纸 id（面板选择时与 kind 一起写入） |
| `bootAnimationWallpaperKind` | 空 | 素材类型：`video` / `image`（启动时免拉列表判断） |
| `bootAnimationLocalPath` | 空 | 本地视频的绝对路径（桌面端点「选择文件…」用系统选择器自动填入；web 端手填。host 仅回环来源流式读取，拒绝 UNC / 网络路径） |
| `bootAnimationFitMode` | `cover` | 展示方式：`tile` 平铺（仅图片）/ `contain` 居中 / `stretch` 挤压 / `cover` 裁切填满 |
| `bootAnimationMaxDurationMs` | `6000` | 最长播放（0–30000 ms；0 = 视频播完为止，图片固定约 4 秒） |
| `bootAnimationSoundEnabled` | `true` | 开机动画声音（桌面版直接出声；浏览器冷启动没有用户手势时自动播放策略会先静音） |
| `bootAnimationVolume` | `1` | 开机动画音量 0–1（开机动画 tab「声音」卡滑杆） |
| `texMaxMipBytes` | `536870912`（512 MiB） | **纹理解压预算**：单条 mip 解压上限（安全加固，正常素材用不到） |
| `texMaxTextureBytes` | `1073741824`（1 GiB） | 单个 `.tex` 全部 mip 解压总和上限 |
| `texMaxMipCount` | `4096` | 单个 `.tex` 的 mip 条数上限 |
| `texMaxDimension` | `16384` | 单条 mip 宽/高上限（WebGL2 最大纹理尺寸） |

> **纹理解压预算（`texMax*`）一般不需要改**：它是 1.0 的安全加固——`.tex` 里「解压后多大」是第三方素材自己写的，此前按它直接分配内存，恶意/损坏素材可让页面内存爆掉。现在分配大小按「格式 + 宽高」推导，声明不一致、空载荷或超预算的纹理会被拒绝（该纹理缺失，走正常降级链）。
>
> 只有当**某张合法壁纸的超大纹理**被误拒（表现为该纹理缺失/白图/该壁纸回退预览）时，才需要按需调大对应上限，改完刷新页面生效。建议按需只调大被触发的那个字段（例如 8K RGBA 素材只需确认 `texMaxMipBytes ≥ 268435456`）。

优先级：用户设置 > profile `cordis.patch.yml` 的 `config` > 缺省。

## DSH 版本兼容

**DSH 版本兼容（1.4 起）**：本插件要求 DSH **`>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`**（声明在 `package.json` 的 `engines.dsh`；DSH 0.2.1 起会优先按该字段做安装/加载兼容检查）。`<0.5.0-0` 排除 0.5 的预发布（DSH 校验开启 `includePrerelease`）。设置命名空间 = profile **条目 id** `dsh-wallpaper-engine`，改动写进 profile `cordis.patch.yml`。

- **1.0 移除了对 DSH ≤0.1.6 的旧设置路径**（`~/.dsh/settings.yaml`）。仍使用 0.1.x 的用户需先升级 DSH 再安装本插件；继续用旧版 DSH 的请停留在 **0.13.1**。
- 0.1.7-alpha.1 ~ 0.1.x 的设置机制与 0.2.x 相同；1.0 只在 **0.2.0-rc.1 / 0.2.2-rc.1** 上做过真机验证，1.3.0 在 **0.3.0-rc.4** 上完成桌面真机复验；1.4.0 适配 **0.4.0-rc.1** 的插件页改版与 Web 壁纸伴生源自愈（插件页计算样式 e2e、背景层 DOM 测试通过，桌面整页待复验；0.3.0 / 0.4.0 正式版未测）；`engines.dsh` 按实测下限 + 当前支持线的上界声明。
- 升级、跨版本行为变更与废弃策略见[更新日志](../CHANGELOG.md)与[贡献指南](../CONTRIBUTING.md)。

想手工预置配置，写 profile `cordis.patch.yml`：

```yaml
- id: dsh-wallpaper-engine
  config:
    wallpaperDir: D:/Steam/steamapps/workshop/content/431960
    weAssetsDir: D:/Steam/steamapps/common/wallpaper_engine
    selectedWallpaperId: "3789244610"
```

## 字段与本地状态的区别

- 上表都是**设置字段**，可写进 profile `cordis.patch.yml` 的 `config`；面板改动除用户属性（提交后重装配当前壁纸才生效）外都**立即生效**。
- `fitMode` / Ken Burns 只对图片 / 视频壁纸生效（scene 由渲染器自绘；Ken Burns 仅图片）。
- 壁纸库的**收藏 / 隐藏 / 最近使用**（`we:fav` / `we:hidden` / `we:recent`）与**用户属性**（`we:userprop:<wallpaperId>:<key>`）是浏览器侧 UI 状态，**只存 localStorage**，不能写进 profile config，也不跨浏览器 / 端口同步。

> ⚠️ 光晕默认值 `0.65` / `0.35` 是 **2026-09-21 由用户在真机面板上试出来的**（按「亮部不过曝」定档；6 张壁纸的标定数据见[`fixes/threejs-path-fixes.md`](fixes/threejs-path-fixes.md)的 Glow 标定段）。**2026-11-17 起亮部取值口径改成与 Wallpaper Engine 同式**（`clamp(max(r,g,b) − 阈值, 0, 1)`，不再除以 `1 − 阈值`），同一组滑杆值比旧版淡约 2.9 倍：`0.35` 现在是「清淡档」，**想恢复旧观感把强度调到 ≈ `1.0`**（面板即时生效）。实测 `3817739578`（Lake at sunset[无雨]）左上 1/4 纯白占比 21.4% → **9.8%**，同帧桌面 WE 为 10.1%。

## 相关文档

- [安装、升级与卸载](install.md)
- [使用手册](user-guide.md)
- [文档中心](README.md)
