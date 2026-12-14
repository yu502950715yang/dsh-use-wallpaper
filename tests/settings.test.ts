import { describe, expect, it } from 'vitest';
import { Config, WallpaperSettingsSchema } from '../src/host/settings.js';
import { DEFAULTS } from '../src/client/settings.js';

describe('wallpaper settings schema', () => {
  // 单一来源守卫：host schema 与 client DEFAULTS 都派生自 shared/settings-spec.ts，
  // 任何一边漏改/漂移都会在这里红。
  it('schema 默认值与 client DEFAULTS 逐字段一致', () => {
    expect(WallpaperSettingsSchema({})).toEqual({ ...DEFAULTS });
  });
  it('applies defaults', () => {
    // schemastery 3.18 schema 为可调用形式：schema(input) 校验并返回默认值
    const value = WallpaperSettingsSchema({});
    expect(value).toMatchObject({
      selectedWallpaperId: '',
      wallpaperDir: '',
      weAssetsDir: '',
      overlayOpacity: 0.35,
      blurEnabled: false,
      blurRadius: 12,
      kenBurns: true,
      glowEnabled: true,
      glowThreshold: 0.65,
      glowStrength: 0.35,
      // 文字可读性（2026-10-01）：默认 auto + 无描边 = 与加此功能前行为一致
      textColorMode: 'auto',
      textColor: '#ffffff',
      textOutline: 0,
    });
  });
  // 文字可读性字段：模式用宽松 string（未知值由 client 归一为 auto，避免新旧版本耦合），
  // 描边档位必须钳在 [0,3]（面板滑块范围），颜色由 client 做 hex 白名单校验。
  it('文字可读性字段的默认值与边界', () => {
    const v = WallpaperSettingsSchema({ textColorMode: 'white', textColor: '#123456', textOutline: 2 });
    expect(v).toMatchObject({ textColorMode: 'white', textColor: '#123456', textOutline: 2 });
    expect(() => WallpaperSettingsSchema({ textOutline: 4 })).toThrow();
    expect(() => WallpaperSettingsSchema({ textOutline: -1 })).toThrow();
    // 未知模式不在 schema 层拒绝（client 归一为 auto），避免旧版面板写入即失败
    expect(WallpaperSettingsSchema({ textColorMode: 'whatever' }).textColorMode).toBe('whatever');
  });
  it('v0.8 新字段有缺省值且 schema 往返保留', () => {
    const parsed = WallpaperSettingsSchema({});
    expect(parsed.fitMode).toBe('cover');
    expect(parsed.rotationEnabled).toBe(false);
    expect(parsed.rotationIntervalMs).toBe(300000);
    expect(parsed.rotationOrder).toBe('sequential');
    expect(parsed.frameCacheEnabled).toBe(true);
    const round = WallpaperSettingsSchema({
      ...parsed,
      fitMode: 'contain',
      rotationEnabled: true,
      rotationIntervalMs: 60000,
      rotationOrder: 'random',
      frameCacheEnabled: false,
    });
    expect(round).toMatchObject({
      fitMode: 'contain', rotationEnabled: true, rotationIntervalMs: 60000,
      rotationOrder: 'random', frameCacheEnabled: false,
    });
  });
  it('开机动画字段有缺省值且边界受钳', () => {
    const v = WallpaperSettingsSchema({});
    expect(v).toMatchObject({
      bootAnimationEnabled: false,
      bootAnimationSource: 'we',
      bootAnimationWallpaperId: '',
      bootAnimationWallpaperKind: '',
      bootAnimationLocalPath: '',
      bootAnimationFitMode: 'cover',
      bootAnimationMaxDurationMs: 6000,
    });
    expect(() => WallpaperSettingsSchema({ bootAnimationMaxDurationMs: -1 })).toThrow();
    expect(() => WallpaperSettingsSchema({ bootAnimationMaxDurationMs: 30001 })).toThrow();
    expect(WallpaperSettingsSchema({ bootAnimationSource: 'whatever' }).bootAnimationSource).toBe('whatever');
  });
  it('rejects opacity outside [0,1]', () => {
    expect(() => WallpaperSettingsSchema({ overlayOpacity: 2 })).toThrow();
  });
  it('rejects glowThreshold outside [0, 0.99] and glowStrength outside [0, 4]', () => {
    expect(() => WallpaperSettingsSchema({ glowThreshold: 1 })).toThrow();
    expect(() => WallpaperSettingsSchema({ glowStrength: 5 })).toThrow();
  });
  // DSH 0.1.7-alpha.1 起 settings 表单只投影 Config 里的 volatile 字段（volatileForm），
  // 无 volatile 的条目根本不出现在 describe() 里 ⇒ 必须在导出层标记 volatile。
  it('Config 是 volatile 的（0.1.7 表单据此投影字段）', () => {
    expect((Config as any).meta?.volatile).toBe(true);
  });
  // schema 本体保持纯定义（供单测直接调用校验），volatile 只标在 Config 上。
  it('WallpaperSettingsSchema 保持非 volatile（纯定义）', () => {
    expect((WallpaperSettingsSchema as any).meta?.volatile).toBeFalsy();
  });
});
