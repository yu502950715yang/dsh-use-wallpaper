import z from '@deepseek-ai/schemastery';
import { SETTINGS_DEFAULTS as D, SETTINGS_SPEC as S } from '../shared/settings-spec.js';
// 1.0 起只支持 DSH ≥0.1.7 的设置路径：命名空间 = profile 条目 id `dsh-wallpaper-engine`
// （旧版短名 `wallpaper-engine` 与 settings.register 路径已随 1.0 移除，见 AGENT.md §7.34）。
// 默认值/范围只在 shared/settings-spec.ts 写一次：这里只保留类型与校验规则。
export const WallpaperSettingsSchema = z.object({
    selectedWallpaperId: z.string().default(D.selectedWallpaperId),
    // 壁纸目录（workshop/content/431960）与引擎目录（common/wallpaper_engine）。
    // 空字符串 = 未配置，回退 config（cordis.patch.yml）→ 缺省路径；可由设置面板
    // 自动探测候选后写入（不再依赖写死的 config）。
    wallpaperDir: z.string().default(D.wallpaperDir),
    weAssetsDir: z.string().default(D.weAssetsDir),
    // 自定义媒体路径（本地图片/视频，不复制文件）：文件或文件夹的绝对路径；'' = 未配置。
    customMediaPath: z.string().default(D.customMediaPath),
    overlayOpacity: z.number().min(S.overlayOpacity.min).max(S.overlayOpacity.max).default(D.overlayOpacity),
    blurEnabled: z.boolean().default(D.blurEnabled),
    blurRadius: z.number().min(S.blurRadius.min).max(S.blurRadius.max).default(D.blurRadius),
    // 对话区文字列毛玻璃：强度 0-100 同时映射不透明度与模糊半径（映射在 client）。
    chatGlassEnabled: z.boolean().default(D.chatGlassEnabled),
    chatGlassStrength: z.number().min(S.chatGlassStrength.min).max(S.chatGlassStrength.max).default(D.chatGlassStrength),
    kenBurns: z.boolean().default(D.kenBurns),
    // 应用级 Glow（整帧亮部发光）。
    glowEnabled: z.boolean().default(D.glowEnabled),
    glowThreshold: z.number().min(S.glowThreshold.min).max(S.glowThreshold.max).default(D.glowThreshold),
    glowStrength: z.number().min(S.glowStrength.min).max(S.glowStrength.max).default(D.glowStrength),
    // 省电与画质档位：paused 手动暂停；pauseOnHidden 切到后台自动暂停；
    // qualityScale 渲染像素比倍率（1 = 原生 dpr，下限 0.5 防糊到不可用）。
    paused: z.boolean().default(D.paused),
    pauseOnHidden: z.boolean().default(D.pauseOnHidden),
    qualityScale: z.number().min(S.qualityScale.min).max(S.qualityScale.max).default(D.qualityScale),
    // 壁纸音效（sound 对象播放 + 频谱驱动效果）：与桌面 WE 一致默认开启。
    soundEnabled: z.boolean().default(D.soundEnabled),
    soundVolume: z.number().min(S.soundVolume.min).max(S.soundVolume.max).default(D.soundVolume),
    // 媒体集成（Windows SMTC 只读；数据仅内存、不落盘、不记日志）。
    mediaIntegrationEnabled: z.boolean().default(D.mediaIntegrationEnabled),
    // 文字可读性：
    // · textColorMode 用宽松 string —— 模式白名单在 client（normalizeMode：未知值按 auto），
    //   避免旧版面板写入未知值即被 schema 拒绝；
    // · textColor 的 hex 白名单同样在 client（防任意串写进 CSS 变量）；
    // · textOutline 0-3（0 = 关，默认 = 既有观感）。
    textColorMode: z.string().default(D.textColorMode),
    textColor: z.string().default(D.textColor),
    textOutline: z.number().min(S.textOutline.min).max(S.textOutline.max).default(D.textOutline),
    // v0.8 显示/轮播：fitMode 与 rotationOrder 用宽松 string（白名单归一在 client，防旧值被拒）；
    // rotationIntervalMs 钳在 1-30 分钟。
    fitMode: z.string().default(D.fitMode),
    rotationEnabled: z.boolean().default(D.rotationEnabled),
    rotationIntervalMs: z.number().min(S.rotationIntervalMs.min).max(S.rotationIntervalMs.max).default(D.rotationIntervalMs),
    rotationOrder: z.string().default(D.rotationOrder),
    frameCacheEnabled: z.boolean().default(D.frameCacheEnabled),
    // 开机动画（v0.10）：与壁纸设置完全独立，默认关闭。source/fitMode 用宽松 string
    // （白名单归一在 client，防旧值被 schema 拒绝）。
    bootAnimationEnabled: z.boolean().default(D.bootAnimationEnabled),
    bootAnimationSource: z.string().default(D.bootAnimationSource),
    bootAnimationWallpaperId: z.string().default(D.bootAnimationWallpaperId),
    // 'video' | 'image'：面板选 WE 壁纸时与 id 一起写入，启动时免拉列表判断类型
    bootAnimationWallpaperKind: z.string().default(D.bootAnimationWallpaperKind),
    bootAnimationLocalPath: z.string().default(D.bootAnimationLocalPath),
    bootAnimationFitMode: z.string().default(D.bootAnimationFitMode),
    bootAnimationMaxDurationMs: z.number().min(S.bootAnimationMaxDurationMs.min).max(S.bootAnimationMaxDurationMs.max).default(D.bootAnimationMaxDurationMs),
    // 开机动画声音：默认开；桌面壳直接出声，浏览器无手势时只能静音起播。
    bootAnimationSoundEnabled: z.boolean().default(D.bootAnimationSoundEnabled),
    bootAnimationVolume: z.number().min(S.bootAnimationVolume.min).max(S.bootAnimationVolume.max).default(D.bootAnimationVolume),
    // 纹理解压预算（1.0 S3 加固，见 AGENT.md §5.61）。正常素材用不到这些上限，
    // 供「合法纹理被预算误伤」时按需调大；client 启动时读回，改完刷新页面生效。
    texMaxMipBytes: z.number().min(S.texMaxMipBytes.min).max(S.texMaxMipBytes.max).default(D.texMaxMipBytes),
    texMaxTextureBytes: z.number().min(S.texMaxTextureBytes.min).max(S.texMaxTextureBytes.max).default(D.texMaxTextureBytes),
    texMaxMipCount: z.number().min(S.texMaxMipCount.min).max(S.texMaxMipCount.max).default(D.texMaxMipCount),
    texMaxDimension: z.number().min(S.texMaxDimension.min).max(S.texMaxDimension.max).default(D.texMaxDimension),
});
// 0.1.7 表单只投影 volatile 字段；volatile 标在 Config 上（schema 本体保持纯定义，供单测校验）。
export const Config = WallpaperSettingsSchema.volatile();
