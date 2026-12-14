# Agent Note: 设置默认值收敛到单一来源

Status: implemented

## Problem

同一个默认值散落 6 层：client `DEFAULTS` 与 host zod schema 各写一份（40 字段）；`tex-loader.DEFAULT_TEX_BUDGET`、`glow-stage.GLOW_DEFAULTS`、`rotation` 的兜底再各写一份；UI 与渲染层有 8 处 `?? 默认值`；面板 6 组 `min/max` 复制了 schema 的范围；测试里还有一份 40 字段的 `FULL_DEFAULTS` 手抄。注释层已经漂移——`types.ts` 写着「默认关」「45 = 默认」「缺省 0.75 / 0.4」，实际是 开 / 20 / 0.65 / 0.35。

只改一处默认值不会生效：host schema 的默认值参与 `describe()` 返回，会盖掉 client 侧的新值。改一次要人肉找齐 5 处。

## Decision

- **单一来源 = `src/shared/settings-spec.ts`**：`SETTINGS_SPEC` 每项写 `{ default, min?, max? }`，`SETTINGS_DEFAULTS` 从它派生（保留字面量类型）。
- **host schema 保持手写字段**，只把字面量换成 `D.x` / `S.x.min` / `S.x.max`——**不**用 `Object.fromEntries` 动态造 schema，否则 `z.infer` 退化成宽泛类型。
- **client `DEFAULTS = { ...SETTINGS_DEFAULTS }`**：这里只做类型收窄（`ClientSettings` 比 schema 更窄，见下），不重复值。
- **内部常量随源**：`DEFAULT_TEX_BUDGET`、`GLOW_DEFAULTS`、`TEXT_OUTLINE_MAX`、`rotation` 兜底、面板滑块范围、`?? 默认值` 全部改为引用 spec。
- **守卫**：`tests/settings.test.ts` 断言 `WallpaperSettingsSchema({})` 与 `DEFAULTS` 逐字段相等；`client-settings.test.ts` 断言两者字段集合一致。任何一边漏加/漏改直接红。
- **`types.ts` 不再写具体默认值**，避免注释第三次漂移。

## Alternatives considered

**只加一致性测试（不抽 shared）**：成本 20 分钟、零生产代码改动，但值仍双写，每次改默认还是改两处——否决，用户要的是根治。

**动态生成 schema（`z.object(Object.fromEntries(...))`）**：40 行变 5 行，但 `z.infer` 丢掉字段类型、IDE 补全与报错定位变差——否决。

**类型也统一**（`ClientSettings` 从 schema 推导）：schema 刻意用宽松 `string`（旧版面板写入的未知值不能被拒），而 client 需要 `'auto' | 'white' | 'black' | 'custom'` 这类窄联合做白名单归一，两者不能合并——保留两套类型，只统一值。

**让 README 表格也从 spec 生成**：需要额外脚本与模板，且 README 面向用户需要人话描述而非字段名——本轮不做。

## Consequences

**收益：** 改默认值 = 改 1 个文件 + 重建产物；host/client 不可能再漂移；注释不再复制数字。产物也收敛：`lib/client/settings.js` 与 `lib/host/settings.js` 变成薄引用，只有 `lib/shared/settings-spec.js` 随值变化。

**代价：** 默认值与「为什么是它」的注释搬到了 spec 文件，`settings.ts` 只剩一行 spread，读起来要跳一层；`lib/shared/settings-spec.js` 成为新的入库产物（首次提交 +2 文件）；README 的默认值表格仍是手写，第三处漂移源还在。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `9f9e846`
