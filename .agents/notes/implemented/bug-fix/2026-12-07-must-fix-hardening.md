# Agent Note: 2026-12-07 必须修加固的边界与取舍

Status: implemented

## Problem

2026-12-07 整仓审查列出 12 条必须修问题，集中在本地 HTTP 边界（未配置目录时 fail-open、GUI host 可被挤掉、整读无上限、pkg 缓存无字节预算）、不可信素材边界（`.tex`/shader/`.mdl`/具名 RT/粒子无上限）与运行时生命周期（取消后在途装配、resize 清纹理、dispose 后在途 update）。不修则畸形素材或并发操作可让宿主 OOM、页面卡死或持续后台渲染。

## Decision

- **读文件用大小上限，不做流式改造**：磁盘元数据 1 MiB、web/preview 128 MiB（超限 413），磁盘元数据读取统一 `readFileLimited`，scanner 跳过超限 `project.json`；pkg 内 `scene.json` 只在 `/properties` 聚合时于取出后判 1 MiB（渲染路径不判，只受单包上限）。理由是本机最大 web 资产 63.7 MB，128 MiB 不误伤；流式要改 host 路由、client 取用与缓存契约，超出本轮「只修必须修」的范围。
- **GUI host 集合只增不淘汰，上限 64；空集合保留放行**：FIFO 淘汰会让伪造别名 Host 把真 GUI Host 挤出，重新打开 `/web` 403 绕过路径；空集合放行是桌面壳兼容（桌面代理请求无 `Sec-Fetch-Site`，承载 origin 就是宿主 HTTP origin）。残余（首次登记前被别名占满）记入 `SECURITY.md` §5.6。
- **PkgReader 单包 512 MiB、缓存 32 条/256 MiB；超过缓存预算的单包不入缓存**：避免一次 `readFileSync` 打崩宿主，也避免超大包冲掉所有正常条目。代价是 256–512 MiB 的包每次重读、并发请求可能各持一份。
- **非 LZ4 `.tex` 也按 `format + 宽高` 推导 expected**：`bytesLen < expected` 拒绝、mip 宽高受 `maxDimension`、翻转前守卫短数据；编码图像/视频是压缩流，仍按预算计、不按 raw 校验（`flags` bit5 的畸形 raw 可绕过，但受预算约束且下游解码失败即降级）。
- **override alpha 作为乘数保留到 16**：spec alpha 是透明度，钳 `[0,1]`；override alpha 是乘数（WE 用它做加色 overbright，真实素材到 2、样本 3660373677 alpha=2 / 2597392171 1.15），钳到 1 会把发光粒子压暗。16 只挡天文数字。
- **粒子场景预算 32768，按每层预算容量累计**：声明值 `min(maxcount,16384)`、未声明复刻 wasm 估算 `ceil(rate×平均寿命)`（1..16384，不按 0/1024 固定）；数字字符串按严格十进制解析（拒绝前缀/hex/下划线），非法即走估算；多粒子层叠加是主要放大器，超出预算跳过该层而不是把单层 `maxcount` 砍到很小。wasm 侧另有 rate ≤4096、lifetime ≤3600s、size ≤16384、speed ≤256、count ≤16384、dt >0.25s 丢弃、每帧 spawn ≤ maxcount。
- **`.mdl` 候选扫描上限 256 个 offset（9..264）**：`plausibleIndexBytes` 在分配前拒绝不可信索引；扫描要防 O(n²)，所以按 offset 封顶。代价是材质串异常长/网格靠后的真实模型可能被误拒，列入真实素材回归。
- **运行时只加最小守卫**：取消 generation 检查（不重试 fg2、stale 装配 dispose）、renderer `current===result` 时释放 player/sims；resize 的 `setPlan` 不清纹理槽、在途按 key 去重（换壁纸 `setChains` 仍清）；`EffectRunner` 置 `disposed`、await/pass 前检查、晚到纹理跳过 `__shared` 并释放、dispose 幂等。不动既有效果跑合逻辑。
- **不做 per-page token `/web` 鉴权，也不做流式**：前者要让 DSH 宿主签发/注入 token，属宿主契约变更；后者是后续优化。两者都记为已知残余，不是本轮遗漏。

## Alternatives considered

**只做流式、不设上限。** 能彻底解决大文件常驻，但要重写 web/preview/pkg 的读取与缓存路径，且 128 MiB 上限已覆盖本机最大素材；流式留下轮。

**GUI host 集合淘汰改成「只淘汰非当前 GUI」或 TTL。** 需要可靠识别「当前 GUI」，而代理请求与真实浏览器请求的区分只有 `Sec-Fetch-Site`；空集合/首次登记窗口仍存在，复杂度换不来确定性。

**PkgReader 缓存改成 LRU 或按请求释放。** LRU 不解决「单包 512 MiB 冲掉全部条目」，按请求释放会让连播场景反复读盘；「超大包不缓存」最小且行为可预测。

**override alpha 统一钳到 1。** 会压暗真实 overbright 粒子（本机已有 alpha=2 的素材），与 WE 观感不符。

**粒子把 `maxcount` 全局除以层数。** 会让单层重粒子壁纸明显变稀；按容量预算跳过超额层更接近「只放弃可疑的叠加」。

## Consequences

**收益：** 12 条问题都有自动化判据（host 路由/读取、tex/shader/mdl/RT/粒子、取消/resize/dispose），正常素材可见行为不变；上限与残余都落在 `SECURITY.md` §4/§5.6、`AGENT.md` §7.48、`docs/technical-notes.md` §7。

**代价 / 残余：** stat→read TOCTOU；`PkgReader` 超大包重读、pkg 内 `scene.json` 仅在 `/properties` 聚合时判 1 MiB（渲染路径不判）；GUI host 首次登记窗口；tex bit5 畸形 raw（有界）；mdl 扫描窗口误拒风险；粒子小 rate 的 `advance_initial` 步长被丢、`size_exponent`/velocity/color 乘数仍可能 inf；未做流式与 per-page token。逐条见 `SECURITY.md` §5.6。

## Affected repositories

- `dsh-use-wallpaper` 分支 `fix/must-fix-hardening` commits `f2bb965` `3e4d6ac` `0e7806f` `9639513` `9a538ae` `8dadd2c` `2ee24e7` `42d2dc3` `07b6f02` `fa8a696` `bf4102a` `eaff4ba` `838c564` `f8f2db1` `7ac6e6a`（f2bb965..7ac6e6a 区间的关键提交）
