import type { ClientSettings } from './types.js';
import type { UserPropertyValue } from '../shared/types.js';
import { SETTINGS_DEFAULTS } from '../shared/settings-spec.js';

// DSH 0.1.2-rc.1 起设置系统改用 Typert 远程方法（ctx.remote.settings）：
// describe() 读取、update(ns, patch, revision) 深合并写入——取代旧版
// fetch('/api/settings.describe') 的 client-request RPC（新版已不识别该接口，
// 导致设置读写静默回退默认值 → 保存丢失/刷新后壁纸消失）。
// 插件 client 须在 index.ts 的 inject 声明 'remote','remote.settings'，并在
// bootstrap 时 setSettingsCtx(ctx)，使本模块能经 ctx.remote.settings 访问。
//
// SETTINGS_NS：1.0 起只支持 DSH ≥0.1.7 的设置命名空间（= profile 条目 id `dsh-wallpaper-engine`）。
// ≤0.1.6 的旧短名 `wallpaper-engine` 回退已随 1.0 移除（AGENT.md §7.34）。
// 导出给 e2e harness 用：harness 若写死旧短名，注入的 Glow 开关会静默失效（判据退化成「开 vs 开」）。
export const SETTINGS_NS = 'dsh-wallpaper-engine';

export const DEFAULTS: ClientSettings = {
  // 默认值只在 shared/settings-spec.ts 写一次；这里收窄成 ClientSettings 的形态。
  ...SETTINGS_DEFAULTS,
};

/** client cordis ctx（经 setSettingsCtx 注入，供 remote.settings 访问）。 */
let settingsCtx: any = null;

// 上次**成功**读取的值：describe 瞬时失败（网络抖动 / 热重载）时沿用它，**不回 DEFAULTS**
// —— DEFAULTS.glowEnabled = true，回默认会把用户明确关掉的 Glow 悄悄重新打开（约 12 MB 显存 + 每帧开销）。
let lastGood: ClientSettings | null = null;

/** 注入 client ctx：bootstrap(ctx) 时调用；无 ctx（node 测试/SSR）时回退默认值。 */
export function setSettingsCtx(ctx: any): void {
  settingsCtx = ctx;
  lastGood = null; // ctx 换了（bootstrap / 换实例）⇒ 旧缓存不可信
}

/** remote.settings.describe() 的响应：{ ok, value } / { ok:false, error }。 */
interface RemoteResponse { ok: boolean; value?: any; error?: { message?: string } }

function settingsRemote(): any {
  return settingsCtx?.remote?.settings ?? null;
}

export async function readClientSettings(): Promise<ClientSettings> {
  const remote = settingsRemote();
  if (remote) {
    try {
      const resp: RemoteResponse = await remote.describe();
      const value = resp?.ok ? resp.value : undefined;
      if (typeof value === 'object' && value !== null) {
        const namespaces = (value as { namespaces?: Array<{ ns?: unknown; value?: unknown }> }).namespaces;
        const nsValue = namespaces?.find((n) => n.ns === SETTINGS_NS)?.value;
        if (typeof nsValue === 'object' && nsValue !== null) {
          // 未给的字段由「上次成功值（首次则 DEFAULTS）」补齐：一次读到残缺值也不该翻掉已知的开关。
          lastGood = { ...(lastGood ?? DEFAULTS), ...(nsValue as Partial<ClientSettings>) };
          return { ...lastGood };
        }
      }
    } catch {
      // 读取失败 → 沿用上次成功值
    }
  }
  return { ...(lastGood ?? DEFAULTS) };
}

/** 写入成功返回 true；失败返回 false（供面板提示，不再谎报已保存）。 */
export async function writeClientSettings(patch: Partial<ClientSettings>): Promise<boolean> {
  const remote = settingsRemote();
  if (!remote) return false;
  try {
    // update(ns, patch, revision)：revision 不传（undefined）→ 无条件写。
    const resp: any = await remote.update(SETTINGS_NS, patch, undefined);
    if (resp && resp.ok === false) {
      console.warn(`[wallpaper-engine] 设置写入失败（ns=${SETTINGS_NS}）：`, resp.error);
      return false;
    }
    return true;
  } catch (error) {
    console.warn(`[wallpaper-engine] 设置写入失败（ns=${SETTINGS_NS}）：`, error);
    return false;
  }
}

// WE 用户属性读取（T4.2）：scene.json 的 visible:{user,value} 绑定按 key 查询用户
// 切换值。插件设置（ClientSettings）不含壁纸级用户属性存储——轻量实现用
// localStorage 持久化（键 we:userprop:<wallpaperId>:<key>，JSON 值；旧版全局键
// we:userprop:<key> 仅作读回退，迁移兼容）。无存储环境（node 测试/SSR）/键缺失/解析失败
// → undefined（装配期视为未设置，绑定回退作者 value，不误杀对象）。
// 注：本函数不直接供 renderScene 调用——渲染器直接查本函数聚成 userProps
// （见 three-renderer.ts），测试可注入 stub 而不依赖存储。
export const USERPROP_PREFIX = 'we:userprop:';

export function getUserPropertyValue(key: string, wallpaperId?: string): UserPropertyValue | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  // 隐私模式/禁用存储时 getItem 可能抛 SecurityError ⇒ 兜底 undefined（面板不崩，绑定回退作者值）P1
  let raw: string | null;
  try {
    // 带 id 时 per-wallpaper 键优先；缺失回退旧全局键（升级前的用户覆盖值仍生效）。
    const scoped = wallpaperId ? localStorage.getItem(USERPROP_PREFIX + wallpaperId + ':' + key) : null;
    raw = scoped ?? localStorage.getItem(USERPROP_PREFIX + key);
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    // 四类型值只认 JSON 标量；null/对象/数组按坏值处理（下游回退默认值）。
    return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string'
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}
