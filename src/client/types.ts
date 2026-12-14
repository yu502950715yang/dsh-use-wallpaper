export type BackgroundPlan =
  | { kind: 'image'; url: string; kenBurns: boolean }
  | { kind: 'video'; url: string; hasAudio?: boolean }
  | { kind: 'scene'; wallpaperId: string; sceneEntry: string }
  | { kind: 'web'; url: string }
  | { kind: 'none' };

/** 壁纸画面适配模式（stretch 对应 CSS object-fit: fill）。 */
export type FitMode = 'cover' | 'contain' | 'stretch';

/** 自动轮播顺序：顺序或随机。 */
export type RotationOrder = 'sequential' | 'random';

/** 默认值与取值范围只在 shared/settings-spec.ts 写一次；本接口只描述形态，不再重复数字。 */
export interface ClientSettings {
  selectedWallpaperId: string;
  // 壁纸目录与引擎目录（空 = 未配置，回退 config/缺省）；设置面板可写
  wallpaperDir: string;
  weAssetsDir: string;
  /** 自定义媒体路径（文件或文件夹的绝对路径）；空串 = 未配置。 */
  customMediaPath: string;
  overlayOpacity: number;
  blurEnabled: boolean;
  blurRadius: number;
  /** 内容区毛玻璃：给 DSH 的 920px 消息列与面板页（自动化任务等）内容列加一层玻璃，壁纸其余区域不压暗。 */
  chatGlassEnabled: boolean;
  /** 毛玻璃强度 0-100：同时驱动底色不透明度（20%→82%）与模糊（0→32px）；面板页另有 45% / 8px 下限。 */
  chatGlassStrength: number;
  kenBurns: boolean;
  /** 应用级 Glow（对齐 WE 的 general.user.postprocessing）：整帧亮部发光。 */
  glowEnabled: boolean;
  /** bright-pass 阈值（sRGB 域）。 */
  glowThreshold: number;
  /** 发光强度。 */
  glowStrength: number;
  /** 手动暂停壁纸渲染（省电；scene 与视频壁纸生效）。 */
  paused: boolean;
  /** 页面切到后台（不可见）时自动暂停，回来恢复。 */
  pauseOnHidden: boolean;
  /** 画质档位：渲染像素比倍率（1 = 原生 dpr；0.5 = 半分辨率省显存/提流畅）。 */
  qualityScale: number;
  /** 壁纸音效（sound 对象播放 + 视频壁纸音轨）并驱动音频频谱效果；缺省 true（对齐桌面 WE）。 */
  soundEnabled: boolean;
  /** 壁纸声音音量 0-1（scene sound 对象与视频壁纸共用）；缺省 1。 */
  soundVolume: number;
  /** 媒体集成（Windows SMTC 只读）：歌名/歌手文本层与播放状态；关闭后停轮询并隐藏媒体层。 */
  mediaIntegrationEnabled: boolean;
  /** 贴壁纸文字颜色模式：auto（跟随壁纸亮度，默认）/ white / black / custom。
   *  宽松 string —— 远端值可能来自别的版本，由 text-color.normalizeMode 归一为 auto。 */
  textColorMode: string;
  /** 自定义文字颜色（#rgb / #rrggbb），仅 custom 档使用；非法值由 text-color 回退白色。 */
  textColor: string;
  /** 文字描边档位：0 = 关（默认）；1-3 递增（对立色阴影，背景花哨时的兜底层）。 */
  textOutline: number;
  // v0.8 显示/轮播：画面适配、自动轮播（间隔/顺序）、scene 首帧缓存。
  fitMode: FitMode;
  rotationEnabled: boolean;
  rotationIntervalMs: number;
  rotationOrder: RotationOrder;
  frameCacheEnabled: boolean;
  // 开机动画（独立于壁纸）：默认关闭；source: 'we'|'local'；fitMode: 'tile'|'contain'|'stretch'|'cover'
  bootAnimationEnabled: boolean;
  bootAnimationSource: string;
  bootAnimationWallpaperId: string;
  bootAnimationWallpaperKind: string;
  bootAnimationLocalPath: string;
  bootAnimationFitMode: string;
  bootAnimationMaxDurationMs: number;
  /** 开机动画声音（默认开）；桌面壳直接出声，浏览器无手势时保持静音。 */
  bootAnimationSoundEnabled: boolean;
  /** 开机动画音量 0-1；缺省 1。 */
  bootAnimationVolume: number;
  // 纹理解压预算（1.0 S3 加固）：profile config 可调，index.ts 启动时注入 tex-loader；
  // 语义与默认值见 tex-loader.DEFAULT_TEX_BUDGET。
  texMaxMipBytes: number;
  texMaxTextureBytes: number;
  texMaxMipCount: number;
  texMaxDimension: number;
}
