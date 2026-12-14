import z from '@deepseek-ai/schemastery';
// 1.0 起只支持 DSH ≥0.1.7 的设置路径：命名空间 = profile 条目 id `dsh-wallpaper-engine`
// （旧版短名 `wallpaper-engine` 与 settings.register 路径已随 1.0 移除，见 AGENT.md §7.34）。
export const WallpaperSettingsSchema = z.object({
    selectedWallpaperId: z.string().default(''),
    // 壁纸目录（workshop/content/431960）与引擎目录（common/wallpaper_engine）。
    // 空字符串 = 未配置，回退 config（cordis.patch.yml）→ 缺省路径；可由设置面板
    // 自动探测候选后写入（不再依赖写死的 config）。
    wallpaperDir: z.string().default(''),
    weAssetsDir: z.string().default(''),
    // 自定义媒体路径（本地图片/视频，不复制文件）：文件或文件夹的绝对路径；'' = 未配置。
    customMediaPath: z.string().default(''),
    overlayOpacity: z.number().min(0).max(1).default(0.35),
    blurEnabled: z.boolean().default(false),
    blurRadius: z.number().min(0).max(64).default(12),
    // 对话区文字列毛玻璃（2026-12-14 起默认开、强度 20）：强度 0-100 同时映射不透明度与模糊半径（映射在 client）。
    chatGlassEnabled: z.boolean().default(true),
    chatGlassStrength: z.number().min(0).max(100).default(20),
    kenBurns: z.boolean().default(true),
    // 应用级 Glow（整帧亮部发光）：阈值/强度默认值与 client 的 DEFAULTS 一致（2026-09-21 用户真机定档）。
    // 2026-11-17 起 bright-pass 按 WE 口径计算（saturate(max-t)）：同值比旧版淡约 2.9 倍，属有意行为变化。
    glowEnabled: z.boolean().default(true),
    glowThreshold: z.number().min(0).max(0.99).default(0.65),
    glowStrength: z.number().min(0).max(4).default(0.35),
    // 省电与画质档位（2026-09-21）：paused 手动暂停；pauseOnHidden 切到后台自动暂停；
    // qualityScale 渲染像素比倍率（1 = 原生 dpr，下限 0.5 防糊到不可用）。
    paused: z.boolean().default(false),
    pauseOnHidden: z.boolean().default(true),
    qualityScale: z.number().min(0.5).max(1).default(1),
    // 壁纸音效（sound 对象播放 + 频谱驱动效果）：默认开启，与桌面 WE 一致。
    soundEnabled: z.boolean().default(true),
    // 壁纸声音音量（scene sound 对象与视频壁纸共用）：默认 1。
    soundVolume: z.number().min(0).max(1).default(1),
    // 媒体集成（Windows SMTC 只读；数据仅内存、不落盘、不记日志）。
    mediaIntegrationEnabled: z.boolean().default(true),
    // 文字可读性（2026-10-01）：
    // · textColorMode 用宽松 string —— 模式白名单在 client（normalizeMode：未知值按 auto），
    //   避免旧版面板写入未知值即被 schema 拒绝；
    // · textColor 的 hex 白名单同样在 client（防任意串写进 CSS 变量）；
    // · textOutline 0-3（0 = 关，默认 = 既有观感）。
    textColorMode: z.string().default('auto'),
    textColor: z.string().default('#ffffff'),
    textOutline: z.number().min(0).max(3).default(0),
    // v0.8 显示/轮播：fitMode 与 rotationOrder 用宽松 string（白名单归一在 client，防旧值被拒）；
    // rotationIntervalMs 钳在 1-30 分钟。
    fitMode: z.string().default('cover'),
    rotationEnabled: z.boolean().default(false),
    rotationIntervalMs: z.number().min(60000).max(1800000).default(300000),
    rotationOrder: z.string().default('sequential'),
    frameCacheEnabled: z.boolean().default(true),
    // 开机动画（v0.10）：与壁纸设置完全独立，默认关闭。source/fitMode 用宽松 string
    // （白名单归一在 client，防旧值被 schema 拒绝）。
    bootAnimationEnabled: z.boolean().default(false),
    bootAnimationSource: z.string().default('we'),
    bootAnimationWallpaperId: z.string().default(''),
    // 'video' | 'image'：面板选 WE 壁纸时与 id 一起写入，启动时免拉列表判断类型
    bootAnimationWallpaperKind: z.string().default(''),
    bootAnimationLocalPath: z.string().default(''),
    bootAnimationFitMode: z.string().default('cover'),
    bootAnimationMaxDurationMs: z.number().min(0).max(30000).default(6000),
    // 开机动画声音（2026-11-04）：默认开；桌面壳直接出声，浏览器无手势时只能静音起播。
    bootAnimationSoundEnabled: z.boolean().default(true),
    // 开机动画音量：默认 1。
    bootAnimationVolume: z.number().min(0).max(1).default(1),
    // 纹理解压预算（1.0 S3 加固，2026-11-10；见 AGENT.md §5.61 与 tex-loader.DEFAULT_TEX_BUDGET）。
    // 正常素材用不到这些上限（本机实测：单纹理最大声明 42.7MB、单 mip 最大 256MB@8K RGBA），
    // 供「后期发现某张壁纸的合法纹理被预算误伤」时按需调大；client 启动时读回，改完刷新页面生效。
    texMaxMipBytes: z.number().min(1).max(8 * 1024 ** 3).default(512 * 1024 ** 2),
    texMaxTextureBytes: z.number().min(1).max(16 * 1024 ** 3).default(1024 * 1024 ** 2),
    texMaxMipCount: z.number().min(1).max(1 << 20).default(4096),
    texMaxDimension: z.number().min(1).max(1 << 20).default(16384),
});
// 0.1.7 表单只投影 volatile 字段；volatile 标在 Config 上（schema 本体保持纯定义，供单测校验）。
export const Config = WallpaperSettingsSchema.volatile();
