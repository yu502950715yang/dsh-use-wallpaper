import { fileURLToPath } from 'node:url';
import { Config } from './settings.js';
import { registerWallpaperRoutes } from './routes.js';
import { ensureDataDir, resolveDataDir } from './data-dir.js';

// 壁纸目录与引擎目录不再提供写死缺省（不默认 D:/Steam）：必须由设置面板
// （自动探测 / 手动填写）或 profile config 显式配置；两者都未配置即视为未配置，
// 相关路由返回空列表 / 提示配置。

// 缺省 wasm 静态资源目录：build:client 输出 dist/static/（wasm 引擎 glue + .wasm）。
// 用 import.meta.url 定位模块（源码 src/host/ 与编译后 lib/host/ 相对包根深度一致，
// ../../dist/static 均指向包内 dist/static，且 dist 在 package.json files 白名单内）。
export const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../dist/static/', import.meta.url));

// 插件名（官方文档要求插件模块导出 name + apply）
export const name = 'dsh-wallpaper-engine';

export interface WallpaperEngineConfig {
  wallpaperDir?: string;
  weAssetsDir?: string;
  /** 自定义媒体路径：本地图片/视频的文件或文件夹绝对路径；缺省 = 未配置。 */
  customMediaPath?: string;
  mediaIntegrationEnabled?: boolean;
  /** 开机动画本地视频路径（boot 两条路由的唯一允许读取路径，1.0 S1 加固）。 */
  bootAnimationLocalPath?: string;
}

// 可变运行状态：路由每次请求读取实时值（见 routes.ts 的 dir()/assetsDir()）。
export interface WallpaperRuntimeState {
  wallpaperDir: string;
  weAssetsDir: string;
  customMediaPath: string;
  mediaIntegrationEnabled: boolean;
  /** 开机动画本地视频路径：boot 两条路由的**唯一**允许读取路径（1.0 S1 加固，见 routes.ts）。 */
  bootAnimationLocalPath: string;
}

// Cordis 函数插件：config 作为第二参数传入（loader 注入）。
// 设置单路径（1.0 起）：DSH ≥0.1.7 的 SettingsForms（无 register，命名空间是 profile 条目 id）。
// ≤0.1.6 的 settings.register + scope.watch 旧路径已随 1.0 移除（AGENT.md §7.34）。
//
// config 在 0.1.7 下是 volatile 活引用（对象级，需 .get()）⇒ 统一解引用。
function configValue(config: unknown): WallpaperEngineConfig {
  const value = config && typeof (config as any).get === 'function' ? (config as any).get() : config;
  return (value ?? {}) as WallpaperEngineConfig;
}

export function apply(ctx: any, config?: WallpaperEngineConfig): void {
  const state: WallpaperRuntimeState = {
    get wallpaperDir() { return configValue(config).wallpaperDir || ''; },
    get weAssetsDir() { return configValue(config).weAssetsDir || ''; },
    get customMediaPath() { return configValue(config).customMediaPath || ''; },
    // 设置热更新优先；未设置时读 loader config 实时值，缺省开
    get mediaIntegrationEnabled() {
      const v = configValue(config).mediaIntegrationEnabled;
      return typeof v === 'boolean' ? v : true;
    },
    // boot 本地视频只读这一条配置路径（1.0 S1：此前 ?path= 接受任意绝对路径，同源 web 壁纸可读任意本地视频）。
    get bootAnimationLocalPath() { return configValue(config).bootAnimationLocalPath || ''; },
  };
  ctx.inject(['settings'], (settingsCtx: any) => {
    const settings = settingsCtx?.settings;
    try {
      // 自带面板策略；owner 必须显式给插件 fiber（子级里默认是子 fiber）。
      settings?.configure?.({ auto: false }, ctx.fiber);
    } catch (error) {
      // 设置初始化失败不得阻断插件主体（路由与渲染仍要工作）。
      ctx.logger?.warn?.('[wallpaper-engine] 设置初始化失败：%s', error);
    }
  });
  // 挂载壁纸 REST 路由（/wallpapers/list、/wallpapers/media、/wallpapers/scene、
  // /wallpapers/frame、/wallpapers/static、/wallpapers/web、/wallpapers/particle-texture、
  // /wallpapers/probe、/wallpapers/now-playing(+/thumbnail)、/wallpapers/properties）；
  // dataDir 用于抓帧 PNG 缓存（可经 DSH_USE_WALLPAPER_DATA_DIR 迁移）。
  // 数据目录不可写（权限/路径是文件）时不得阻断插件加载：抓帧退化为写 500 / 读 404。
  let dataDir: string | undefined;
  try {
    dataDir = ensureDataDir(resolveDataDir());
  } catch (error) {
    ctx.logger?.warn?.('[wallpaper-engine] 数据目录初始化失败，抓帧缓存不可用：%s', error);
  }
  registerWallpaperRoutes(ctx, {
    state,
    staticDir: DEFAULT_STATIC_DIR,
    dataDir,
    mediaIntegrationEnabled: () => state.mediaIntegrationEnabled,
  });
}

// loader 的 unwrapExports 在存在 default 导出时丢弃命名导出 ⇒ Config 必须挂上来。
(apply as any).Config = Config;

export { Config };

// Cordis loader 以默认导出作为插件入口（函数或含 apply 方法的对象）；
// 命名导出保留给单元测试使用。
export default apply;
