// 设置项的默认值与面板范围（唯一来源）。
// host schema 的 .default/.min/.max、client DEFAULTS、面板滑块与各处兜底都取自这里：
// 改默认值只改本文件，再重建 lib/dist。
export const SETTINGS_SPEC = {
  selectedWallpaperId: { default: '' },
  wallpaperDir: { default: '' },
  weAssetsDir: { default: '' },
  customMediaPath: { default: '' },
  overlayOpacity: { default: 0.35, min: 0, max: 1 },
  blurEnabled: { default: false },
  blurRadius: { default: 12, min: 0, max: 64 },
  // 内容区毛玻璃（2026-12-14 起默认开、强度 20）：20 档 = 32% 底 + 6px 模糊。
  chatGlassEnabled: { default: true },
  chatGlassStrength: { default: 20, min: 0, max: 100 },
  kenBurns: { default: true },
  // 光晕默认值 = 2026-09-21 用户真机定档（低阈值保留光晕、低强度压住过曝）。
  // 2026-11-17 起 bright-pass 按 WE 口径（saturate(max-t)）：同值比旧版淡约 2.9 倍，0.35 现在是「清淡档」。
  glowEnabled: { default: true },
  glowThreshold: { default: 0.65, min: 0, max: 0.99 },
  glowStrength: { default: 0.35, min: 0, max: 4 },
  paused: { default: false },
  pauseOnHidden: { default: true },
  qualityScale: { default: 1, min: 0.5, max: 1 },
  soundEnabled: { default: true },
  soundVolume: { default: 1, min: 0, max: 1 },
  mediaIntegrationEnabled: { default: true },
  textColorMode: { default: 'auto' },
  textColor: { default: '#ffffff' },
  textOutline: { default: 0, min: 0, max: 3 },
  fitMode: { default: 'cover' },
  rotationEnabled: { default: false },
  rotationIntervalMs: { default: 300000, min: 60000, max: 1800000 },
  rotationOrder: { default: 'sequential' },
  frameCacheEnabled: { default: true },
  bootAnimationEnabled: { default: false },
  bootAnimationSource: { default: 'we' },
  bootAnimationWallpaperId: { default: '' },
  bootAnimationWallpaperKind: { default: '' },
  bootAnimationLocalPath: { default: '' },
  bootAnimationFitMode: { default: 'cover' },
  bootAnimationMaxDurationMs: { default: 6000, min: 0, max: 30000 },
  bootAnimationSoundEnabled: { default: true },
  bootAnimationVolume: { default: 1, min: 0, max: 1 },
  // 纹理解压预算（1.0 S3）：正常素材用不到，供「合法纹理被预算误伤」时按需调大。
  texMaxMipBytes: { default: 512 * 1024 ** 2, min: 1, max: 8 * 1024 ** 3 },
  texMaxTextureBytes: { default: 1024 * 1024 ** 2, min: 1, max: 16 * 1024 ** 3 },
  texMaxMipCount: { default: 4096, min: 1, max: 1 << 20 },
  texMaxDimension: { default: 16384, min: 1, max: 1 << 20 },
} as const;

/** 各设置项默认值（派生自 SETTINGS_SPEC，保留字面量类型）。 */
export const SETTINGS_DEFAULTS = Object.fromEntries(
  Object.entries(SETTINGS_SPEC).map(([key, entry]) => [key, entry.default]),
) as { readonly [K in keyof typeof SETTINGS_SPEC]: (typeof SETTINGS_SPEC)[K]['default'] };
