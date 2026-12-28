# 安装、升级与卸载

> 面向使用者：把插件装进 DSH，完成首次选择，并说明升级、卸载和清理方式。
> 功能与已知边界见[使用手册](user-guide.md)，字段说明见[配置参考](configuration.md)，完整导航见[文档中心](README.md)。

## 1. 安装前确认

- **平台**：Windows 10/11，当前唯一完整支持并实测的平台；macOS / Linux 未验证。
- **宿主**：`dsh web`（npm CLI）或 DSH 桌面 App。桌面版 profile 由 App 独占管理，**不能用 `dsh plugin` 命令安装**。
- **DSH 版本**：支持 `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`，完整验证记录见[使用手册的「支持矩阵」](user-guide.md#支持矩阵)。
- **浏览器**：支持 WebGL2 的 Chrome / Edge 即可，**不需要 WebGPU**。
- **Wallpaper Engine**：建议本机已安装，插件从中读取粒子与特效素材；不需要 Wallpaper Engine 在后台运行。

## 2. 桌面版 App

1. 打开桌面版，点左侧栏的 **插件** 页。「设置 → 内置插件」是只读清单，装不了东西。
2. 点 **添加插件**，在包名框里填下面任一种 —— 写法就是 `dsh plugin add` 后面那一段：

   | 装法 | 填什么 |
   |---|---|
   | npm（稳定版） | `@dsh-use/wallpaper-engine` |
   | GitHub（最新） | `github:yu502950715yang/dsh-use-wallpaper` |
   | 本地仓库（改码即时生效） | 仓库的绝对路径（例如 `E:\code\dsh-use-wallpaper`），不必写 `link:`；装好后记为 `link:` |

   输入框下方的 **插件安装引导和示例** 给出这三种形式的示例；**填入示例** 可一键填入，GitHub 与本地路径记得替换成实际值。
3. 点 **安装**。首次使用会先探测 npm 官方源与国内镜像、选最先响应者；GitHub 连不上时会提示 **无法访问 GitHub**，可点 **改用国内镜像**。
4. 装完**刷新页面**即可生效（新装插件会即时挂载，不必重启 App）。

   例外：装的是**本地仓库**、且随后改了它的 `dist/client.js` 时，**必须整个 App 重启**（托盘退出再启动）—— 桌面版 host 在启动时就把客户端 bundle 拍成内存快照，刷新页面拿不到新代码。

5. 接着做下面的「启用并选择壁纸」。

> 可能挡住你的两个环节：① 插件声明的 DSH 版本不兼容时会被拦下，放行等于接受「可能崩溃或损坏数据」的风险，需要你明确确认；② 插件带 `prepare` / `postinstall` 安装脚本时 pnpm 会拦下，插件页会问你是否允许执行这些脚本。
> 卸载也在这一页（会二次确认）；「官方」分组里随安装提供的组合包是锁定的，不可卸载。

## 3. `dsh web`

以下命令适用于 `dsh web`（npm 版 CLI，profile 名 `web`）。

### 从 GitHub 安装（推荐，最新）

```bash
dsh plugin --profile web add github:yu502950715yang/dsh-use-wallpaper
dsh plugin --profile web install
```

### 从 npm 安装

```bash
dsh plugin --profile web add "@dsh-use/wallpaper-engine"
dsh plugin --profile web install
```

npm 版按版本发布，**更新节奏慢于仓库 `master`**；想第一时间拿到修复请用上面的 GitHub 方式。npm 包已包含 `lib/`、`dist/` 构建产物，装完无需本地构建。最新版本以 [npm 页面](https://www.npmjs.com/package/@dsh-use/wallpaper-engine) 为准。

### 本地开发（`link:` 符号链接，改码即时生效）

```bash
# 路径换成本机仓库位置
dsh plugin --profile web add link:E:/code/dsh-use-wallpaper
```

> 仓库根 `package.json` 已声明 `dsh.bundle`，bundle 由 `cordis.patch.yml` 自动注册 —— **不要**手动改 profile 的 `package.json`，也**不要**往 profile 的 `cordis.patch.yml` 插条目（重复 insert 会报 `duplicate loader entry id`）。
> 本地开发的依赖、构建与热重载细节见[开发环境配置](dev-setup.md)。

## 4. 启用并选择壁纸

1. 重启 `dsh web`，打开 GUI。
2. 进入 **设置 → 侧边栏「Wallpaper 壁纸」**。
3. 填写**壁纸目录（workshop）**与**引擎目录（particle 纹理）**，或点 **自动探测** 采用探测结果。典型路径：
   - 壁纸目录：`D:/Steam/steamapps/workshop/content/431960`
   - 引擎目录：`D:/Steam/steamapps/common/wallpaper_engine`
4. 在缩略图网格中点选壁纸即可生效。

## 5. 验证

- `GET /wallpapers/list` 返回 JSON 壁纸数组。
- 浏览器 Console 出现 `[three] scene loaded id=… background=N particleLayers=M`（`M ≥ 1` 表示粒子层已建）。

## 6. 用插件市场索引源订阅（可选）

本仓库根目录提供一份 **format-1 插件市场索引**（[`index.json`](../index.json)，已用官方 `@deepseek-ai/dsh-plugin-market-index` 校验）。DSH 0.2.1 起可以把它加成一个索引源，之后在「插件 → 发现」里浏览与安装：

1. **插件 → 发现 → 索引源 → 添加**
2. 粘贴：`https://cdn.jsdelivr.net/gh/yu502950715yang/dsh-use-wallpaper@master/index.json`
3. 回到「发现」，搜索 **Wallpaper Engine**

> 也可以直接用上面的 `dsh plugin add` 命令安装，两条路径等价；索引源只是让插件在客户端里「可被逛到」。

## 7. 升级

升级方式与安装方式一一对应：

| 安装方式 | 升级方式 |
|---|---|
| npm（稳定版） | `dsh plugin --profile web add "@dsh-use/wallpaper-engine@latest"` → `dsh plugin --profile web install` → 重启 `dsh web` |
| GitHub（最新） | `dsh plugin --profile web add github:yu502950715yang/dsh-use-wallpaper` → `dsh plugin --profile web install` |
| 桌面版 App | 侧边栏 **插件** 页 → 该插件 → 更新（npm 版）/ 重新添加本地路径 |
| 插件市场索引源 | 「插件 → 发现」里更新 |

**重启语义（重要）**：

- `dsh web`：host 侧改动**必须重启命令**；client 侧改动刷新页面即可（`dsh-client-hmr` 自动重载）。
- **桌面版 App**：host 启动时把客户端 bundle 拍成内存快照 ⇒ 升级后必须**完全退出 App 再启动**（托盘退出），只刷新页面拿不到新客户端代码。

**跨版本兼容承诺（1.x）**：设置字段、localStorage 键、数据目录**只增不改**；重命名/删除走 major 版本并在[更新日志](../CHANGELOG.md)给出迁移步骤。升级不需要手工迁移配置。

**从 0.x 升级到 1.0**：见[更新日志](../CHANGELOG.md)的「破坏性变更」段——1.0 要求 DSH ≥ 0.2.0-rc.1、移除了 ≤0.1.6 的旧设置路径、新增 `engines.dsh` / 平台声明；设置字段无重命名或删除。

## 8. 卸载

```bash
dsh plugin --profile web remove "@dsh-use/wallpaper-engine"
dsh plugin --profile web install
# 重启 dsh web
```

> 桌面版在侧边栏 **插件** 页卸载（会二次确认）；`dsh plugin` 同样不适用于桌面版 profile（见「安装前确认」）。

卸载后如需**彻底清理残留**（不清理也不影响使用，残留只有抓帧缓存与几个 localStorage 键）：

```powershell
# 1) 抓帧缓存与插件数据目录（Windows）
Remove-Item -Recurse -Force "$env:USERPROFILE\.dsh-use-wallpaper"
# 2) 浏览器 localStorage 键：在 GUI 开发者工具 Console 里执行
#    Object.keys(localStorage).filter(k => k.startsWith('we:'))
#    .forEach(k => localStorage.removeItem(k))
# 3) profile 配置残留：从 cordis.patch.yml 删掉 dsh-wallpaper-engine 条目
```

## 相关文档

- [使用手册](user-guide.md)：功能、支持矩阵、已知边界、降级链、隐私与问题反馈。
- [配置参考](configuration.md)：全部设置字段、默认值和 DSH 版本兼容说明。
- [更新日志](../CHANGELOG.md)：版本变更与破坏性变更。
