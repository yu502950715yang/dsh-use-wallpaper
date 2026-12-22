# 桌面版 web 壁纸回环伴生源设计

> 日期：2026-12-22 ｜ 状态：已实现，待原生桌面壳复验 ｜ 已选方向：方案 A（插件自有回环伴生源）
>
> 验证现状（2026-12-22）：自动化门禁与真实打包 DSH `0.3.0-rc.4` 的 web profile 宿主集成通过（临时 `DSH_HOME`，浏览器注入 `__DSH_TRANSPORT__` 走桌面 transport 分支）；原生 Desktop `dsh-app://app` 壳端到端复验尚未执行，`README.md` 的 DSH 支持矩阵保持 `0.2.x`。

## 1. 背景

DSH Desktop `0.3.0-rc.4` 下，新安装的 web 壁纸 `3857278001`「废墟、飞瀑与佩丽卡」停在空白。
壁纸素材和插件渲染代码本身正常：在同一台机器用真实 Edge 加载插件生产路由的沙箱 iframe，
画面、时钟、3840×2160 VP9 视频与 81.5 MB 的 `assets/falls.webm` 都正常。

根因在桌面端的承载 origin：

- 桌面页面的 origin 是 `dsh-app://app`。DSH 主进程只在 `dsh-app://app` 的协议转发中附加
  `dsh-desktop-session` 私有凭据，并删除 `cookie` / `origin` / `sec-fetch-site`；该凭据不进入渲染器
  Cookie。`__DSH_TRANSPORT__.streamBaseUrl` 只是宿主 HTTP origin（当前为 `http://127.0.0.1:58653`）。
- `background-layer.ts` 的桌面分支把 web 壁纸 iframe 直接指向这个 HTTP origin。实测该导航携带
  `Sec-Fetch-Site: cross-site` 且不带凭据；DSH 0.3 的 Web 路由默认 `required`，且来源校验先于认证、
  对匿名路由也生效。对当前宿主依次实测：普通未认证请求返回 401，带 `sec-fetch-site: cross-site`
  的请求返回 403。请求没有到达壁纸路由。
- 插件的 `/wallpapers/web` 注册没有声明 `auth`，因此按新默认走 `required`。不能只改成
  `auth: 'anonymous'`：跨站来源校验仍会拒绝。也不能让 `dsh-app://app/...` 的 iframe 保留
  `allow-same-origin`：壁纸将与宿主同源，可访问 `parent.document`。

因此修复要让 web 壁纸的文档与素材来自一个**自身同源、与宿主跨源、无需 DSH 凭据**的源。旧说明里
「不另起端口」的约束，在 DSH 0.3 桌面端主动收紧认证后已无法同时满足；本次仅对桌面端放宽它。

## 2. 目标

- DSH Desktop `0.3.0-rc.4` 上恢复所有 web 壁纸：本地相对资源、WebGL 贴图、视频/音频、canvas 与
  DOM 动画都正常，且不改壁纸文件。
- 壁纸 iframe 仍是「与自身素材同源 + 与 DSH GUI 跨源」；保留现有 `sandbox="allow-scripts
  allow-same-origin"`、指针 shim、声音 shim、先挂载再赋 `src`、resize 后重建 iframe 等契约。
- 不依赖 DSH 改源码或改用户的认证配置；不把 DSH 私有凭据交给渲染器或壁纸。
- 开启的回环服务只能读取当前配置的素材目录里 `type: "web"` 壁纸的静态文件，不能成为通用文件口子
  或控制面入口。
- 非桌面模式（`dsh web`）行为不变。

## 3. 非目标

- 不修 `dsh web` 或局域网/隧道访问的 web 壁纸行为；本次只替换桌面分支。
- 不改 DSH 安装包、DSH WebServer 路由的默认认证，不推动 DSH 上游新增协议。
- 不为伴生源增加列表、设置、属性、抓帧、本地媒体、开机动画或任何写接口。
- 不做 token 持久化、轮换 UI、跨设备访问、HTTPS 或自定义域名。
- 不改 scene/video 壁纸路径，不改变 web 壁纸无 preview 回退这一既有行为。
- 不为「用户打开的是网页/终端里的任意恶意页面」提供认证；伴生源不是公开服务，仅用于被 GUI 加载的
  本地 web 壁纸。

## 4. 总体结构

```
DSH 渲染器（dsh-app://app）
    │  GET /wallpapers/companion-origin   （相对 URL，经 DSH 认证转发）
    ▼
壁纸插件 Host 进程
    ├─ 既有 DSH WebServer 路由：列表、媒体、属性、控制面等（不变）
    └─ 回环伴生 HTTP 源：http://127.0.0.1:<随机端口>/w/<capability>/<id>/<entry>
                                   ▲
                                   │ iframe 文档 + CSS/JS/图片/音视频
    沙箱 iframe：origin = 回环伴生源，sandbox="allow-scripts allow-same-origin"
```

- 伴生源是**独立于 DSH WebServer 的 Node `http.Server`**，由插件 Host 进程拥有；不是新的 DSH 路由，
  不共享 DSH 的 Cookie、认证中间件或 Host 校验。
- DSH 只负责把一个不透明的 `baseUrl` 交给已认证的客户端。壁纸 iframe 的请求不经过 DSH。
- 原来的 `dsh-app` 页面与伴生源仍是不同 origin；iframe 的 `allow-same-origin` 只让它相对伴生源同源。

建议的模块边界如下；实施时可调整文件切分，但不得破坏职责边界：

| 单元 | 职责 |
|---|---|
| `src/host/web-origin.ts` | 单例伴生服务器的启动、随机端口与 capability、关闭、生命周期；不依赖 DSH |
| `src/host/web-assets.ts` | 从 `routes.ts` 抽出的、与传输无关的 web 素材解析/校验/响应逻辑；旧 `/wallpapers/web` 与伴生源共用 |
| `src/shared/routes.ts` | 新增控制路由常量与把 `baseUrl` 拼成壁纸入口地址的纯函数 |
| `src/client/background-layer.ts` | 桌面分支取 `baseUrl`、组装 `WebFrameSpec`、重建时复用同一规格 |

## 5. 接口与流程

### 5.1 控制路由：领取伴生源地址

在现有 DSH WebServer 上新注册一个 **exact** 路由：

```text
GET /wallpapers/companion-origin
200 application/json
{ "version": 1, "baseUrl": "http://127.0.0.1:<port>/w/<capability>" }
```

- 名称避开 `/wallpapers/web` 前缀（仓库已有教训：`local-probe` 会被前缀路由截走）。
- 维持 DSH 默认的 `required` 认证，不新增 `auth: 'anonymous'`。桌面端客户端的相对 `fetch` 经
  `dsh-app://app` 转发，由 DSH 自动附加私有凭据；这正是普通插件 API 一直在走的路。
- `Cache-Control: no-store`。同一插件实例重复请求返回同一 `baseUrl`。
- 首次请求时惰性启动：`listen(0, '127.0.0.1')` 让系统分配端口，随机生成 capability。
  并发请求复用同一个启动 Promise；启动失败返回 503，之后允许再试，不把异常抛给插件加载流程。
- 响应含 `version: 1`；客户端只接受该版本、协议 `http:`、主机 `127.0.0.1` 的绝对 URL。
- 启动失败只记一条不含 URL/token 的警告；客户端回退到现有路径，界面本身不受影响。

### 5.2 伴生源 URL 与请求范围

```text
http://127.0.0.1:<port>/w/<capability>/<id>/<project.json.file>
http://127.0.0.1:<port>/w/<capability>/<id>/assets/<relative asset path>
```

- `<port>` 与 `<capability>` 都由插件 Host 生成，进程生命周期内不变；不落盘、不写日志。
- `<capability>` 用 32 字节 CSPRNG 转 base64url；它在 URL 路径中，因为 iframe 导航不能加自定义头。
- `<id>` 与 `<entry>` / 路径段使用与当前 `/wallpapers/web` 相同的入口解析与白名单规则；
  `project.json.file` 的合法相对入口（非 `index.html`）必须继续生效。
- 只接受配置的素材目录中 `type === "web"` 的条目；目录/条目不存在、不是 web、越界或 token 不匹配
  统一回 404，不泄露是哪一个条件失败。
- 仅 `GET` / `HEAD`；其它方法 405。查询串不参与取文件路径。没有目录列表或索引自动发现；
  `/w/<capability>/` 本身不列目录。
- 伴生源只挂 `/w/<capability>/...`，不提供任何 DSH 插件控制路由；`/`、`/wallpapers/*` 等均 404。

### 5.3 响应语义

- 复用现有 web 文件校验与 MIME 表（`.html`、`.js`、`.css`、`.png`、`.jpg`、`.webm` 等与浏览器兼容）；
  未知扩展名 `application/octet-stream`。
- `.html` / `.htm` 响应仍执行 `injectWebShims`，注入指针与声音 shim；注入失败保留原文，语义同旧路由。
- 响应头至少包含：`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、
  `Referrer-Policy: no-referrer`。**不**发送 CORS 许可头（壁纸素材与页面同源，不需要跨源读取）。
- 静态二进制用 `fs.createReadStream` 按 `Content-Length` 流式发送，不整块读入 Buffer；
  HTML 注入仍走有大小上限的读取路径。沿用 `MAX_WEB_ASSET_BYTES = 128 MiB`。
- 静态文件支持单段 `Range: bytes=...`：合法范围返回 206、`Content-Range` 与 `Content-Length`；
  不可满足返回 416（`Content-Range: bytes */<size>`）；多段或无法解析的 Range 按整文件 200 处理。
  `HEAD` 只回头。HTML 因要注入，不支持 Range。
- 该壁纸的 81.5 MB `falls.webm` 是首个真实大文件回归用例；不要求把现有 `/wallpapers/web` 一并改成
  Range，只要求共用解析/校验，不复用「整块读文件」的实现给伴生源。

### 5.4 客户端流程

1. 控制器、轮播或 `window.__wallpaperEngine.show({kind:'web'})` 仍调用 `layer.showWeb(relativeUrl)`；
   不新增外部调用契约。`showWeb` 可在内部等伴生源地址，不改成要求所有调用方 `await`。
2. 现有 `planWebFrameOrigin` 判为 `transport`（桌面壳）时走新路径；其它分支（`dsh web` 的
   alternate-loopback → fallback）保持现状。桌面识别不依赖版本号。
3. 桌面分支先 `GET /wallpapers/companion-origin`；请求期间保留当前旧帧，不先清空 `fill`，
   并继续沿用 `frameToken` 防竞态：等待中切换壁纸/取消，就丢弃迟到的结果。
4. 成功后组装完整 URL，例如
   `http://127.0.0.1:51423/w/<capability>/3857278001/index.html`，创建
   `sandbox="allow-scripts allow-same-origin"` 的 iframe，走现有 `attachWebFrame`（含 `load`、指针桥、
   声音补发）。
5. **resize 重建复用已解析的最终帧规格**：目前 `reloadWebFrame` 重新调用
   `webFrameSpec(url, loc, altOrigin)`；新路径要保存 `{url, sandbox}` 或等价的最小规格，重建时不再
   拼宿主 origin、也不再等第二次控制请求。新帧先 `visibility:hidden` 预载，`load` 后替换旧帧的
   现有行为不变。
6. 控制请求失败（网络错误、非 2xx、超时或响应结构非法）：回退到今天的桌面直连路径并记一条
   `console.warn`。本次不弹错误、不循环重试；下次 `showWeb` 重新尝试。

### 5.5 生命周期与配置变化

- 服务器归当前插件实例所有；在 `apply` 所属 Context 的 `effect` 清理函数里关闭：
  `server.close()` + 断开遗留连接，之后旧 URL 不再可读。不要用进程级单例让 HMR/重载后残留旧端口。
- 未选择 web 壁纸时不启动、不占端口；无论插件卸载、禁用还是 Host 退出，都由同一清理路径关闭。
- 每次请求实时读取现有 wallpaper 目录配置（与当前路由的 `state` 读取方式一致）；不因换目录重启
  服务器，也不缓存文件内容。`project.json`/素材变化立即反映（no-store）。
- `baseUrl` 只存在于 Host 内存与当前客户端调用中。页面刷新/插件重载后重新领取；不得写入设置、
  `localStorage`、日志或磁盘缓存。

## 6. 安全边界

伴生源是本设计唯一新增的监听面，必须同时满足：

1. **仅 IPv4 回环 + 随机端口**：`listen(0, '127.0.0.1')`，不监听 `0.0.0.0`、不向局域网开放。
2. **能力令牌是准入条件**：256-bit 随机数；按常量时间比较路径中的 capability。错误/缺失一律 404，
   不返回「token 错误」之类的区分信息。端口本身不是秘密。
3. **Host 绑定**：只接受 `Host: 127.0.0.1:<当前端口>`；其它 Host（DNS rebinding）直接 403。
4. **路径封闭**：只从配置目录解析 `type:web` 条目内的普通文件；逐段拒绝 `..`、编码后的分隔符、
   `\`、`:`、NUL；解析后做目录前缀与 `realpath` 校验，软链接不得逃出壁纸目录；不读 query 指定的路径。
5. **只读静态**：GET/HEAD only，不暴露控制面，不允许写/上传/目录列表。CORS 不开放；
   `Referrer-Policy: no-referrer` 避免含 capability 的 URL 通过 Referer 外泄。
6. **不接触 DSH 私有凭据**：伴生源不引用 `dsh-desktop-session`，也不要求渲染器提供它；
   已有 DSH 路由与 DSH 主机保持原样。

能力令牌的有效范围是「当前 Host 进程能读到的配置内 web 壁纸素材」。同源壁纸拿到自己的 URL 后，
理论上可改 id 读同目录下另一张 web 壁纸的静态文件；它不能借此读其它本地文件、本地媒体、设置或
DSH API。相比旧桌面路径（壁纸与 DSH 插件 API 同源），这是更强的隔离。不把壁纸页面视为可信内容：
iframe 的 `allow-same-origin` 只对伴生源生效，父页面仍是 `dsh-app://app`（跨源）。

## 7. 兼容与回退

- 验收基线：Windows DSH Desktop `0.3.0-rc.4`，`3857278001` 正常显示并播放；同在桌面上验证
  WebGL 贴图样本与普通 DOM 样本，证明保留 `allow-same-origin` 的价值。
- 桌面端不再把 `streamBaseUrl` 拼成 iframe URL；它依然可留给现有 `readTransportOrigin` 判定
  「这是桌面壳」和旧分支的保守回退，不删公共函数。
- `dsh web` 仍使用现有的 alternate-loopback 探测路径；不改其 Cookie/Origin 行为，避免顺手扩大范围。
- 伴生源启动/控制接口失败时，桌面退回旧路径。旧路径在 0.3.0-rc.4 下仍会被 403，所以这只是
  「不破坏界面、不丢场景/视频壁纸」的兜底，不是验收通过条件。
- 发布前按实际真机结果更新 `README.md` 支持矩阵与 `AGENT.md` / `docs/technical-notes.md` 的
  origin 约束（记录「桌面端优先伴生源；非桌面维持旧路径」）；`package.json` 的版本区间与是否
  宣告 0.3 支持由发布流程按实测决定，不在本次设计内擅改。

## 8. 测试与验收

### 8.1 自动化单元/契约测试

- 新增 `tests/web-origin.test.ts`（名称可随模块名调整）：
  - 监听地址是 `127.0.0.1`，端口为 0 分配；同一实例重复 `ensureStarted` 返回同一 base。
  - 错误/缺失/超长/编码变形 token → 404；`Host` 不符 → 403；POST 等 → 405；只能访问 `/w/...`。
  - 合法文件 → 200、正确 MIME；`.html` 含两项 shim 且仍可执行；`HEAD` 无 body。
  - 目录穿越、`%2e%2e`、反斜杠、冒号、NUL、软链接逃逸、非 web 条目、未知 id → 拒绝且不读外部文件。
  - 81 MB 级别不会整块入内存：`Content-Length` 正确、可流式；Range 单段 206 字节精确、
    不可满足 416；超过 128 MiB → 413；`Cache-Control: no-store` / `nosniff` / `no-referrer`。
  - `dispose` 后连接被拒、端口释放、旧 token 失效；并发启动只 bind 一次。
- 扩展 `tests/routes.test.ts`：`GET /wallpapers/companion-origin` 返回 `{version:1, baseUrl}`；
  失败回 503 且不抛异常；`tests/route-contract.test.ts` 收录新 exact 路由。
- 扩展 `tests/background-layer.test.ts` 与 `tests/dom/background-layer.dom.test.ts`：
  - 桌面 transport context 下先请求控制路由，再生成绝对伴生源 URL；sandbox 仍为
    `allow-scripts allow-same-origin`；iframe 仍先挂载/布局后赋 src。
  - 等待期间切换/取消会作废旧结果（`frameToken`）；控制路由失败回退旧 spec；非桌面分支断言不变。
  - resize 重建的 URL 与首次使用同一绝对地址、同一 sandbox；不错误拼上 `streamBaseUrl` 或
    `localhost` 探测源。现有指针/声音 shim 断言继续通过。
- 现有测试全部保留；至少运行 `npm test`、`npm run typecheck:tests`、`npm run verify:arch`，并按仓库
  要求重建 `lib/`、`dist/` 后再跑产物新鲜度检查（进入实施计划时按当前脚本执行）。

### 8.2 必须做的真实桌面验收

自动化 `e2e/` 自起 HTTP 服务的 harness 不能证明 DSH 鉴权下可加载；本次必须真机验：

1. DSH Desktop `0.3.0-rc.4` 选 `3857278001`：iframe 的 `src` 为伴生源地址，HTML/CSS/JS/PNG/JPG/
   WebM 均非 401/403；`film.readyState === 4`、`currentTime` 前进、`paused === false`、画面和时钟可见。
2. 至少一张依赖 WebGL 贴图的 web 壁纸（老 origin 规则的核心样本）与一张普通 DOM web 壁纸正常。
3. 窗口 resize 后重建帧仍来自伴生源并正常显示；声音/指针行为与旧版相同；取消或切到 scene/video
   不留连接/端口，插件重载后旧 URL 失效。
4. 从无 capability 的普通 HTTP 客户端访问伴生源 404；监听地址只有 `127.0.0.1:<port>`；
   从壁纸 iframe 访问 `parent.document` 仍被浏览器拒绝。
5. `dsh web` 的非桌面路径回归通过；控制路由未登录访问仍被 DSH 认证拦住（默认 `required` 未放宽）。

## 9. 被否决的方向

- **只把 `/wallpapers/web` 标为 `anonymous`**：DSH 仍按 `Sec-Fetch-Site: cross-site` 先拒为 403；
  还等于把本地壁纸文件路由向局域网访问打开，收益为零、风险更大。
- **仍在 `dsh-app://app` 下加载墙纸并保留 `allow-same-origin`**：与宿主同源，破坏沙箱。
- **仍在 `dsh-app://app` 下加载但去掉 `allow-same-origin`（opaque origin）**：依赖同源贴图的
  WebGL 壁纸再次空白；只可能救纯 DOM 样本，不能作为通用修复。
- **推动 DSH 上游提供正式「插件受信隔离源」接口**：长期可行且更干净，但依赖 DSH 发版；
  本次先用插件自有回环源给现有安装解围，未来若有官方接缝再替换。
- **用 DNS 另一回环名/改 hosts/DOH 伪造跨站**：不可靠、不可移植，且 DSH 仍要求凭据，不采用。

## 10. 完成定义

- 第 8.2 节 1–5 全部有本机实测记录；第 8.1 节新增测试与完整测试门禁通过。
- 未改动 DSH 安装、用户 profile 配置或任何壁纸文件；除设计允许的循环本地端口外无新增网络面。
- `README.md` / `AGENT.md` / `docs/technical-notes.md` 与实现一致，必要时落一份决策笔记说明
  「为何桌面例外地另起回环端口、放弃了什么」。
