# Agent Note: 文档中心与档案状态约定

Status: implemented

## Problem

根 README 长到 534 行：安装、配置、功能、已知边界、数据隐私、开发构建和历史动机全挤在一处。用户找不到最短安装路径；改代码的人分不清哪些是现行契约、哪些只是当时的记录；旧 README 里还留有过期口径（Node ≥18、需要 WebGPU、旧引导文案），继续往单一文件堆只会更难维护。仓库不希望为文档单独维护一套 CI 校验。

## Decision

- 根 `README.md` 只保留产品门面（效果展示、能力概览、最短上手、兼容性摘要、文档入口），完整手册拆到 `docs/install.md`、`docs/user-guide.md`、`docs/configuration.md`；`docs/README.md` 是统一导航和状态约定入口。
- 文档分三态：现行（指导使用/维护）、参考与契约（格式、安全边界、带日期实测）、历史（设计/计划/修复归档/决策笔记）。口径冲突时按 `src/shared/settings-spec.ts` 与实际面板 → `AGENT.md` → `TESTING.md`/CI → `CHANGELOG.md` 与贡献指南的版本策略 → 历史归档的顺序核对。
- `docs/superpowers/` 归为历史档案：正文与文件名不改，只补状态说明；`docs/fixes/` 只读不追加；设计/计划/归档的现行结论仍以 `AGENT.md` 与源码/测试为准。本次给三份已落地计划与 1.0 发布快照补了状态头。
- 不新增文档 CI；本地做链接/锚点/表格检查。`CHANGELOG.md`、`CONTRIBUTING.md`、`SECURITY.md` 等随 npm 发布的文档使用 GitHub 绝对链接，因为 npm 包不包含 `docs/`（`scripts/check-release.mjs` 明确禁止），README 的演示图/视频也走 raw/blob 绝对地址。
- 用户可见内容以实际实现校正：自定义媒体改为「我的媒体」条的当前操作，`auto` 文字色等边界按现有代码核对；历史快照正文不改写。

## Affected repositories

- `dsh-use-wallpaper` 分支 `master` commits `5e9e03e`

## Alternatives considered

**保留单份长 README，只做目录。** 改动最小，所有内容对 npm 页面也自包含；但 500+ 行的门面会继续把边界、配置和开发说明混在一起，新用户第一眼找不到安装路径，过时内容也更难定位。否决。

**把 docs/ 一起发进 npm 包。** 这样相对链接在安装包内可用；但仓库的发布检查明确禁止 tarball 带 `docs/`，且会增大包体、让两份入口各自腐化。选择只把随包文档的链接改成绝对 GitHub 地址，包策略不变。

**给文档加一套 CI（断链/锚点/表格）。** 能自动拦回归；但当前文档规模小、维护者少，新增 workflow 的维护成本更高，且 PR 只改 Markdown。先用本地检查与人工复核；若后续文档量或贡献者明显增加再考虑。

**重写历史设计/计划，只保留最新版。** 能把档案变成“干净”的现行资料；但会丢掉当时的取舍、数字与失败路径，也会破坏代码注释/决策笔记对文件名与章节编号的引用。选择保留原貌 + 状态说明。

## Consequences

**收益：** 新用户有短安装路径，开发者有按任务组织的入口；现行与历史有明确边界，过时口径不再被当成现状；npm 页面的文档入口和图片/视频链接可用。

**代价：** 维护者需要同步多处文档（README 只放摘要，详情进 `docs/`）；`docs/superpowers/` 仍保留许多被取代的设计，需要读者看日期与状态说明；没有文档 CI，断链靠评审与本地检查发现。文档状态约定的入口在 [docs/README.md](../../../../docs/README.md)，设计与计划档案说明在 [docs/superpowers/README.md](../../../../docs/superpowers/README.md)。
