# Agent Note: 宿主重载后 Web 壁纸伴生源自愈

Status: implemented

## Problem

DSH 0.4.0-rc.1 的宿主 HMR（`dsh-hmr`）会在 Plugin Manager 重配或 profile recomposition 时替换已加载文件发生变化的 link 包插件实例。`src/host/web-origin.ts` 的随机端口与 capability 归宿主插件实例所有：旧实例 `dispose()` 后 HTTP 服务关闭，旧 URL 永久失效；新实例要到下一次 `/wallpapers/companion-origin` 请求才会启动新的伴生源。

客户端 `background-layer.ts` 的桌面 transport 路径只在 `showWeb` 当时领取一次伴生源。旧 iframe 持有旧地址，宿主插件被替换后它加载不到任何东西，而插件没有失败回退或地址复核，Web 类型壁纸就一直空白；scene / video 用稳定的 `/wallpapers/...` 路由不受影响。开发时重新构建 link 包（尤其 `lib/` 文件被重写，mtime 变化）后再发生任意 Plugin Manager 操作，就会触发这条链。

## Decision

- **显示期间定时复核伴生源地址**：`background-layer.ts` 新增 `WEB_COMPANION_RECHECK_MS = 2000`。桌面 transport 分支在显示 Web 壁纸时记录 `webUseCompanion`、`webPagePath`、`webCompanionBase`，并在首次 commit 后调用 `scheduleCompanionRecheck(token)`；每 2s 经已认证的 `/wallpapers/companion-origin` 复核一次。
- **地址变化才重建**：复核返回同一 `baseUrl` 不重建 iframe；返回不同 `baseUrl`（宿主插件被替换 ⇒ 新端口/capability）时取消在途 resize 预载，用 `companionWebFrameSpec(baseUrl, webPagePath)` 与 `commitWebSpec` 重建 iframe，沙箱仍为 `allow-scripts allow-same-origin`。`token !== frameToken` 或已切走时丢弃迟到结果。
- **失败保留现帧并继续重试**：复核请求失败或响应非法时不拆当前 iframe，只安排下一轮复核；初次领取失败仍保持原行为（warn 一次并回退旧直连），但同时启动复核，伴生源恢复后自动换回可用 iframe。
- **生命周期收口**：`stopWebResizeReload()`（换下一张 web、切到非 web、`showNone`、teardown 都会触发）清复核定时器并复位三个 web 状态；非桌面 transport 的探活 / fallback 路径不启动复核。
- **验证**：`tests/dom/background-layer.dom.test.ts` 新增 3 条（宿主换源后重建 iframe、初次失败回退后恢复、复核失败继续重试 / 同源不重建 / 切走后停止请求），61 条 DOM 测试通过；完整 `npm test` 2510 通过 1 跳过；`typecheck:tests`、`verify:arch`、`build`、`build:client` 通过。桌面窗口截图授权不可用，真机外观需刷新页面加载新客户端后复验。

## Alternatives considered

**只提示用户刷新页面或重新选择壁纸。** 刷新会重新 `showWeb` 并领取新伴生源，但宿主每次被 DSH HMR 替换都会复发；用户无感自愈更好，否决仅提示。

**跨宿主插件重载保留同一个伴生源服务器。** 把端口/capability 存到模块级全局可避开地址变化，但旧实例的 `dispose` 约定与 capability 每实例轮换被打破，关闭插件后仍可能残留可访问的本地服务，且与既有生命周期 / 安全测试冲突，否决。

**只在 iframe `load`/`error` 时重试。** 跨源 iframe 的网络失败与正常 load 在父页都只能看到 `load`（且原地址失效后不一定再次触发），无法可靠区分壁纸是否真的显示；主动复核公开控制路由更可控，否决。

**订阅 DSH HMR 内部事件触发重取。** 依赖未公开的客户端事件契约，DSH 版本升级容易失效；2s 一次本机小请求足够轻，否决。

**退回 opaque origin 或允许宿主同源承载。** opaque origin 会让壁纸自身 img/video 变成跨源，WebGL 贴图类壁纸空白；同源承载会让壁纸读到宿主 DOM 与凭据，破坏沙箱，否决。

## Consequences

**收益：** DSH 0.4.0 宿主 HMR / Plugin Manager 操作导致 Web 壁纸伴生源更换后，桌面端 Web 壁纸最长约 2s（加一次本机请求耗时）自动恢复，无需刷新或重新选择；初次控制请求赶上宿主重载窗口时也会自动从旧直连回退切换到伴生源。

**代价：** 桌面 transport 的 Web 壁纸显示期间每 2s 多一次本机已认证控制请求；插件被长时间禁用而客户端仍存活时会持续重试，直到切走或页面卸载；复核逻辑依赖 `webOrigin` 继续按实例轮换 capability，以及 `/wallpapers/companion-origin` 始终经桌面协议转发可达。**既有、本次未修：** `e2e:card` 的 0.3 产物 CSS 提取在 0.4.0 上失败；`check:release` ④ 版本/市场索引未 bump 仍红；`verify-note-anchors.ts` 历史基线违规。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `8ba23ba`
