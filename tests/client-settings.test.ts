import { describe, expect, it, vi, afterEach } from 'vitest';
import { readClientSettings, writeClientSettings, getUserPropertyValue, setSettingsCtx, DEFAULTS } from '../src/client/settings.js';

// DSH 0.1.2-rc.1：设置走 ctx.remote.settings（Typert 远程方法），
// describe() 读取、update(ns, patch) 深合并写入。插件经 setSettingsCtx(ctx) 注入 ctx。

const FULL_DEFAULTS = {
  selectedWallpaperId: '', wallpaperDir: '', weAssetsDir: '', customMediaPath: '',
  overlayOpacity: 0.35, blurEnabled: false, blurRadius: 12,
  chatGlassEnabled: true, chatGlassStrength: 20, kenBurns: true,
  glowEnabled: true, glowThreshold: 0.65, glowStrength: 0.35,
  paused: false, pauseOnHidden: true, qualityScale: 1, soundEnabled: true, soundVolume: 1,
  mediaIntegrationEnabled: true,
  textColorMode: 'auto', textColor: '#ffffff', textOutline: 0,
  fitMode: 'cover', rotationEnabled: false, rotationIntervalMs: 300000,
  rotationOrder: 'sequential', frameCacheEnabled: true,
  bootAnimationEnabled: false, bootAnimationSource: 'we',
  bootAnimationWallpaperId: '', bootAnimationWallpaperKind: '',
  bootAnimationLocalPath: '', bootAnimationFitMode: 'cover',
  bootAnimationMaxDurationMs: 6000, bootAnimationSoundEnabled: true, bootAnimationVolume: 1,
  // S3 纹理解压预算（1.0，profile config 可调）
  texMaxMipBytes: 512 * 1024 * 1024, texMaxTextureBytes: 1024 * 1024 * 1024,
  texMaxMipCount: 4096, texMaxDimension: 16384,
};

afterEach(() => { vi.unstubAllGlobals(); setSettingsCtx(null); });

function stubRemote(remote: any) {
  setSettingsCtx({ remote: { settings: remote } });
}

function describeValue(namespacesVal: any) {
  return { ok: true, value: {
    writable: true, hasDocument: true,
    namespaces: [
      { ns: 'other', value: { x: 1 } },
      { ns: 'dsh-wallpaper-engine', value: namespacesVal },
    ],
  } };
}

/** 只带一行、可指定 ns 的 describe 响应（0.1.7 的 ns = profile 条目 id）。 */
function describeValueWithNs(ns: string, value: any) {
  return { ok: true, value: {
    writable: true, hasDocument: true,
    namespaces: [{ ns, value }],
  } };
}

describe('readClientSettings (ctx.remote.settings.describe)', () => {
  it('describe() 并解析 wallpaper-engine 命名空间', async () => {
    const describe = vi.fn(async () => describeValue({
      selectedWallpaperId: '42', wallpaperDir: 'D:/Steam/w', weAssetsDir: 'D:/WE',
      overlayOpacity: 0.5, blurEnabled: true, blurRadius: 20, kenBurns: false,
    }));
    stubRemote({ describe });
    const s = await readClientSettings();
    // 命名空间未给的字段由 DEFAULTS 补齐（含 Glow 三字段）
    expect(s).toEqual({ ...FULL_DEFAULTS, selectedWallpaperId: '42', wallpaperDir: 'D:/Steam/w', weAssetsDir: 'D:/WE', overlayOpacity: 0.5, blurEnabled: true, blurRadius: 20, kenBurns: false });
    expect(describe).toHaveBeenCalledTimes(1);
  });
  it('命名空间缺失 → 回退默认值', async () => {
    stubRemote({ describe: vi.fn(async () => ({ ok: true, value: { writable: true, hasDocument: true, namespaces: [] } })) });
    expect(await readClientSettings()).toEqual(FULL_DEFAULTS);
  });
  it('describe ok:false → 回退默认值（尚无成功读取可沿用）', async () => {
    stubRemote({ describe: vi.fn(async () => ({ ok: false, error: { message: 'nope' } })) });
    expect(await readClientSettings()).toEqual(FULL_DEFAULTS);
  });
  it('describe 抛异常 → 回退默认值（尚无成功读取可沿用）', async () => {
    stubRemote({ describe: vi.fn(async () => { throw new Error('net'); }) });
    expect(await readClientSettings()).toEqual(FULL_DEFAULTS);
  });
  it('成功读取后再失败 → 返回**上次成功值**，不回 DEFAULTS（否则会悄悄重开用户关掉的 Glow）', async () => {
    const describe = vi.fn(async () => describeValue({ glowEnabled: false, glowStrength: 0.5 }));
    stubRemote({ describe });
    const first = await readClientSettings();
    expect(first.glowEnabled).toBe(false);
    // 同一次会话内 describe 瞬时失败（网络抖动 / 热重载）
    describe.mockImplementation(async () => { throw new Error('net'); });
    const second = await readClientSettings();
    expect(second).toEqual(first);
    expect(second.glowEnabled).toBe(false); // 不是 DEFAULTS 的 true
    // ok:false 同样沿用上次成功值
    describe.mockImplementation(async () => ({ ok: false, error: { message: 'nope' } }));
    expect((await readClientSettings()).glowEnabled).toBe(false);
  });
  it('无 ctx.remote.settings → 回退默认值（node/SSR 防御）', async () => {
    setSettingsCtx(null);
    expect(await readClientSettings()).toEqual(FULL_DEFAULTS);
  });
});

describe('writeClientSettings (ctx.remote.settings.update)', () => {
  it('写到条目 id 命名空间（1.0 起唯一 ns）', async () => {
    const update = vi.fn(async () => ({ ok: true, value: { ns: 'dsh-wallpaper-engine', value: { selectedWallpaperId: '7' } } }));
    stubRemote({ describe: vi.fn(async () => describeValue({})), update });
    await readClientSettings();
    await writeClientSettings({ selectedWallpaperId: '7' });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('dsh-wallpaper-engine', { selectedWallpaperId: '7' }, undefined);
  });
  it('写入失败 → console.warn，返回 false（不抛错、不再静默丢弃）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubRemote({ update: vi.fn(async () => { throw new Error('net'); }) });
    await expect(writeClientSettings({ selectedWallpaperId: '7' })).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('远端返回 ok:false 也算失败，返回 false', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const update = vi.fn(async () => ({ ok: false, error: { message: 'settings/rejected' } }));
    stubRemote({ update });
    await expect(writeClientSettings({ selectedWallpaperId: '7' })).resolves.toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('dsh-wallpaper-engine', { selectedWallpaperId: '7' }, undefined);
    warn.mockRestore();
  });
  it('返回布尔供面板提示（成功 true / 失败 false）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubRemote({ update: vi.fn(async () => ({ ok: true })) });
    expect(await writeClientSettings({ selectedWallpaperId: '7' })).toBe(true);
    stubRemote({ update: vi.fn(async () => { throw new Error('net'); }) });
    expect(await writeClientSettings({ selectedWallpaperId: '7' })).toBe(false);
    warn.mockRestore();
  });
});

// 1.0 起设置命名空间固定为 profile 条目 id `dsh-wallpaper-engine`（AGENT.md §7.34）：
// ≤0.1.6 的旧短名 `wallpaper-engine` 回退已删除，读到旧短名行也不会采用。
describe('命名空间（1.0 单路径）', () => {
  it('ns=dsh-wallpaper-engine 时读到值', async () => {
    stubRemote({ describe: vi.fn(async () => describeValueWithNs('dsh-wallpaper-engine', {
      wallpaperDir: 'D:/w', weAssetsDir: 'D:/WE', selectedWallpaperId: '42', glowStrength: 0.5,
    })) });
    const s = await readClientSettings();
    expect(s.wallpaperDir).toBe('D:/w');
    expect(s.selectedWallpaperId).toBe('42');
    expect(s.glowStrength).toBe(0.5);
  });
  it('只有旧短名行（≤0.1.6）→ 不回退，取 DEFAULTS', async () => {
    stubRemote({ describe: vi.fn(async () => ({ ok: true, value: {
      writable: true, hasDocument: true,
      namespaces: [{ ns: 'wallpaper-engine', value: { wallpaperDir: 'OLD' } }],
    } })) });
    expect((await readClientSettings()).wallpaperDir).toBe('');
  });
  it('两行都在 → 只取条目 id 行', async () => {
    stubRemote({ describe: vi.fn(async () => ({ ok: true, value: {
      writable: true, hasDocument: true,
      namespaces: [
        { ns: 'wallpaper-engine', value: { wallpaperDir: 'OLD' } },
        { ns: 'dsh-wallpaper-engine', value: { wallpaperDir: 'NEW' } },
      ],
    } })) });
    expect((await readClientSettings()).wallpaperDir).toBe('NEW');
  });
  it('两行都没有时回退 DEFAULTS（不误报配置）', async () => {
    stubRemote({ describe: vi.fn(async () => describeValueWithNs('some-other', { wallpaperDir: 'X' })) });
    expect((await readClientSettings()).wallpaperDir).toBe('');
  });
});

// 应用级 Glow 三字段的客户端缺省值（与 host schema 默认一致）。
describe('DEFAULTS（客户端缺省值）', () => {
  it('DEFAULTS 含 Glow 三字段（默认开启 / 真机定档参数）', () => {
    expect(DEFAULTS.glowEnabled).toBe(true);
    expect(DEFAULTS.glowThreshold).toBe(0.65);
    expect(DEFAULTS.glowStrength).toBe(0.35);
  });
  // 文字可读性（2026-10-01）：默认 auto + 无描边 ⇒ 加此功能前的老用户升级后观感不变。
  it('DEFAULTS 的文字可读性字段默认保持既有行为（auto / 无描边）', () => {
    expect(DEFAULTS.textColorMode).toBe('auto');
    expect(DEFAULTS.textColor).toBe('#ffffff');
    expect(DEFAULTS.textOutline).toBe(0);
  });
  it('v0.8 新字段进入 client DEFAULTS 且宽松解析', () => {
    expect(DEFAULTS.fitMode).toBe('cover');
    expect(DEFAULTS.rotationEnabled).toBe(false);
    expect(DEFAULTS.rotationIntervalMs).toBe(300000);
    expect(DEFAULTS.rotationOrder).toBe('sequential');
    expect(DEFAULTS.frameCacheEnabled).toBe(true);
  });
  // 对话区毛玻璃（2026-11-16；2026-12-14 改默认）：默认开；强度 20 = 不透明度 32% + 模糊 6px。
  it('DEFAULTS 对话区毛玻璃：默认开、强度 20', () => {
    expect(DEFAULTS.chatGlassEnabled).toBe(true);
    expect(DEFAULTS.chatGlassStrength).toBe(20);
  });
  // 媒体集成（Task 7）：默认开 = 与 host schema 默认一致；关闭后渲染器停轮询并隐藏媒体层。
  it('DEFAULTS 含媒体集成开关（默认开启）', () => {
    expect(DEFAULTS.mediaIntegrationEnabled).toBe(true);
  });
  // 声音（2026-11-04）：壁纸音效默认开（视频壁纸复用同一开关）；开机动画声音默认开。
  it('DEFAULTS 声音字段：壁纸音效与开机动画声音默认开启', () => {
    expect(DEFAULTS.soundEnabled).toBe(true);
    expect(DEFAULTS.bootAnimationSoundEnabled).toBe(true);
  });
  it('DEFAULTS 音量字段：壁纸与开机动画音量默认 1（100%）', () => {
    expect(DEFAULTS.soundVolume).toBe(1);
    expect(DEFAULTS.bootAnimationVolume).toBe(1);
  });
});

// T4.2 WE 用户属性读取：插件设置（ClientSettings）不含壁纸级用户属性存储，
// visible:{user,value} 绑定按 key 查询用户切换值——localStorage 持久化
// （键 we:userprop:<wallpaperId>:<key>；不带 id 或迁移期回退 we:userprop:<key>，JSON 值）。
// 缺失/损坏/无存储环境 → undefined，resolveVisibility 据此回退绑定 value（不误杀对象）。
describe('getUserPropertyValue（WE 用户属性 localStorage 存储）', () => {
  const storage = () => ({ getItem: vi.fn() } as any);

  it('读取已存布尔值（JSON 解析，false 精确返回）', () => {
    const ls = storage();
    ls.getItem.mockReturnValue('false');
    vi.stubGlobal('localStorage', ls);
    expect(getUserPropertyValue('timeand')).toBe(false);
    expect(ls.getItem).toHaveBeenCalledWith('we:userprop:timeand');
  });

  it('缺失键（null）→ undefined（resolveVisibility 回退绑定 value）', () => {
    const ls = storage();
    ls.getItem.mockReturnValue(null);
    vi.stubGlobal('localStorage', ls);
    expect(getUserPropertyValue('nope')).toBeUndefined();
  });

  it('无 localStorage（node/SSR 环境）→ undefined（不抛错）', () => {
    expect(getUserPropertyValue('x')).toBeUndefined();
  });

  it('getItem 抛错（隐私模式/禁用存储）→ undefined（不崩）', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('SecurityError'); } } as any);
    expect(getUserPropertyValue('x')).toBeUndefined();
  });

  it('损坏 JSON → undefined（不抛错，防御）', () => {
    const ls = storage();
    ls.getItem.mockReturnValue('{oops');
    vi.stubGlobal('localStorage', ls);
    expect(getUserPropertyValue('x')).toBeUndefined();
  });

  // I1：带壁纸 id 时读 per-wallpaper 键（跨壁纸隔离）；旧全局键仅作读回退。
  it('带 id：优先读 we:userprop:<id>:<key>，不串到其它壁纸', () => {
    const map = new Map<string, string>([
      ['we:userprop:2832263418:newproperty1', 'false'],
      ['we:userprop:3811798465:newproperty1', 'true'],
    ]);
    const ls = { getItem: vi.fn((k: string) => map.get(k) ?? null) } as any;
    vi.stubGlobal('localStorage', ls);
    expect(getUserPropertyValue('newproperty1', '2832263418')).toBe(false);
    expect(getUserPropertyValue('newproperty1', '3811798465')).toBe(true);
    expect(ls.getItem).toHaveBeenCalledWith('we:userprop:2832263418:newproperty1');
  });

  it('带 id 但 per-id 键缺失 → 回退旧全局键（迁移兼容）', () => {
    const map = new Map<string, string>([['we:userprop:clouds', 'true']]);
    const ls = { getItem: vi.fn((k: string) => map.get(k) ?? null) } as any;
    vi.stubGlobal('localStorage', ls);
    expect(getUserPropertyValue('clouds', '42')).toBe(true);
    expect(ls.getItem).toHaveBeenCalledWith('we:userprop:42:clouds');
    expect(ls.getItem).toHaveBeenCalledWith('we:userprop:clouds');
  });

  it('无 id → 只读旧全局键（保持既有行为，不多拼 id 段）', () => {
    const ls = storage();
    ls.getItem.mockReturnValue('false');
    vi.stubGlobal('localStorage', ls);
    expect(getUserPropertyValue('clouds')).toBe(false);
    expect(ls.getItem).toHaveBeenCalledTimes(1);
    expect(ls.getItem).toHaveBeenCalledWith('we:userprop:clouds');
  });
});

describe('customMediaPath 默认值', () => {
  it('无远端设置时默认空串（= 未配置，行为与加此功能前一致）', async () => {
    expect((await readClientSettings()).customMediaPath).toBe('');
  });
});
