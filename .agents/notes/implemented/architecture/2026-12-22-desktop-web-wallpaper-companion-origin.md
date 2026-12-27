# Agent Note: 桌面 web 壁纸的回环只读伴生源

Status: implemented

## Problem

DSH Desktop `0.3.0-rc.4` 下，桌面页面的 origin 是 `dsh-app://app`。DSH 主进程只在 `dsh-app://app` 的协议转发中附加 `dsh-desktop-session` 私有凭据，并删除 `cookie` / `origin` / `sec-fetch-site`；该凭据不进入渲染器 Cookie。`__DSH_TRANSPORT__.streamBaseUrl` 只是宿主 HTTP origin，并不是一份壁纸 iframe 可用的凭据。

`background-layer.ts` 的桌面分支原先把 web 壁纸 iframe 直接指向 `streamBaseUrl`。实测该导航不带凭据，且携带 `Sec-Fetch-Site: cross-site`；DSH 0.3 的 Web 路由默认 `required`，来源校验先于认证、对匿名路由也生效 ⇒ 普通未认证请求 401，带 `Sec-Fetch-Site: cross-site` 的请求 403，请求到不了壁纸路由，web 壁纸停在空白。

同时 iframe 必须「与自身素材同源 + 与宿主跨源」：去掉 `allow-same-origin` 会落 opaque origin，壁纸自己的 img/video 也算跨源，WebGL `texImage2D` 抛 SecurityError、画面空白；留在 `dsh-app://app` 下保留 `allow-same-origin` 又会与宿主同源、可读 `parent.document`。DSH 0.3 收紧桌面认证后，旧的「宿主 HTTP origin 承载」与「不另起端口」无法同时满足。

## Decision

桌面壳的 web 壁纸改用**插件自有、仅回环的只读伴生静态源**（`src/host/web-origin.ts`；静态解析与 HTML 注入复用 `src/host/web-assets.ts` 的共享 helper）：

- **控制路由**：在现有 DSH WebServer 注册 exact 路由 `GET /wallpapers/companion-origin`（`WALLPAPER_ROUTES.companionOrigin`），维持默认 `required` 认证，经 `dsh-app://app` 转发自动带私有凭据；成功返回 `{version:1, baseUrl}` 与 `Cache-Control: no-store`，首次请求惰性启动，失败回 503、不打断插件加载。
- **伴生源**：`createWebOriginServer` 只 `listen(0, '127.0.0.1')`（OS 分配随机端口），每次插件实例生成 32 字节随机数并以 base64url（43 字符）作为 capability，置于路径 `/w/<capability>/<id>/<entry>`；不落盘、不写日志，实例生命周期内不变。它只读配置素材目录里 `type: 'web'` 条目的静态文件，沿用既有入口解析（`project.json.file`）与 HTML shim 注入；`GET`/`HEAD` only，单段 `Range` 支持 206/416，静态二进制流式发送、HTML 注入走上限读取；无 CORS、目录列表和写接口。错误/缺失 capability、越界、非 web 或缺失一律 404，错误 Host 403。
- **客户端**：只有 `planWebFrameOrigin` 判为 `transport`（桌面壳）才走新路径。`showWeb` 先 `fetch` 控制路由 → 校验 `version:1`、`http:`、`127.0.0.1:<port>`、`/w/<43字符>`（`parseCompanionOrigin`）→ `companionWebFrameSpec` 生成 URL 与 `sandbox="allow-scripts allow-same-origin"` → 仍先挂载并强制布局再赋 `src`。控制请求期间保留旧帧，`frameToken` 作废迟到结果。失败只告警一次并回退旧 `streamBaseUrl` 直连；该直连在 DSH 0.3 下仍会 403，只是让界面与 scene/video 壁纸不被连带破坏。resize 重建复用首次成功的最终 `WebFrameSpec`（同 URL、同沙箱），不再发第二次控制请求。
- **范围与生命周期**：`dsh web` 的 alternate-loopback（另一回环主机名 + 探活）→ fallback 逻辑、`/wallpapers/web` 旧路由及其 `guiHosts` Host 绑定都不变；伴生源**不经过** `/wallpapers/web` 的 `guiHosts` 判定。伴生源归当前插件实例所有，由 `httpCtx.effect` 的清理函数 `dispose()` 关闭，旧 URL 失效。此前[桌面壳的 `/wallpapers/web` Host 绑定](../bug-fix/2026-11-12-desktop-shell-web-host-gate.md)的修法仍约束旧路由；其中「桌面 iframe 以宿主 HTTP origin 承载」的桌面分支由本决策接续（该笔记作为 2026-11-12 的历史决策不改写）。[web 入口跟随 `project.json.file`](../bug-fix/2026-11-12-web-wallpaper-entry-file.md) 与[指针直传 shim](../bug-fix/2026-10-15-web-wallpaper-pointer-passthrough.md) 的契约由新路径沿用。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `9ea89ca`

## Alternatives considered

**只把 `/wallpapers/web` 标成 `auth: 'anonymous'`。** 保留既有路由与 iframe 结构，改动最小。不用：DSH 0.3 的跨站来源校验先于认证、对匿名路由也生效，带 `Sec-Fetch-Site: cross-site` 的导航仍被 403；还会把本地壁纸文件路由向局域网访问打开，收益为零、风险更大。

**在 `dsh-app://app` 下保留 `allow-same-origin` 直接加载壁纸。** 不必新建回环源或搬运 capability。不用：iframe 与宿主同源，壁纸可读 `parent.document`、GUI 的 localStorage 与插件 API 对象，破坏整个沙箱隔离。

**去掉 `allow-same-origin`，退回 opaque origin。** 一行沙箱改动即可绕开认证问题，且无需新端口。不用：壁纸自己的 img/video 也变成跨源，WebGL `texImage2D` 抛 SecurityError、贴图类壁纸依旧空白；它只能救纯 DOM/CSS 样本，不是通用修复。

**等 DSH 上游提供正式的「插件受信隔离源」接口。** 长期看比自己维护一个 HTTP 服务更干净，也无需每个插件实例占端口。不采用：依赖上游设计、发版与用户升级；现有 `0.3.0-rc.4` 安装的 web 壁纸仍然空白。若将来上游给出官方接缝，可再替换本方案。

## Consequences

**收益：** 桌面 0.3 下 web 壁纸重新有可用的 HTTP 承载，且不把 DSH 私有凭据交给渲染器或壁纸；iframe 仍与 GUI 跨源、与素材同源，保留 `allow-same-origin` 以支持 WebGL 贴图、视频/音频与 DOM。相比旧桌面路径（壁纸与插件 API 同源），伴生源的读取面收窄为「配置目录内 web 壁纸的静态文件」。`dsh web` 的 alternate-loopback/fallback 与旧路由 Host 绑定不变。

**2026-12-27 补强（DSH 0.4.0 宿主 HMR）：** 桌面 transport 显示 Web 壁纸期间每 2s 复核 `/wallpapers/companion-origin`；宿主插件实例被替换导致端口/capability 变化时自动重建 iframe，复核失败保留现帧重试。实现与取舍见[Web 壁纸伴生源自愈](../bug-fix/2026-12-27-web-companion-origin-recovery.md)。

**代价：** 每个插件实例多一个仅回环的随机端口与进程级 capability（不落盘，重载后重新领取）；需长期维护流式/单段 Range、HTML 注入、路径校验与 Host 绑定等安全边界；capability 在 URL 路径中，只能靠 `Referrer-Policy: no-referrer`、`Cache-Control: no-store` 与 Host 绑定收口；控制请求失败后的旧 `streamBaseUrl` 回退在 DSH 0.3 下仍会 403，不是恢复路径。

**验证边界：** 自动化全量门禁（`pnpm test`、`typecheck:tests` 基线、`verify:arch`、`build`/`build:client`，重建产物与 HEAD 一致）通过；真实打包 DSH `0.3.0-rc.4` 的 web profile 宿主集成（临时 `DSH_HOME`，浏览器注入 `__DSH_TRANSPORT__` 走桌面 transport 分支）通过——控制路由 200、伴生源资源 200/206、视频 `readyState=4` 且 `currentTime` 前进、WebGL/DOM 样本可见、resize 后同 URL/沙箱、无 token 404、错 Host 403、未登录控制路由 401、iframe 读 `parent.document` 抛 `SecurityError`、切 scene 后 iframe 移除。用户重启 DSH Desktop 后确认目标 web 壁纸正常显示（2026-12-22，DSH `0.3.0-rc.4`）；0.3.0 正式版未实测，`README.md` 的 DSH 支持矩阵已列为 `0.2.x / 0.3.0-rc.4`。设计与验收口径见[设计文档](../../../../docs/superpowers/specs/2026-12-22-desktop-web-wallpaper-companion-origin-design.md)。
