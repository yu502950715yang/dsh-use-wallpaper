# Agent Note: 挂载期 RT 断言从等式改为不变量（hidpi e2e）

Status: implemented

## Problem

`e2e/verify/verify-hidpi-object-rt.mjs` 的「挂载期 RT 断言」是专门抓 `3fd6b00` 那类缺陷的：`three-renderer` 在挂载期用错基准算对象 RT，随后 `onViewportResize` 又把它覆盖成正确值，于是 e2e 全绿、真机（从不 resize）一直糊。断言要求挂载期 `rtWidth/rtHeight` **等于**独立 oracle 的 `|world| × 屏占位密度`，这个口径在 2026-09-14 换口径时是对的。

2026-10-12 的 A′（`isolatedRtSize`：隔离 RT 可以升到**源纹理分辨率**，预算只压缩升级幅度）改变了设计承诺：RT 允许**大于**屏占位。等式 oracle 没跟着改，于是断言从那天起一直红，被文档记成「v0.8.0 已知基线」并长期忽略——门禁红了几个月，等于没有门禁。

## Decision

把判据从「等于屏占位」改为**不变量**：

- 非 puppet：`RT ≥ 屏占位下限`、`RT 比例 == world 比例`（交叉相乘容差 ≈1px）、`RT ≤ 4096`；`RT > 屏占位` 合法，标记为 `UPGRADED`（A′ 源分辨率升级）。
- puppet：RT 按源纹理（可能小于屏占位），只查尺寸合法与 4096 上限。
- `expect*` 系列字段保留为诊断列，不再参与判定；`matchOldFormula` 的「回归」红字删掉（A′ 下 RT 等于旧公式不构成回归）。
- 变异验证：把 `lib/client/three-renderer.js` 的 `isolatedRtSize(world, source)` 临时改成 `isolatedRtSize(world * 0.5, null)` ⇒ `RT < 屏占位`，断言按预期 exit 1；恢复后 `2911105183` 15/15 PASS、exit 0。

## Evidence

`2911105183`（3840×2160，15 个隔离对象，1280×720 视口）单次采样：

| 对象 | world | 挂载期 RT | 屏占位 oracle | 结论 |
|---|---|---|---|---|
| 182 | 571×502 | 571×502 | 238×209 | 源分辨率升级（合法） |
| 130 | 3840×2160 | 3840×2160 | 1600×900 | 源分辨率升级 |
| 300 | 256×360 | 910×1280 | 107×150 | 源分辨率升级 |
| 242 | 400×850 | 167×354 | 167×354 | 无升级，精确相等 |
| 58（util） | 3840×2160 | 1600×900 | 1600×900 | util 恒屏占位 |

所有 15 个对象在旧等式下都 MISMATCH，但按不变量全部合法；旧口径值恰好等于 RT 的对象（如 182）是源纹理恰好等于 world 尺寸。这说明问题在 oracle，不在实现。

## Alternatives considered

**标 SKIP。** 理由：让门禁立刻变绿最省事。不用它是因为 `3fd6b00` 的缺陷类正好靠这条断言守着，SKIP 等于把唯一观测点关掉；而且这不是「测不了」，是「判据过时」。

**让 harness 拿到 source 像素与 budgetScale，继续做等式。** 理由：可以保留「RT == 目标尺寸」的强断言。不用它是因为 source 目前没有进 `isolate` 的公开条目（要穿 `three-renderer` → 装配 → `player.attachIsolated` 三层），预算比例还是全局量；为一条测试把内部尺寸输入暴露成生产 API，耦合成本高于收益，且断言会变成「用实现自己的输入算实现自己的输出」。

**只对未升级对象做等式、升级对象只查下限。** 部分采纳了：不变量在未升级时仍等价于等式（`isolatedRtSize` 无升级时精确返回屏占位），无需额外分支。

## Consequences

**收益：** 门禁从长期红变成真的绿；`3fd6b00` 那类「挂载期 RT 小于屏占位 / 比例失真 / 超上限」仍会判红（有变异证据）；`--perf` 模式顺带把帧间隔 / 提交耗时 / RT 显存估算变成可复现输出。

**代价：** 不再校验「RT 精确等于源分辨率目标」与「RT ≤ 源纹理」——超出源纹理的过度分配只能靠预算与 4096 上限兜住；puppet 只查上限，不查源分辨率是否用对。这两条目前由 `verify-isolated-rt-sharpness.mjs` 的锐度判据与 §7.36 的预算逻辑间接覆盖。

改动：`e2e/verify/verify-hidpi-object-rt.mjs`、`e2e/harness/harness-object-effects-entry.mjs`、`TESTING.md` §2.9/§2.14/§2.15、`AGENT.md` §7.12。
