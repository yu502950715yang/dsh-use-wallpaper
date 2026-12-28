# @dsh-use/wallpaper-engine

[![dsh-plugin](https://img.shields.io/badge/GitHub%20topic-dsh--plugin-1f6feb)](https://github.com/topics/dsh-plugin)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-DeepSeek%20Harness-4b8bbe)](https://github.com/deepseek-ai/deepseek-harness)
[![npm version](https://img.shields.io/npm/v/@dsh-use/wallpaper-engine)](https://www.npmjs.com/package/@dsh-use/wallpaper-engine)
[![npm downloads](https://img.shields.io/npm/dt/@dsh-use/wallpaper-engine)](https://www.npmjs.com/package/@dsh-use/wallpaper-engine)
[![CI](https://github.com/yu502950715yang/dsh-use-wallpaper/actions/workflows/ci.yml/badge.svg)](https://github.com/yu502950715yang/dsh-use-wallpaper/actions/workflows/ci.yml)
[![stars](https://img.shields.io/github/stars/yu502950715yang/dsh-use-wallpaper)](https://github.com/yu502950715yang/dsh-use-wallpaper/stargazers)
![license](https://img.shields.io/badge/license-MIT-green)

**把 Wallpaper Engine 的 scene（场景）壁纸搬进 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Web GUI** —— 在浏览器里实时渲染粒子、水波、云卷、布料摆动，让动态壁纸成为你写代码时的背景。

不需要 Wallpaper Engine 在后台运行，不需要 WebGPU，不重新分发任何第三方素材。

> 想直接安装：[跳到快速开始](#快速开始) · 想先了解边界：[使用手册](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/user-guide.md) · 全部文档：[文档中心](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/README.md)

---

## 效果展示

下面两段动图都是**在 DSH Web GUI 的真实页面上**录的（不是离线贴图，也不是设计稿）：壁纸由插件在浏览器里实时渲染 / 播放，DSH 界面叠加在其上。

<table>
<tr>
<td width="50%" align="center">

**yuki恋冢爱**
<sub>Video · Girls</sub>

![yuki恋冢爱 在 DSH 中的效果](https://raw.githubusercontent.com/yu502950715yang/dsh-use-wallpaper/master/docs/videos/yuki-koizuka-dsh.gif)

<sub>[▶ 完整视频（9s / mp4）](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/videos/yuki-koizuka-dsh.mp4)</sub>

</td>
<td width="50%" align="center">

**Knight in a red cloak · 红披风骑士**
<sub>Anime</sub>

![Knight in a red cloak 在 DSH 中的效果](https://raw.githubusercontent.com/yu502950715yang/dsh-use-wallpaper/master/docs/videos/knight-red-cloak-dsh.gif)

<sub>[▶ 完整视频（9s / mp4）](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/videos/knight-red-cloak-dsh.mp4)</sub>

</td>
</tr>
</table>

> **录制方式（如实说明）**：两段动图与视频都是在**真实运行的 DSH 页面**上、由本插件的生产构建（`lib/`）实时渲染本机 workshop 壁纸后录制的浏览器画面，未做后期合成；壁纸通过插件自身的切换入口 `window.__wallpaperEngine.select(id)` 切换，因此画面里只有 DSH 界面与壁纸本身。画面已裁掉浏览器窗口边框（地址栏 / 标题栏）。**yuki恋冢爱 是 HEVC（H.265）视频壁纸，这段用 Chrome 录制** —— 浏览器能否**解码播放**视频壁纸取决于它自身的解码能力：同一系统上 Edge 缺少 HEVC 解码会回退到预览图并提示（v0.8 起），Chrome 正常播放。壁纸素材版权归原作者所有，此处仅作效果展示，不再分发。

---

## 能做什么

- **Scene 动态壁纸**：在浏览器里实时渲染背景与粒子，常见粒子、对象效果链、puppet 骨骼动画和文本动画按 Wallpaper Engine 的语义工作。
- **多种壁纸来源**：视频、网页、图片壁纸，以及本机图片 / 视频「自定义媒体」；不复制、不改动用户文件。
- **壁纸库与轮播**：搜索、类型筛选、收藏、隐藏、最近使用和自动轮播；壁纸自带的可调属性会显示在面板里。
- **画面与声音**：遮罩、背景模糊、Ken Burns、内容区玻璃、光晕、音效音量与系统媒体联动。
- **开机动画**：用 WE 库里的视频 / 图片或本地视频播一段片头，可调展示方式、时长和声音。
- **省电与兜底**：暂停、切后台自动暂停、0.5× 画质档位；scene 渲染失败按「内嵌 MP4 → 抓帧 → 预览图 → 空态」降级。
- **本地优先**：插件自身不联网、无遥测、不上传数据；素材与系统媒体信息只在本机读取，媒体集成可在面板关闭。

> 逐项能力、已知限制、支持矩阵和降级链见**[使用手册](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/user-guide.md)**。

---

## 快速开始

### 桌面版 App

在左侧栏打开 **插件** 页 → **添加插件** → 填 `@dsh-use/wallpaper-engine`（也可填 GitHub 地址或本地仓库绝对路径）→ **安装** → 刷新页面。

> 桌面版 profile 由 App 独占管理，**不能用 `dsh plugin` 命令**；CLI 会直接拒绝。完整的安装选项、版本兼容提示与本地仓库注意事项见[安装文档](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/install.md#2-桌面版-app)。

### `dsh web`

```bash
# 从 GitHub 安装（推荐，最新）
dsh plugin --profile web add github:yu502950715yang/dsh-use-wallpaper
dsh plugin --profile web install

# 或从 npm 安装
dsh plugin --profile web add "@dsh-use/wallpaper-engine"
dsh plugin --profile web install
```

重启 `dsh web` 后，进入 **设置 → 侧边栏「Wallpaper 壁纸」**，填写壁纸目录与引擎目录（或点自动探测），然后在缩略图网格里点选壁纸即可。

> 本地开发、从 npm 升级、卸载与残留清理见[安装、升级与卸载](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/install.md)。

---

## 兼容性

- **平台**：Windows 10/11 完整支持并已实测；macOS / Linux 尚未验证，插件当前声明为 `win32`。
- **宿主**：`dsh web` 或 DSH 桌面 App；DSH 版本范围为 `>=0.2.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.5.0-0`。
- **浏览器**：支持 WebGL2 的 Chrome / Edge，推荐 Chrome；**不需要 WebGPU**。
- **Wallpaper Engine**：建议本机安装以便读取内置粒子与特效素材；不要求它在后台运行。

各版本的真机验证范围、已知边界与环境要求见**[支持矩阵](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/user-guide.md#支持矩阵)**。

---

## 文档

完整文档从 **[文档中心](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/README.md)** 进入。常用入口：

| 想做什么 | 看这里 |
|---|---|
| 安装、升级、卸载 | [安装、升级与卸载](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/install.md) |
| 了解功能、边界与问题反馈 | [使用手册](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/user-guide.md) |
| 改配置或手写 profile | [配置参考](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/configuration.md) |
| 改代码、跑测试、提 PR | [贡献指南](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/CONTRIBUTING.md) · [开发环境配置](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/dev-setup.md) · [测试与验收](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/TESTING.md) |
| 理解架构、硬约束与当前遗留 | [AGENT.md](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/AGENT.md) · [技术说明](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/technical-notes.md) |
| 查版本变化与兼容承诺 | [更新日志](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/CHANGELOG.md) |
| 查历史设计、修复和发布快照 | [历史档案](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/README.md#历史档案)（只作记录，不代表当前状态） |

---

## 参与和反馈

发现某张壁纸渲染不正常，欢迎按[使用手册的反馈指引](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/docs/user-guide.md#反馈问题)提交 Issue，附上壁纸名称与 Workshop ID 最容易定位。壁纸写法千差万别，你的反馈是项目改进的主要来源。

- 参与开发：先读[贡献指南](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/CONTRIBUTING.md)；改代码前先读 [AGENT.md](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/AGENT.md) 和对应设计文档。
- 安全问题：**不要开公开 Issue**，按[安全策略](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/SECURITY.md)报告。
- 如果它让你的界面好看了，点个 [Star](https://github.com/yu502950715yang/dsh-use-wallpaper/stargazers) 就是最大的支持。

---

## 许可与致谢

- 代码：**MIT**（见 [LICENSE](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/LICENSE)）；第三方依赖清单与壁纸素材边界见 [THIRD-PARTY-NOTICES.md](https://github.com/yu502950715yang/dsh-use-wallpaper/blob/master/THIRD-PARTY-NOTICES.md)。
- 壁纸、纹理等素材版权归原作者 / Wallpaper Engine 所有；本插件只在其上渲染，**不重新分发第三方素材**（WE 内置纹理在运行时从你本机安装目录读取）。
- 格式与行为语义对齐自 [linux-wallpaperengine](https://github.com/Almamu/linux-wallpaperengine) 及开源 Wallpaper Engine 逆向实现。
- 感谢 [Linux.do](https://linux.do) 社区对本项目的推广。
- README 中的效果视频由本插件的生产渲染代码在本机实测录制，仅用于展示。

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=yu502950715yang/dsh-use-wallpaper&type=Date)](https://star-history.com/#yu502950715yang/dsh-use-wallpaper&Date)
