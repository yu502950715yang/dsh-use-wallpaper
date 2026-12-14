// 设置项的默认值与面板范围（唯一来源）。
// host schema 的 .default/.min/.max、client DEFAULTS、面板滑块与各处兜底都取自这里：
// 改默认值只改本文件，再重建 lib/dist。
export const SETTINGS_SPEC = {
    // 当前壁纸 id；'' = 未选择（回退 preview/空态）。
    selectedWallpaperId: { default: '' },
    // Steam 创意工坊壁纸目录（workshop/content/431960）；'' = 未配置，回退自动探测与缺省路径。
    wallpaperDir: { default: '' },
    // Wallpaper Engine 安装目录（读内置纹理/材质/粒子）；'' = 未配置。
    weAssetsDir: { default: '' },
    // 「我的媒体」路径：图片/视频文件或文件夹的绝对路径，只引用不复制；'' = 未配置。
    customMediaPath: { default: '' },
    // 壁纸上方遮罩的不透明度：压暗壁纸提可读性，0 = 壁纸原亮度。
    overlayOpacity: { default: 0.35, min: 0, max: 1 },
    // 背景模糊开关（糊整张壁纸，不是毛玻璃）。
    blurEnabled: { default: false },
    // 背景模糊半径（px）；拖到 0 视为关闭。
    blurRadius: { default: 12, min: 0, max: 64 },
    // 内容区毛玻璃：给消息列、面板页内容列、会话面板加玻璃；开启时文字回主题色。
    chatGlassEnabled: { default: true },
    // 毛玻璃强度 0-100：映射不透明度 20%→82%、模糊 0→32px（20 档 = 32% 底 + 6px）。
    // 面板页内容列另有 45% / 8px 下限（小字多）。
    chatGlassStrength: { default: 20, min: 0, max: 100 },
    // 图片壁纸的缓慢缩放动效（Ken Burns）；自定义原图不套。
    kenBurns: { default: true },
    // 应用级光晕（全屏后处理，仅 scene 壁纸）。
    // 默认值 = 2026-09-21 用户真机定档；2026-11-17 起 bright-pass 按 WE 口径，0.35 属「清淡档」。
    glowEnabled: { default: true },
    // 光晕 bright-pass 阈值（sRGB 域）：越高越少亮部参与发光。
    glowThreshold: { default: 0.65, min: 0, max: 0.99 },
    // 光晕回叠强度（倍率）。
    glowStrength: { default: 0.35, min: 0, max: 4 },
    // 手动暂停壁纸渲染（省电；scene 与视频壁纸生效）。
    paused: { default: false },
    // 页面切到后台时自动暂停，回来恢复。
    pauseOnHidden: { default: true },
    // 渲染像素比倍率：1 = 原生 dpr，0.5 = 半分辨率（省显存/提帧率）。
    qualityScale: { default: 1, min: 0.5, max: 1 },
    // 壁纸音效（scene 的 sound 对象 + 视频音轨）并驱动音频频谱效果。
    soundEnabled: { default: true },
    // 壁纸音量 0-1（scene sound 与视频壁纸共用）。
    soundVolume: { default: 1, min: 0, max: 1 },
    // 媒体集成（Windows SMTC 只读）：歌名/歌手/封面文本层与播放状态，关闭后停轮询。
    mediaIntegrationEnabled: { default: true },
    // 贴壁纸文字颜色模式：auto（跟随壁纸亮度）/ white / black / custom。
    // 用宽松 string —— 未知值由 client 归一为 auto，避免旧版面板写入的旧值被拒。
    textColorMode: { default: 'auto' },
    // 自定义文字颜色（#rgb / #rrggbb），仅 custom 档使用；非法值由 client 回退白色。
    textColor: { default: '#ffffff' },
    // 文字描边档位：0 = 关，1-3 递增（对立色阴影，花哨壁纸上的兜底）。
    textOutline: { default: 0, min: 0, max: 3 },
    // 画面适配：cover（裁剪铺满）/ contain（完整显示，可能留边）/ stretch（拉伸铺满）。
    fitMode: { default: 'cover' },
    // 自动轮播开关。
    rotationEnabled: { default: false },
    // 轮播间隔（毫秒），钳在 1-30 分钟。
    rotationIntervalMs: { default: 300000, min: 60000, max: 1800000 },
    // 轮播顺序：sequential（顺序）/ random（随机）。
    rotationOrder: { default: 'sequential' },
    // scene 首帧抓帧缓存（PNG 存本机数据目录，加速下次渲染）。
    frameCacheEnabled: { default: true },
    // 开机动画开关（与壁纸设置完全独立）。
    bootAnimationEnabled: { default: false },
    // 开机动画来源：we（用某张 WE 壁纸）/ local（本地视频或图片）。
    bootAnimationSource: { default: 'we' },
    // 开机动画引用的 WE 壁纸 id。
    bootAnimationWallpaperId: { default: '' },
    // 该壁纸的类型（video / image）：选壁纸时与 id 一并写入，启动时免拉列表判断。
    bootAnimationWallpaperKind: { default: '' },
    // 本地开机动画的绝对路径（source = local 时使用）。
    bootAnimationLocalPath: { default: '' },
    // 开机动画适配：tile / contain / stretch / cover。
    bootAnimationFitMode: { default: 'cover' },
    // 开机动画最长播放时长（毫秒）：超时直接跳过，不阻塞主界面。
    bootAnimationMaxDurationMs: { default: 6000, min: 0, max: 30000 },
    // 开机动画声音开关；浏览器里无用户手势时只能静音起播。
    bootAnimationSoundEnabled: { default: true },
    // 开机动画音量 0-1。
    bootAnimationVolume: { default: 1, min: 0, max: 1 },
    // 纹理解压预算（1.0 S3）：正常素材用不到，供「合法纹理被预算误伤」时按需调大。
    // 单条 mip 解压上限（字节）。
    texMaxMipBytes: { default: 512 * 1024 ** 2, min: 1, max: 8 * 1024 ** 3 },
    // 单纹理全部 mip 解压总量上限（字节）。
    texMaxTextureBytes: { default: 1024 * 1024 ** 2, min: 1, max: 16 * 1024 ** 3 },
    // 单文件 mip 总数上限。
    texMaxMipCount: { default: 4096, min: 1, max: 1 << 20 },
    // 单 mip 宽/高上限（WebGL2 最大纹理尺寸，超过无法渲染）。
    texMaxDimension: { default: 16384, min: 1, max: 1 << 20 },
};
/** 各设置项默认值（派生自 SETTINGS_SPEC，保留字面量类型）。 */
export const SETTINGS_DEFAULTS = Object.fromEntries(Object.entries(SETTINGS_SPEC).map(([key, entry]) => [key, entry.default]));
