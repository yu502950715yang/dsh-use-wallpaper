# 2026-12-07 必须修问题加固设计（must-fix hardening）

## 背景

2026-12-07 的整仓审查列出 12 条必须修问题，集中在三条边界：

1. **本地 HTTP 边界**：`wallpaperDir` 未配置时的相对路径读、S2 GUI-host 集合可被挤掉、不可信文件整读无上限、`PkgReader` 整包缓存无字节预算。
2. **不可信素材边界**：非 LZ4 `.tex` 信任头部尺寸、shader 预处理二次方还原、`.mdl` 扫描 O(n²)、`fbos.scale` 无上限、粒子总量/数值无上限。
3. **运行时生命周期**：取消壁纸时在途装配留下不可见 player、resize 重挂清空纹理缓存且无在途去重、`EffectRunner` 释放后仍在途 update。

本设计只覆盖这 12 条；审查里的 should-fix（连点合并、时间线分配、释放门禁、wasm 溯源等）不在本计划范围。

## 目标

- 每条问题都有能复现原缺陷的自动化测试，修复后测试通过。
- 不改变正常壁纸的可见行为与既有 2308 项测试基线。
- 不在本计划引入新依赖、新框架或大规模重构。

## 非目标

- 不做 web 壁纸资产流式改造（本轮用大小上限；流式是后续优化）。
- 不做 per-page token 级别的 `/web` 鉴权（本轮修 S2 集合淘汰；空集合的桌面兼容保留，残余风险记录在案）。
- 不做发布门禁（wasm 溯源、npm pack、gate-baseline）修复；这些在审查报告第 17–19 条。
- 不做 `copybackground`、粒子子发射器、时间线扩展等能力项。

## 决策

| # | 问题 | 决策 | 理由 |
|---|---|---|---|
| 1 | `dir()` 为空时按 CWD 解析 | 所有依赖壁纸目录的路由在入口 `if (!dir()) 404`；`/list` 保持空列表 | 最小改动即可封死相对路径读；不依赖配置一定存在 |
| 2 | GUI host 集合 8 条 FIFO | 不淘汰已登记 host，上限 64，超出忽略；空集合行为保留（桌面壳无 `Sec-Fetch-Site`） | 去掉“挤掉 GUI host”的利用链；空集合是桌面兼容的已知残余，记录在 SECURITY/AGENT |
| 3 | 整读无上限 | 元数据 1 MiB、web/preview 128 MiB 上限；超限 413；扫描器跳过超限 `project.json` | 本地最大 web 资产 63.7 MB，128 MiB 不误伤；不引入流式改造 |
| 4 | `PkgReader` 整包 + 32 缓存 | 单包上限 512 MiB；缓存按 entries ≤32 且字节 ≤256 MiB 淘汰；新增可注入的 `createPkgReaderCache` 供测试 | 覆盖最坏常驻；单包超限直接拒绝，避免一次 readFileSync 打崩宿主 |
| 5 | 非 LZ4 `.tex` 信任头部 | 非 LZ4 也按 format+宽高推导 `expected`，要求 `bytesLen >= expected` 并计入预算；crop 前再校验；`flipRows`/`flipCompressedRows` 对短数据返回 null | 保持真实素材（bytesLen == expected）零误伤；损坏素材走降级链而不是 OOM/RangeError |
| 6 | shader 预处理二次方 | include 次数 ≤64、输出 ≤4 MiB；保护段还原改一次性正则函数替换 | 预算在展开前/展开中生效；函数替换同时修 `$&` 语义 |
| 7 | 粒子无总量/数值上限 | 场景级容量 32768（按 `specMaxcount` 累计）；wasm 侧 clamp rate≤4096、lifetime≤3600s、size≤16384、alpha∈[0,1]；`dt` 非有限或 >0.25s 直接返回 | 正常素材远低于阈值；阈值取本机最大素材之上 |
| 8 | 取消时在途装配 | controller 在 `fg2` 重试前与丢弃前检查 generation；renderer 在装配出口被取代时释放本次 player | 以最小改动切断“不可见但全速渲染”的状态 |
| 9 | `.mdl` O(n²) | 先校验 `indexBytes` 与 `vertexBytes` 的合理性再分配索引；候选扫描上限 256 | 保留真实模型解析路径；异常模型快速失败 |
| 10 | `fbos.scale` 无上限 | `namedRtScale` clamp 到 [1,16]；`namedRtSize` 再把宽高钳到 4096 | WE 的 fbo scale 就是 1/2/4/8/16；钳制不改变正常素材 |
| 11 | resize 重挂清纹理 | `setPlan` 不再清纹理槽；`EffectRunner` 增加 in-flight promise 去重 | 同壁纸同路径的纹理可复用；重复加载不再泄漏 |
| 12 | `EffectRunner` 释放后更新 | `dispose()` 置 `disposed`；`update()` 在每个 await 后与每 pass 前检查 | 防止在已释放的 renderer/RT 上建资源 |

## 验收

- `npm test` 全绿（新增用例覆盖上述 12 条）。
- `npx tsc -p tsconfig.json --noEmit`、`node scripts/verify-arch.mjs` 通过。
- `npm run build` 后 `lib/` 与 `src/` 同步；`npm run build:client` 后 `dist/client.js` 同步。
- `cargo test`（wasm 侧新增 clamp 用例）通过；不要求本轮重建 wasm 产物（无行为变更的解析 clamp 需要重建，执行时按 Task 9 步骤）。
- `SECURITY.md` / `AGENT.md` 记录新的边界与残余风险。

## Errata（实施后订正，2026-12-07）

- 决策 5：`flipRows` / `flipCompressedRows` 的**函数签名未改**（入参与返回仍是 `Uint8Array`，不返回 null）；
  短数据在解析/翻转前的校验处拒绝，由调用方走降级链。
- 决策 7：override `alpha` 是**乘数**，实际上限为 `[0,16]`（不是 `[0,1]`，保留 overbright）；spec 的
  `initializer.alpha_min/max` 仍夹 `[0,1]`。场景预算每层容量：声明值 `min(maxcount,16384)`，未声明复刻
  wasm 估算 `ceil(rate×平均寿命)`（1..16384）；数字字符串按严格十进制解析（拒绝前缀/hex/下划线），非法即走估算。
