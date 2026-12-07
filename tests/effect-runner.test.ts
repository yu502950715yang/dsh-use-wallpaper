// tests/effect-runner.test.ts
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { blendModeToThree } from '../src/client/effect-runner.js';
import { resolveTextureSlotPath, resolveBuiltinTexture, isFrameSnapshotPath } from '../src/client/effect-runner.js';
import { builtinTextureUrl, isBuiltinTexturePath, loadEffectTextureSlot } from '../src/client/effect-runner.js';
import {
  resolveInputTexture,
  pickWriteTarget,
  resolveTargetSize,
  resolveTextureResolution4,
  fillAudioSpectrumUniform,
  describeEffectPass,
  EffectRunner,
  resolveEmptySlotTexture,
  effectSlotCount,
  resolveSlotFallback,
  slotDefaultPath,
} from '../src/client/effect-runner.js';
import type { CompiledEffectPass } from '../src/client/shader/effect-chain.js';
import { loadTexTexture } from '../src/client/tex-loader.js';
import { buildEffectPlan, NAMED_RT_LIMIT } from '../src/client/effect-graph.js';

/** 测试用 pass 工厂（模块级：effectSlotCount 与 setPlan 两处 describe 共用）。 */
const pass = (over: Partial<CompiledEffectPass> = {}): CompiledEffectPass => ({
  vertSrc: '', fragSrc: '', rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(),
  textureSlots: [], samplerModes: {}, samplerNames: [], blendMode: 'normal', target: null, bind: [], fboScale: {},
  ...over,
});

describe('blendModeToThree（WE blending → three 混合模式）', () => {
  it('映射 add/multiply/subtract 与默认回退', () => {
    expect(blendModeToThree('add')).toBe(THREE.AdditiveBlending);
    expect(blendModeToThree('multiply')).toBe(THREE.MultiplyBlending);
    expect(blendModeToThree('subtract')).toBe(THREE.SubtractiveBlending);
    expect(blendModeToThree('translucent')).toBe(THREE.NormalBlending);
  });
  // 回归（2026-09-15，用户报告 GTR 左上云消失）：WE 的 `BlendingMode_Normal` 是
  // `glBlendFuncSeparate(GL_ONE, GL_ZERO, GL_ONE, GL_ZERO)` = **直接覆盖**（不是 alpha 混合）——
  // 见 research/.lwe CPass::setupRenderFramebuffer；MaterialParser 未知值也回落 Normal。
  // 曾错映射成 three 的 NormalBlending（SrcAlpha/OneMinusSrcAlpha）⇒ pass 写 ping-pong RT 时
  // rgb 被乘一次 alpha、每过一个 pass 再乘一次 ⇒ 半透明图层（GTR 云 alpha 0.5）三轮后 rgb≈0 ⇒ 云消失。
  it('normal / 未知 blending = 覆盖（WE BlendingMode_Normal 是 ONE/ZERO，不是 alpha 混合）', () => {
    expect(blendModeToThree('normal')).toBe(THREE.NoBlending);
    expect(blendModeToThree('unknown-mode')).toBe(THREE.NoBlending);
  });
});

describe('resolveTextureSlotPath（纹理槽路径推导）', () => {
  it('无前缀无后缀 → materials/ 前缀 + .tex', () => {
    expect(resolveTextureSlotPath('masks/waterwaves_mask_x')).toBe('materials/masks/waterwaves_mask_x.tex');
    expect(resolveTextureSlotPath('effects/waterripplenormal')).toBe('materials/effects/waterripplenormal.tex');
  });
  it('已完整路径不变', () => {
    expect(resolveTextureSlotPath('materials/masks/x.tex')).toBe('materials/masks/x.tex');
  });
  it('带 materials/ 前缀但无 .tex 后缀 → 仅补后缀（不双重前缀）', () => {
    expect(resolveTextureSlotPath('materials/masks/x')).toBe('materials/masks/x.tex');
    expect(resolveTextureSlotPath('materials/x')).toBe('materials/x.tex');
  });
  it('内置 util 与运行时 _rt_ 原样透传', () => {
    expect(resolveTextureSlotPath('util/white')).toBe('util/white');
    expect(resolveTextureSlotPath('_rt_FullFrameBuffer')).toBe('_rt_FullFrameBuffer');
  });
  it('空路径返回 null', () => {
    expect(resolveTextureSlotPath('')).toBeNull();
    expect(resolveTextureSlotPath(null as unknown as string)).toBeNull();
  });
});

describe('resolveBuiltinTexture（内置/运行时纹理回退）', () => {
  it('util/white → 非 null 纹理', () => {
    const tex = resolveBuiltinTexture('util/white');
    expect(tex).not.toBeNull();
    expect(tex!.image.width).toBe(1);
  });
  it('util/noise 与 util/clouds_256 各自 → 256 噪声纹理', () => {
    for (const p of ['util/noise', 'util/clouds_256']) {
      const tex = resolveBuiltinTexture(p);
      expect(tex).not.toBeNull();
      expect(tex!.image.width).toBe(256);
    }
  });
  it('util/noise 与 util/clouds_256 **不是同一张纹理**（WE 里是两张不同纹理，此前共用 key/实例是错的）', () => {
    expect(resolveBuiltinTexture('util/noise')).not.toBe(resolveBuiltinTexture('util/clouds_256'));
  });
  it('同一路径重复查询 → 同一实例（BUILTIN_CACHE 兜底缓存）', () => {
    expect(resolveBuiltinTexture('util/clouds_256')).toBe(resolveBuiltinTexture('util/clouds_256.tex'));
  });
  it('带 .tex 后缀的内置路径同样识别（util/noise.tex）', () => {
    const tex = resolveBuiltinTexture('util/noise.tex');
    expect(tex).not.toBeNull();
    expect(tex!.image.width).toBe(256);
  });
  it('_rt_* → 白色回退', () => {
    expect(resolveBuiltinTexture('_rt_imageLayerComposite_1_a')).not.toBeNull();
  });
  it('普通路径 → null（交给 fetch）', () => {
    expect(resolveBuiltinTexture('masks/x')).toBeNull();
  });

  // ── Task 5：`_rt_FullFrameBuffer` = WE 的整帧场景 FBO（「到那一刻为止已绘制的内容」）。
  // 本库唯一真实消费者：2597392171 obj#50 godrays_combine 的 `textures[2]`（COPYBG=1）。
  // 有本帧快照就原样返回（**不进缓存**：快照内容逐帧覆盖）；无快照维持 1×1 白 + 一次性告警。
  it('_rt_FullFrameBuffer 有快照 → 原样返回同一引用（不走白图）', () => {
    const fake = new THREE.Texture();
    expect(isFrameSnapshotPath('_rt_FullFrameBuffer')).toBe(true);
    expect(isFrameSnapshotPath('_rt_FullFrameBuffer.tex')).toBe(true);
    expect(isFrameSnapshotPath('_rt_FullCompoBuffer1_23_40')).toBe(false);
    expect(isFrameSnapshotPath('util/white')).toBe(false);
    expect(isFrameSnapshotPath(null)).toBe(false);
    expect(resolveBuiltinTexture('_rt_FullFrameBuffer', fake)).toBe(fake);
    expect(resolveBuiltinTexture('_rt_FullFrameBuffer.tex', fake)).toBe(fake);
  });

  it('无快照 → 1×1 白且只告警一次（模块级去重；用全新模块实例稳定观测）', async () => {
    vi.resetModules();
    const mod = await import('../src/client/effect-runner.js');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = mod.resolveBuiltinTexture('_rt_FullFrameBuffer');
    const second = mod.resolveBuiltinTexture('_rt_FullFrameBuffer');
    expect(first).not.toBeNull();
    expect([first!.image.width, first!.image.height]).toEqual([1, 1]);
    expect(second).toBe(first); // 模块级白图缓存：同一实例
    expect(warn).toHaveBeenCalledTimes(1); // 一次性告警（不每帧/每壁纸刷屏）
    expect(String(warn.mock.calls[0][0])).toContain('_rt_FullFrameBuffer');
    // 文案口径（Task 6）：只陈述本函数自身行为（1×1 白纹），不做「半透明区会被压黑」这类因果推断，
    // 并点明 runner 路径的区别（它不调本函数：槽留空 + 每槽去重告警）。
    expect(String(warn.mock.calls[0][0])).toContain('resolveBuiltinTexture');
    expect(String(warn.mock.calls[0][0])).toContain('槽留空');
    expect(String(warn.mock.calls[0][0])).not.toContain('压黑');
    warn.mockRestore();
  });

  it('其它 _rt_* 名（_rt_Bloom / _rt_QuarterCompoBuffer1 / 派生名）保持白图且不认快照', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const white = resolveBuiltinTexture('util/white');
    for (const p of ['_rt_Bloom', '_rt_QuarterCompoBuffer1', '_rt_FullCompoBuffer1_23_40', '_rt_imageLayerComposite_1_a']) {
      expect(resolveBuiltinTexture(p)).toBe(white);
      expect(resolveBuiltinTexture(p, new THREE.Texture())).toBe(white); // 快照只认 _rt_FullFrameBuffer
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

// ===== util/* 优先取 WE 真身（2026-09-14 修复 2454403969 的真机扫描线异常）。
// 纯逻辑抽成 `loadEffectTextureSlot(path, id, cache, load, warn)`：加载器可注入 ⇒ node 可测
// （WebGL/网络不参与）。真机路径（真实 fetch + .tex 解码 + 上屏）仍由 e2e 覆盖。=====

describe('builtinTextureUrl / isBuiltinTexturePath（util/* 真身 URL 与引擎侧路径判定）', () => {
  it('util/* → host 既有路由 /wallpapers/particle-texture（name 去掉 .tex 后缀）', () => {
    expect(builtinTextureUrl('util/noise')).toBe('/wallpapers/particle-texture?name=util%2Fnoise');
    expect(builtinTextureUrl('util/clouds_256.tex')).toBe('/wallpapers/particle-texture?name=util%2Fclouds_256');
    expect(builtinTextureUrl('util/white')).toBe('/wallpapers/particle-texture?name=util%2Fwhite');
  });
  it('_rt_* → null（运行时具名 RT，WE 目录内无对应文件，不去打必然 404 的请求）', () => {
    expect(builtinTextureUrl('_rt_FullFrameBuffer')).toBeNull();
  });
  it('普通纹理槽 → null（走壁纸 pkg 内的 scene asset）', () => {
    expect(builtinTextureUrl('masks/waterwaves_mask_x')).toBeNull();
    expect(builtinTextureUrl(null)).toBeNull();
  });
  it('isBuiltinTexturePath：util/* 与 _rt_* 为真，其余为假', () => {
    expect(isBuiltinTexturePath('util/noise')).toBe(true);
    expect(isBuiltinTexturePath('util/noise.tex')).toBe(true);
    expect(isBuiltinTexturePath('_rt_FullFrameBuffer')).toBe(true);
    expect(isBuiltinTexturePath('masks/x')).toBe(false);
    expect(isBuiltinTexturePath('materials/util/noise.tex')).toBe(false);
    expect(isBuiltinTexturePath(null)).toBe(false);
  });
});

describe('loadEffectTextureSlot（① util/* 真身 → ② 程序化回退 → ③ 壁纸 pkg 资源）', () => {
  const realTex = () => new THREE.DataTexture(new Uint8Array([9, 8, 7, 255]), 1, 1, THREE.RGBAFormat);

  it('util/* 真身可达 → 用真身（请求 host 路由、alphaPriority=false），不回退、不告警', async () => {
    const tex = realTex();
    const load = vi.fn(async () => tex);
    const warn = vi.fn();
    const cache = new Map<string, THREE.Texture | null>();
    const got = await loadEffectTextureSlot('util/noise', '2454403969', cache, load, warn);
    expect(got).toBe(tex);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0][0]).toBe('/wallpapers/particle-texture?name=util%2Fnoise');
    expect(load.mock.calls[0][1]).toEqual({ alphaPriority: false });
    expect(warn).not.toHaveBeenCalled();
    expect(cache.get('2454403969:util/noise')).toBe(tex);
  });

  it('真身不可达 → 回退程序化近似 + 告警一次，且不重复请求（含失败结果进缓存）', async () => {
    const load = vi.fn(async () => null);
    const warn = vi.fn();
    const cache = new Map<string, THREE.Texture | null>();
    const first = await loadEffectTextureSlot('util/noise', '2454403969', cache, load, warn);
    expect(first).toBe(resolveBuiltinTexture('util/noise')); // 回退到程序化噪声（不是 null，不白屏）
    expect(first!.image.width).toBe(256);
    expect(load).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('回退程序化近似');
    expect(String(warn.mock.calls[0][0])).toContain('util/noise');
    // 第二次（模拟下一帧）：命中缓存 ⇒ 不再发请求、不再告警
    const second = await loadEffectTextureSlot('util/noise', '2454403969', cache, load, warn);
    expect(second).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('加载器抛异常 → 按失败处理并回退（异常不抛进帧循环）', async () => {
    const load = vi.fn(async () => { throw new Error('boom'); });
    const warn = vi.fn();
    const cache = new Map<string, THREE.Texture | null>();
    const tex = await loadEffectTextureSlot('util/white', 'x', cache, load, warn);
    expect(tex).toBe(resolveBuiltinTexture('util/white'));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('_rt_* → 不走真身请求（realUrl 为 null）、不发告警，直接白色回退并缓存', async () => {
    const load = vi.fn(async () => realTex());
    const warn = vi.fn();
    const cache = new Map<string, THREE.Texture | null>();
    const tex = await loadEffectTextureSlot('_rt_imageLayerComposite_1_a', 'x', cache, load, warn);
    expect(tex).toBe(resolveBuiltinTexture('_rt_imageLayerComposite_1_a'));
    expect(load).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(cache.has('x:_rt_imageLayerComposite_1_a')).toBe(true);
  });

  it('普通纹理槽 → 走壁纸 pkg 内的 scene asset（materials/ 前缀 + .tex），失败缓存 null 并告警', async () => {
    const load = vi.fn(async () => null);
    const warn = vi.fn();
    const cache = new Map<string, THREE.Texture | null>();
    const tex = await loadEffectTextureSlot('masks/x', 'wp1', cache, load, warn);
    expect(tex).toBeNull();
    expect(load.mock.calls[0][0]).toBe('/wallpapers/scene/wp1/asset?name=' + encodeURIComponent('materials/masks/x.tex'));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('纹理槽加载失败');
    // 失败结果也进缓存 ⇒ 第二次不再请求
    await loadEffectTextureSlot('masks/x', 'wp1', cache, load, warn);
    expect(load).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('空路径 → null（不请求）', async () => {
    const load = vi.fn(async () => realTex());
    expect(await loadEffectTextureSlot(null, 'x', new Map(), load, vi.fn())).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});

// ===== 空槽纹理（scene.json 未提供的 sampler 槽按 shader 声明的 mode 兜底）=====
// 依据（2026-09-14 真机反馈 2454403969）：pass 的 textures 数组长度不够时（clouds 只有
// `[null, "util/clouds_256"]`，而 clouds.frag 声明到 g_Texture2），此前该槽**不绑任何东西**，
// three 的兜底是 1×1 全 0；对 flowmask 语义全 0 = `(0-0.498)*2 = -0.996` 的满量程位移。
// mode 标注（effect-chain 的 samplerModes）决定空槽绑什么常量纹理。
// 取值与 WE 素材逐字节对齐：`<WE>/materials/util/black.tex` 首像素 `00 00 00 ff`、
// `util/noflow.tex` 首像素 `7f 7f 00 ff`（127/255 = 0.498，最接近 shake.frag 的零点常量）。
describe('resolveEmptySlotTexture（空槽常量纹理：opacitymask → 黑、flowmask → 中灰）', () => {
  const bytesOf = (tex: THREE.Texture) => Array.from((tex.image as { data: Uint8Array }).data);

  it('opacitymask → 1×1 全 0 黑（R=G=B=0、A=255，与 util/black.tex 一致）', () => {
    const tex = resolveEmptySlotTexture('opacitymask');
    expect(tex).not.toBeNull();
    expect(tex!.image.width).toBe(1);
    expect(tex!.image.height).toBe(1);
    expect(bytesOf(tex!)).toEqual([0, 0, 0, 255]);
  });

  it('flowmask → 1×1 中灰 127/127（与 util/noflow.tex 一致，127/255 = 0.498 = 零位移）', () => {
    const tex = resolveEmptySlotTexture('flowmask');
    expect(bytesOf(tex!)).toEqual([127, 127, 0, 255]);
    // 关键：不能是 128（(128/255-0.498)*2 = +0.0078 的残余位移）也不能是 0（-0.996 满量程）
    expect(bytesOf(tex!)[0]).toBe(127);
  });

  it('同一 mode 重复查询 → 同一实例（模块级缓存，不每次 getMaterial 新建）', () => {
    expect(resolveEmptySlotTexture('opacitymask')).toBe(resolveEmptySlotTexture('opacitymask'));
    expect(resolveEmptySlotTexture('flowmask')).toBe(resolveEmptySlotTexture('flowmask'));
    // 两种 mode 是两个不同实例（黑 ≠ 中灰）
    expect(resolveEmptySlotTexture('opacitymask')).not.toBe(resolveEmptySlotTexture('flowmask'));
  });

  it('无 mode / 未知 mode → null（不改既有行为）', () => {
    expect(resolveEmptySlotTexture(undefined)).toBeNull();
    expect(resolveEmptySlotTexture(null)).toBeNull();
    expect(resolveEmptySlotTexture('')).toBeNull();
    expect(resolveEmptySlotTexture('normal')).toBeNull();
  });
});

describe('effectSlotCount / resolveSlotFallback（槽数补齐与逐槽兜底选择）', () => {
  it('槽数 = max(textures.length, 声明下标+1)：clouds 数组长 2、声明到 g_Texture2 → 3', () => {
    expect(effectSlotCount(pass({ textureSlots: [null, 'util/clouds_256'], samplerModes: { g_Texture2: 'opacitymask' } }))).toBe(3);
    // 声明比数组短 → 取数组长度（不缩小既有覆盖范围）
    expect(effectSlotCount(pass({ textureSlots: [null, 'a', 'b'], samplerModes: {} }))).toBe(3);
    // 非 g_TextureN 的 sampler 名（如 g_TextureClouds）不参与槽数计算
    expect(effectSlotCount(pass({ textureSlots: [null], samplerModes: { g_Diffuse: 'opacitymask' } }))).toBe(1);
    // 缺字段（早于本字段构造的 pass）→ 退回 textures.length，不抛异常
    const legacy = pass({ textureSlots: [null, 'a'] });
    delete (legacy as Partial<CompiledEffectPass>).samplerModes;
    expect(effectSlotCount(legacy)).toBe(2);
  });

  // 回归（壁纸 2937346640 id=44 godrays_combine 近黑）：槽预建范围必须覆盖 **shader 声明的全部
  // g_TextureN**，而不是只覆盖带 mode 注解的槽。该 pass 的 3 个 sampler 全 `"hidden":true`（无 mode）
  // ⇒ samplerModes 为空；只按 samplerModes 算槽数得 0 ⇒ g_Texture1 不在 material.uniforms 里 ⇒
  // three 的 uniformsList 只在换 program 时重算（探针渲染已把它冻住）⇒ 之后 bindSlot 补的
  // g_Texture1 永不上传，sampler 停在默认 unit 0（读到 g_Texture0 的光线 RT）⇒ 输出近黑、alpha 2×。
  it('声明了无 mode 注解的 sampler → 槽数仍取声明下标+1（godrays_combine 的 g_Texture1）', () => {
    expect(effectSlotCount(pass({
      textureSlots: [],
      samplerModes: {},
      samplerNames: ['g_Texture0', 'g_Texture1'],
    }))).toBe(2);
    // 声明到 g_Texture2、textures 数组为空 → 3（不是 0）
    expect(effectSlotCount(pass({
      textureSlots: [],
      samplerModes: {},
      samplerNames: ['g_Texture2', 'g_Texture0', 'g_Texture1'],
    }))).toBe(3);
    // 非 g_TextureN 的 sampler 名不参与槽数计算（口径同 samplerModes）
    expect(effectSlotCount(pass({ textureSlots: [null], samplerModes: {}, samplerNames: ['g_Diffuse'] }))).toBe(1);
    // 缺字段（早于本字段构造的 pass）→ 退回既有口径，不抛异常
    const legacy = pass({ textureSlots: [null, 'a'] });
    delete (legacy as Partial<CompiledEffectPass>).samplerNames;
    expect(effectSlotCount(legacy)).toBe(2);
  });

  it('g_Texture0 恒 null（链输入由 update 绑 readTex），与 mode 无关', () => {
    expect(resolveSlotFallback(pass({ textureSlots: [null, null], samplerModes: { g_Texture0: 'opacitymask' } }), 0)).toBeNull();
  });

  it('已提供的槽 → null（真纹理异步加载，预置阶段不占位）', () => {
    expect(resolveSlotFallback(pass({ textureSlots: [null, 'masks/m'] }), 1)).toBeNull();
  });

  it('未提供的槽 → 按 mode 取空槽纹理；无 mode → null', () => {
    const p = pass({ textureSlots: [null, 'x'], samplerModes: { g_Texture2: 'opacitymask', g_Texture3: 'flowmask', g_Texture4: 'unknown' } });
    expect(resolveSlotFallback(p, 2)).toBe(resolveEmptySlotTexture('opacitymask'));
    expect(resolveSlotFallback(p, 3)).toBe(resolveEmptySlotTexture('flowmask'));
    expect(resolveSlotFallback(p, 4)).toBeNull();
    expect(resolveSlotFallback(p, 5)).toBeNull(); // 连声明都没有的槽
  });

  // shimmer 的 g_Texture3（gradient 渐变图，无 mode 注解）在 scene.json 里是 null：WE 用 shader 注解的
  // `default` 资产兜底；不加载它 ⇒ shimmerColor 恒 0 ⇒ mix 权重 0、整条 shimmer 静默无效。
  it('slotDefaultPath：无 mode 常量的空槽才用 shader default 注解（mode 优先，g_Texture0 不用）', () => {
    const p = pass({
      textureSlots: [null, null, null, null],
      samplerModes: { g_Texture2: 'opacitymask' },
      samplerDefaults: {
        g_Texture3: 'gradient/gradient_ferro_fluid',
        g_Texture2: 'util/black',      // 有 mode 常量 ⇒ 不接管
        g_Texture1: '1 1 1',           // 颜色默认值不是路径型 ⇒ 忽略
        g_Texture0: 'gradient/x',      // 链输入槽恒不用 default
      },
    });
    expect(slotDefaultPath(p, 3)).toBe('gradient/gradient_ferro_fluid');
    expect(slotDefaultPath(p, 2)).toBeNull();
    expect(slotDefaultPath(p, 1)).toBeNull();
    expect(slotDefaultPath(p, 0)).toBeNull();
    // 已提供真纹理的槽不用 default
    expect(slotDefaultPath(pass({ textureSlots: [null, null, null, 'masks/m'], samplerDefaults: { g_Texture3: 'gradient/x' } }), 3)).toBeNull();
    // 缺字段（早于 default 注解的 pass）→ null，不抛异常
    expect(slotDefaultPath(pass({ textureSlots: [null] }), 3)).toBeNull();
  });
});

describe('EffectRunner 纹理槽 default 注解（引擎默认资产：shimmer 的 gradient）', () => {
  it('空槽 + shader default → 预加载并从资源路由装载后绑到 g_Texture3', async () => {
    const { renderer, mats } = createBindRenderer();
    const seen: string[] = [];
    const loaded = new THREE.Texture();
    const load = vi.fn(async (url: string) => {
      seen.push(url);
      return loaded;
    });
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    const shimmer: CompiledEffectPass = {
      vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
      fragSrc: 'uniform sampler2D g_Texture0; void main(){ gl_FragColor = vec4(1.0); }',
      rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(),
      textureSlots: [null, null, null, null],
      samplerModes: {},
      samplerNames: ['g_Texture0', 'g_Texture1', 'g_Texture2', 'g_Texture3'],
      samplerDefaults: { g_Texture3: 'gradient/gradient_ferro_fluid' },
      blendMode: 'normal', target: null, bind: [], fboScale: {},
    };
    const input = new THREE.Texture();
    runner.setChains([[shimmer]], '3828798871', { width: 16, height: 16 });
    await runner.update(0, input);
    // 预加载请求路径 = 引擎默认资产（pkg 内优先 → 引擎 assets 兜底）
    expect(seen.some((u) => u.includes('gradient'))).toBe(true);
    const mat = mats[mats.length - 1];
    expect(mat.uniforms['g_Texture3'].value).toBe(loaded);
    runner.dispose();
  });
});

/** 最小 mock renderer（不触发 onShaderError = 编译成功）：从 render(scene) 里取回材质，
 *  用于断言执行器真正绑到 uniform 上的值（getMaterial 是私有的，材质只能这样观测）。 */
function createBindRenderer() {
  const mats: THREE.ShaderMaterial[] = [];
  const renderer = {
    debug: { onShaderError: null as null | ((...a: unknown[]) => void) },
    setRenderTarget: vi.fn(),
    render: vi.fn((scene: THREE.Scene) => {
      const mesh = scene.children[0] as THREE.Mesh;
      mats.push(mesh.material as THREE.ShaderMaterial);
    }),
  };
  return { renderer, mats };
}

describe('EffectRunner 纹理槽加载器注入（纹理 v 约定由调用方携带）', () => {
  it('构造注入 load → 纹理槽解析走注入加载器（并沿用 alphaPriority:false）', async () => {
    const { renderer } = createBindRenderer();
    const seen: Array<{ url: string; opts?: { alphaPriority?: boolean } }> = [];
    const load = vi.fn(async (url: string, opts?: { alphaPriority?: boolean }) => {
      seen.push({ url, opts });
      return new THREE.Texture();
    });
    // 注入的加载器 = 调用方携带 v 约定的唯一入口（three 主路径注入 rowOrder:'topDown'，
    // 见 object-effects.weVRowOrderLoader）；runner 自身不改纹理语义。
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    const pass: CompiledEffectPass = {
      vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
      fragSrc: 'uniform sampler2D g_Texture0; void main(){ gl_FragColor = vec4(1.0); }',
      rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(),
      textureSlots: [null, 'masks/x'],
      samplerModes: {},
      blendMode: 'normal', target: null, bind: [], fboScale: {},
    };
    runner.setChains([[pass]], 'wp1', { width: 16, height: 16 });
    await new Promise((r) => setTimeout(r, 0)); // setChains 的预加载是 void 异步
    expect(load).toHaveBeenCalledTimes(1);
    expect(seen[0].url).toContain('materials');
    expect(seen[0].url).toContain('masks');
    expect(seen[0].opts).toMatchObject({ alphaPriority: false });
    runner.dispose();
  });

  it('不注入 load → 缺省沿用 loadTexTexture（既有调用方行为不变）', async () => {
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    // 私有字段只作观测：缺省 loader 必须是模块内 loadTexTexture（同一函数对象）
    expect((runner as unknown as { load: unknown }).load).toBe(loadTexTexture);
    runner.dispose();
  });
});

// resize 重挂链（`ObjectEffectStage.onViewportResize` → `setPlan`）会在**同一 WebGL 上下文内**
// 反复清空纹理槽缓存；只 `.clear()` 不 dispose ⇒ three 的 `info.memory.textures` 只增不减
// ⇒ 每次 resize 泄漏该壁纸全部效果槽纹理（真机实测 **+28 张/次**，见 AGENT.md §7.13）。
// 但槽里混有**模块级共享**纹理（`BUILTIN_CACHE` / `EMPTY_SLOT_CACHE`），不能一律 dispose。
describe('EffectRunner 纹理所有权（重挂链泄漏修复：只释放本实例加载的纹理）', () => {
  const slotPass = (): CompiledEffectPass => ({
    vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
    fragSrc: 'uniform sampler2D g_Texture0; void main(){ gl_FragColor = vec4(1.0); }',
    rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(),
    textureSlots: [null, 'masks/x'],
    samplerModes: {},
    samplerNames: ['g_Texture0'],
    blendMode: 'normal', target: null, bind: [], fboScale: {},
  });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('换链（resize 重挂链）时 dispose 上一轮本实例加载的纹理', async () => {
    const { renderer } = createBindRenderer();
    const made: THREE.Texture[] = [];
    const load = vi.fn(async () => {
      const t = new THREE.Texture();
      t.dispose = vi.fn();
      made.push(t);
      return t;
    });
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    runner.setChains([[slotPass()]], 'wp1', { width: 16, height: 16 });
    await tick();
    expect(made.length).toBe(1);
    expect(made[0].dispose).not.toHaveBeenCalled();

    // resize 重挂链：同一 runner、同一 WebGL 上下文内再次 setChains
    runner.setChains([[slotPass()]], 'wp1', { width: 32, height: 32 });
    expect(made[0].dispose).toHaveBeenCalledTimes(1);

    await tick();
    expect(made[1].dispose).not.toHaveBeenCalled(); // 本轮仍在用的纹理不得被释放
    runner.dispose();
  });

  it('dispose() 释放本实例加载的纹理', async () => {
    const { renderer } = createBindRenderer();
    const made: THREE.Texture[] = [];
    const load = vi.fn(async () => {
      const t = new THREE.Texture();
      t.dispose = vi.fn();
      made.push(t);
      return t;
    });
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    runner.setChains([[slotPass()]], 'wp1', { width: 16, height: 16 });
    await tick();
    runner.dispose();
    expect(made[0].dispose).toHaveBeenCalledTimes(1);
  });

  it('不 dispose 模块级共享纹理（BUILTIN_CACHE：其它 runner 仍在复用）', async () => {
    const { renderer } = createBindRenderer();
    // 注入 loader 恒失败 ⇒ `util/noise` 走程序化回退，拿到模块级缓存的共享纹理
    const runner = new EffectRunner(renderer as never, 16, 16, { load: async () => null });
    const pass = slotPass();
    pass.textureSlots = [null, 'util/noise'];
    runner.setChains([[pass]], 'wp1', { width: 16, height: 16 });
    await tick();

    const shared = resolveBuiltinTexture('util/noise') as THREE.Texture;
    expect(shared).toBeTruthy();
    const spy = vi.spyOn(shared, 'dispose');
    runner.setChains([[pass]], 'wp2', { width: 32, height: 32 });
    runner.dispose();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

// Task 12：resize 重挂走 `setPlan`（同一壁纸，不换链）时纹理槽不该清空重载；
// 同一槽的在途加载复用同一 Promise（Promise 不可取消，dispose 只清表）。
describe('EffectRunner.setPlan 纹理槽复用（resize 重挂不清槽 + 在途去重）', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('setPlan 重挂不清纹理槽；两次重挂只加载一次', async () => {
    let resolveLoad!: (t: THREE.Texture) => void;
    const load = vi.fn(() => new Promise<THREE.Texture>((r) => { resolveLoad = r; }));
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    const p = pass({ textureSlots: ['materials/a.tex'] });
    const plan = buildEffectPlan([[p]], { baseWidth: 16, baseHeight: 16 });
    runner.setPlan(plan, [[p]], 'w1', { width: 16, height: 16 });
    runner.setPlan(plan, [[p]], 'w1', { width: 32, height: 32 });
    expect(load).toHaveBeenCalledTimes(1);
    resolveLoad(new THREE.Texture());
    await tick();
    expect((runner as unknown as { textures: Map<string, unknown> }).textures.size).toBe(1);
    runner.dispose();
  });

  // 关键时序：第一次加载已完成后重挂 —— 若 setPlan 仍 clearTextures，会 dispose 旧纹理并重载（本用例必红）。
  it('setPlan 重挂保留已加载纹理（不 dispose、不重载）', async () => {
    const made: THREE.Texture[] = [];
    const load = vi.fn(async () => {
      const t = new THREE.Texture();
      t.dispose = vi.fn();
      made.push(t);
      return t;
    });
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    const p = pass({ textureSlots: ['materials/a.tex'] });
    const plan = buildEffectPlan([[p]], { baseWidth: 16, baseHeight: 16 });
    runner.setPlan(plan, [[p]], 'w1', { width: 16, height: 16 });
    await tick(); // 让第一次加载 resolve 并进入 textures 缓存
    expect(made.length).toBe(1);
    expect(made[0].dispose).not.toHaveBeenCalled();
    runner.setPlan(plan, [[p]], 'w1', { width: 32, height: 32 });
    expect(load).toHaveBeenCalledTimes(1);
    expect(made[0].dispose).not.toHaveBeenCalled();
    expect((runner as unknown as { textures: Map<string, unknown> }).textures.size).toBe(1);
    runner.dispose();
  });
});

// Task 13：dispose 时可能有 update 正卡在纹理槽 await 上 —— 晚到的 resolve 不得再建材质/渲染，
// 也不得把纹理留在已清空的缓存里（否则该 GPU 纹理无人释放）。
describe('EffectRunner 释放后停止在途 update（Task 13）', () => {
  it('dispose 后在途 update 不再建材质/渲染', async () => {
    let resolveLoad!: (t: THREE.Texture) => void;
    const load = vi.fn(() => new Promise<THREE.Texture>((r) => { resolveLoad = r; }));
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    const p = pass({ textureSlots: ['materials/a.tex'] });
    const plan = buildEffectPlan([[p]], { baseWidth: 16, baseHeight: 16 });
    runner.setPlan(plan, [[p]], 'w1');
    const update = runner.update(0, new THREE.Texture());
    runner.dispose();
    resolveLoad(new THREE.Texture());
    await expect(update).resolves.toBeNull();
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it('dispose 后晚到的纹理 resolve → 释放该纹理且不留在缓存（无主纹理收口）', async () => {
    let resolveLoad!: (t: THREE.Texture) => void;
    const load = vi.fn(() => new Promise<THREE.Texture>((r) => { resolveLoad = r; }));
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16, { load });
    const p = pass({ textureSlots: ['materials/a.tex'] });
    const plan = buildEffectPlan([[p]], { baseWidth: 16, baseHeight: 16 });
    runner.setPlan(plan, [[p]], 'w1');
    const update = runner.update(0, new THREE.Texture());
    runner.dispose();
    const late = new THREE.Texture();
    late.dispose = vi.fn();
    resolveLoad(late);
    await expect(update).resolves.toBeNull();
    expect(late.dispose).toHaveBeenCalledTimes(1);
    expect((runner as unknown as { textures: Map<string, unknown> }).textures.size).toBe(0);
  });

  it('dispose 幂等：重复调用早退、不重复释放、不抛错', () => {
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[pass()]], 'w1', { width: 16, height: 16 });
    runner.dispose();
    const rtA = (runner as unknown as { rtA: THREE.WebGLRenderTarget }).rtA;
    const spy = vi.spyOn(rtA, 'dispose');
    expect(() => runner.dispose()).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('dispose 后再 update → 立即 null，不抛错、不渲染', async () => {
    const { renderer } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[pass()]], 'w1', { width: 16, height: 16 });
    runner.dispose();
    await expect(runner.update(0, new THREE.Texture())).resolves.toBeNull();
    expect(renderer.render).not.toHaveBeenCalled();
  });
});

describe('EffectRunner 空槽绑定（update 真绑到 uniform：空槽常量纹理不被覆盖成 null）', () => {
  it('clouds 型 pass（textures 长 2、声明到 g_Texture2）：g_Texture2 = 空槽黑纹理，g_Texture1 仍无兜底', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    // textureSlots[1] 留 null：本用例不触发网络/纹理加载（专测空槽路径）
    const clouds: CompiledEffectPass = {
      vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
      fragSrc: 'uniform sampler2D g_Texture0; void main(){ gl_FragColor = vec4(1.0); }',
      rawVert: '', rawFrag: '', combos: { MASK: 0 }, uniforms: new Map(),
      textureSlots: [null, null],
      samplerModes: { g_Texture2: 'opacitymask' },
      samplerNames: ['g_Texture0', 'g_Texture1', 'g_Texture2'],
      blendMode: 'normal', target: null, bind: [], fboScale: {},
    };
    const input = new THREE.Texture();
    runner.setChains([[clouds]], '2454403969', { width: 16, height: 16 });
    await runner.update(0, input);

    const mat = mats[mats.length - 1]; // 探针渲染与 pass 渲染是同一材质实例
    expect(mat).toBeTruthy();
    // 空槽（textures 数组没给到的 g_Texture2）→ mode 决定的常量纹理，**不是** null
    expect(mat.uniforms['g_Texture2'].value).toBe(resolveEmptySlotTexture('opacitymask'));
    // 维度正确的分辨率 uniform 也建出来了（否则 .z/.x 会 0/0 → NaN UV）
    expect(mat.uniforms['g_Texture2Resolution']).toBeTruthy();
    // 无 mode 的未提供槽维持既有行为（null），不由空槽逻辑接管
    expect(mat.uniforms['g_Texture1'].value).toBeNull();
    // g_Texture0 = 链输入（update 末尾覆写，未被空槽逻辑影响）
    expect(mat.uniforms['g_Texture0'].value).toBe(input);

    // 第二次 update：仍是同一实例（缓存），且没有被 slotTex 的 `?? null` 覆盖回 null
    await runner.update(1, input);
    expect(mats[mats.length - 1].uniforms['g_Texture2'].value).toBe(resolveEmptySlotTexture('opacitymask'));
    runner.dispose();
  });

  it('flowmask 型空槽（shake 的 g_Texture1 未提供）→ 中灰而非 three 的 1×1 全 0', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    const shake: CompiledEffectPass = {
      vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
      fragSrc: 'uniform sampler2D g_Texture0; void main(){ gl_FragColor = vec4(1.0); }',
      rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(),
      textureSlots: [null],
      samplerModes: { g_Texture1: 'flowmask' },
      samplerNames: ['g_Texture0', 'g_Texture1'],
      blendMode: 'normal', target: null, bind: [], fboScale: {},
    };
    runner.setChains([[shake]], '3743126786', { width: 16, height: 16 });
    await runner.update(0, new THREE.Texture());
    const mat = mats[mats.length - 1];
    expect(mat.uniforms['g_Texture1'].value).toBe(resolveEmptySlotTexture('flowmask'));
    expect(Array.from((mat.uniforms['g_Texture1'].value as THREE.DataTexture).image.data as Uint8Array))
      .toEqual([127, 127, 0, 255]);
    runner.dispose();
  });
});

// 回归（壁纸 2937346640 id=44 godrays_combine 近黑）：**预建槽 = three 能上传的唯一机会**。
// three 0.170 的 uniformsList（program seq × material.uniforms）只在**换 program 时重算**，
// 而 getMaterial 的 1×1 探针渲染必然先触发一次 ⇒ 探针之后由 bindSlot 现场补建的槽永不上传。
describe('EffectRunner 槽预建范围（godrays_combine：无 mode 的 g_Texture1 也必须预建）', () => {
  it('声明 g_Texture0/1（全 hidden、textures 为空）→ 两个槽都进 material.uniforms', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    const combine: CompiledEffectPass = {
      vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
      fragSrc: 'uniform sampler2D g_Texture0;\nuniform sampler2D g_Texture1;\n'
        + 'void main(){ gl_FragColor = vec4(1.0); }',
      rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(),
      textureSlots: [],
      samplerModes: {}, // 三个 sampler 全无 mode 注解（真实 godrays_combine.frag）
      samplerNames: ['g_Texture0', 'g_Texture1'],
      blendMode: 'normal', target: null, bind: [], fboScale: {},
    };
    runner.setChains([[combine]], '2937346640', { width: 16, height: 16 });
    await runner.update(0, new THREE.Texture());

    const mat = mats[mats.length - 1]; // 探针渲染与 pass 渲染是同一材质实例
    expect(Object.keys(mat.uniforms)).toContain('g_Texture1');
    // 无 mode 的未提供槽：预置值仍是 null（空槽兜底语义不变，只补一条 uniform 条目）
    expect(mat.uniforms['g_Texture1'].value).toBeNull();
    // 分辨率 uniform 同样铺到声明下标（否则 .z/.x 会 0/0 → NaN UV）
    expect(mat.uniforms['g_Texture1Resolution']).toBeTruthy();
    runner.dispose();
  });
});

// ===== T1.1 输入/输出参数化：update 的 input 可接受任意纹理、setChains 可指定对象 RT 尺寸。
// WebGL 渲染路径无法在 node 跑，抽出以下纯函数（node 可测）断言决策逻辑。=====

describe('resolveInputTexture（输入归一：RT → .texture，Texture 透传）', () => {
  it('WebGLRenderTarget 输入 → 取其 .texture（场景 RT 兼容）', () => {
    const rt = new THREE.WebGLRenderTarget(64, 64);
    expect(resolveInputTexture(rt)).toBe(rt.texture);
    rt.dispose();
  });
  it('Texture 输入 → 原样透传（对象 RT 纹理 / 任意纹理）', () => {
    const tex = new THREE.Texture();
    expect(resolveInputTexture(tex)).toBe(tex);
    tex.dispose();
  });
});

describe('pickWriteTarget（ping-pong 写端选择：上一写端的对端；首 pass → rtA）', () => {
  it('无上一写端（首 pass 读输入纹理，非 runner RT）→ rtA', () => {
    const rtA = new THREE.WebGLRenderTarget(8, 8);
    const rtB = new THREE.WebGLRenderTarget(8, 8);
    expect(pickWriteTarget(null, rtA, rtB)).toBe(rtA);
    rtA.dispose(); rtB.dispose();
  });
  it('上一写端 rtA → rtB', () => {
    const rtA = new THREE.WebGLRenderTarget(8, 8);
    const rtB = new THREE.WebGLRenderTarget(8, 8);
    expect(pickWriteTarget(rtA, rtA, rtB)).toBe(rtB);
    rtA.dispose(); rtB.dispose();
  });
  it('上一写端 rtB → rtA', () => {
    const rtA = new THREE.WebGLRenderTarget(8, 8);
    const rtB = new THREE.WebGLRenderTarget(8, 8);
    expect(pickWriteTarget(rtB, rtA, rtB)).toBe(rtA);
    rtA.dispose(); rtB.dispose();
  });
  it('连续交替 null → rtA → rtB → rtA（与旧实现 read===rtB?rtA:rtB 等价）', () => {
    const rtA = new THREE.WebGLRenderTarget(8, 8);
    const rtB = new THREE.WebGLRenderTarget(8, 8);
    let prev: THREE.WebGLRenderTarget | null = null;
    const seq: THREE.WebGLRenderTarget[] = [];
    for (let i = 0; i < 3; i++) {
      prev = pickWriteTarget(prev, rtA, rtB);
      seq.push(prev);
    }
    expect(seq).toEqual([rtA, rtB, rtA]);
    rtA.dispose(); rtB.dispose();
  });
});

describe('resolveTargetSize（setChains opts 尺寸决策：显式覆盖、缺省保持当前）', () => {
  it('无 opts → 保持当前尺寸（向后兼容，场景级调用）', () => {
    expect(resolveTargetSize({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
  });
  it('仅 width → 覆盖宽度、保持高度', () => {
    expect(resolveTargetSize({ width: 1920, height: 1080 }, { width: 512 })).toEqual({ width: 512, height: 1080 });
  });
  it('仅 height → 覆盖高度、保持宽度', () => {
    expect(resolveTargetSize({ width: 1920, height: 1080 }, { height: 512 })).toEqual({ width: 1920, height: 512 });
  });
  it('width + height → 全部覆盖（对象级 RT 尺寸）', () => {
    expect(resolveTargetSize({ width: 1920, height: 1080 }, { width: 256, height: 128 })).toEqual({ width: 256, height: 128 });
  });
});

describe('g_TextureNResolution 口径（四分量同值 ⇒ 遮罩 UV 缩放为 1）', () => {
  it('RT / 无 fxRes 的纹理回退为 (w, h, w, h)', () => {
    expect(resolveTextureResolution4({ image: { width: 4096, height: 1966 } }, 1, 1))
      .toEqual({ x: 4096, y: 1966, z: 4096, w: 1966 });
  });

  it('带 fxRes 的纹理按四分量返回，且 .z/.x 与 .w/.y 恒为 1', () => {
    const t = resolveTextureResolution4(
      { image: { width: 2500, height: 1200 }, userData: { fxRes: [2500, 1200, 2500, 1200] } }, 1, 1);
    expect(t).toEqual({ x: 2500, y: 1200, z: 2500, w: 1200 });
    expect(t.z / t.x).toBe(1);
    expect(t.w / t.y).toBe(1);
  });

  it('旧口径（.zw = 分配尺寸）会被同一判据判红（判别力自证）', () => {
    const old = resolveTextureResolution4(
      { image: { width: 2500, height: 1200 }, userData: { fxRes: [2500, 1200, 4096, 2048] } }, 1, 1);
    expect(old.z / old.x).toBeCloseTo(1.6384, 3);
  });
});

// ===== T3.2 音频频谱注入：频谱字节（0-255）→ uniform 浮点（0-1）的纯逻辑。
// EffectRunner 每帧用该函数把 analyser 的 freqData 写入 g_AudioSpectrum* 数组；
// uniform 长度按 combo RESOLUTION（16/32/64），与 64 bin 频谱的映射规则在此钉死。=====

describe('fillAudioSpectrumUniform（频谱字节 → uniform 浮点：0-255 归一化 0-1，越界补零）', () => {
  it('字节 0-255 → 0-1 浮点（255 → 1，128 → 128/255）', () => {
    const dest = new Array(3).fill(0);
    fillAudioSpectrumUniform(dest, new Uint8Array([0, 128, 255]));
    expect(dest).toEqual([0, 128 / 255, 1]);
  });
  it('uniform 长度大于频谱 bin 数 → 越界补零（无分析器时长度的全零语义延续）', () => {
    const dest = new Array(5).fill(-1);
    fillAudioSpectrumUniform(dest, new Uint8Array([255, 255]));
    expect(dest).toEqual([1, 1, 0, 0, 0]);
  });
  it('uniform 长度小于频谱 bin 数（RESOLUTION < 64）→ 只取前 N 个 bin', () => {
    const dest = new Array(2).fill(0);
    fillAudioSpectrumUniform(dest, new Uint8Array([10, 20, 30, 40]));
    expect(dest).toEqual([10 / 255, 20 / 255]);
  });
});

// ===== F3：编译失败的 pass 必须被缓存（同一 key 第二次不再重建材质 / 不再探针渲染）。
// EffectRunner 在 node 下**可以**实例化：构造器只建 2 张 WebGLRenderTarget（纯 JS），
// 真正碰 WebGL 的只有探针渲染 `renderer.render(...)`。故注入一个最小 mock renderer：
//   - `debug.onShaderError` 在探针渲染时被唤起（模拟 three 的编译失败**只通知、不抛异常**）；
//   - `render` / `setRenderTarget` 记调用次数 —— 编译失败时每个 pass 恰好 1 次探针渲染，
//     缓存生效后第二次 update 应为 0 次。
// 「不再重建材质」用 `THREE.Material.prototype.dispose` 计数作为代理：失败分支必定 dispose
// 刚构造的材质，第二次若不再走构造-失败路径，就不会有第 2 次 dispose。=====

function failingPass(over: Partial<CompiledEffectPass> = {}): CompiledEffectPass {
  return {
    vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
    fragSrc: 'void main(){ gl_FragColor = vec4(1.0); }',
    rawVert: '', rawFrag: 'uniform sampler2D g_Texture0;',
    combos: {}, uniforms: new Map(), textureSlots: [], samplerModes: {}, samplerNames: [], blendMode: 'normal',
    target: null, bind: [], fboScale: {},
    ...over,
  };
}

/** 最小 mock renderer：探针渲染时触发 onShaderError（= 编译失败），并记录渲染/绑定次数。 */
function createFailRenderer() {
  const fakeGl = { getShaderInfoLog: () => "0:254: '==' wrong operand types" };
  const renderer = {
    debug: { onShaderError: null as null | ((...a: unknown[]) => void) },
    setRenderTarget: vi.fn(),
    render: vi.fn(() => { renderer.debug.onShaderError?.(fakeGl, {}, {}, {}); }),
  };
  return renderer;
}

// 回归（AGENT.md §5.22）：效果 pass 渲染进 ping-pong RT 必须透明清屏（alpha=0），
// 否则效果把 alpha 降下去处会变成不透明黑块贴回主场景。
describe('EffectRunner RT 清屏 alpha（黑块根因回归）', () => {
  function createAlphaRenderer(initialAlpha = 1) {
    let alpha = initialAlpha;
    const at = (t: string) => ({ t, alpha });
    const events: Array<{ t: string; alpha: number }> = [];
    const renderer = {
      debug: { onShaderError: null as null | ((...a: unknown[]) => void) },
      setRenderTarget: vi.fn(),
      render: vi.fn(() => { events.push(at('render')); }),
      getClearAlpha: vi.fn(() => alpha),
      setClearAlpha: vi.fn((v: number) => { alpha = v; }),
      _alpha: () => alpha,
      _events: events,
    };
    return renderer;
  }

  it('pass 渲染时清屏 alpha=0，渲染后恢复原值（1）', async () => {
    const renderer = createAlphaRenderer(1);
    const runner = new EffectRunner(renderer as never, 16, 16);
    const pass = failingPassFree('normal');
    runner.setChains([[pass]], '2911105183', { width: 16, height: 16 });
    await runner.update(0, new THREE.Texture());
    // 第 1 次 render = 1×1 编译探针，第 2 次 = 真正写 ping-pong RT 的 pass 渲染
    expect(renderer._events.length).toBe(2);
    expect(renderer._events.every((e) => e.alpha === 0)).toBe(true);
    expect(renderer._alpha()).toBe(1); // 渲染后已恢复，主场景 → 画布语义不变
    runner.dispose();
  });
});

function failingPassFree(blend: string): CompiledEffectPass {
  return {
    vertSrc: 'void main(){ gl_Position = vec4(position, 1.0); }',
    fragSrc: 'uniform sampler2D g_Texture0; void main(){ gl_FragColor = vec4(1.0); }',
    rawVert: '', rawFrag: '', combos: {}, uniforms: new Map(), textureSlots: [],
    samplerModes: {}, samplerNames: [], blendMode: blend, target: null, bind: [], fboScale: {},
  };
}

describe('EffectRunner 编译失败缓存（F3）', () => {  it('同一 key 第二次 update 不再重建材质 / 不再探针渲染；setChains 后重新尝试', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const disposeSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
    const renderer = createFailRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    const input = new THREE.Texture();
    // textureSlots 留空：本用例不触发纹理槽异步加载（那会走 fetch/tex-loader，与本用例无关）。
    runner.setChains([[failingPass({ target: '_rt_blur' })]], '2911105183', { width: 16, height: 16 });

    await runner.update(0, input);
    // 第一次：1 次探针渲染（失败后 pass 被跳过，不提交任何帧渲染）+ 1 次材质释放。
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    // 告警一次，且文案可辨识（含壁纸 id 与具名 RT / 纹理槽标识），错误详情是字符串
    // （原先 handler 内传对象 → 日志里显示 `Object Object`）。
    const afterFirst = warn.mock.calls.map((c) => c.map((x) => String(x)).join(' ')).join('\n');
    expect(afterFirst).toContain('效果 pass 编译失败，跳过');
    expect(afterFirst).toContain('壁纸 2911105183');
    expect(afterFirst).toContain('_rt_blur');
    expect(afterFirst).toContain('0:254');
    expect(afterFirst).not.toContain('[object Object]');

    await runner.update(1, input);
    await runner.update(2, input);
    // 失败已缓存：后两帧 0 次渲染（不重建材质、不探针渲染），也不再新增告警。
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('效果 pass 编译失败')).length).toBe(1);

    // setChains（换壁纸 / 重挂链）清空失败缓存 → 重新尝试一次（链变了可能就能编译了）。
    runner.setChains([[failingPass({ target: '_rt_blur' })]], '2911105183', { width: 16, height: 16 });
    await runner.update(3, input);
    expect(renderer.render).toHaveBeenCalledTimes(2);

    disposeSpy.mockRestore();
    warn.mockRestore();
    runner.dispose();
  });

  it('describeEffectPass：pass 下标 + 壁纸 id + 具名 RT / 纹理槽 / 混合模式（可辨识，非 `Object Object`）', () => {
    const label = describeEffectPass(
      failingPass({ target: '_rt_a', textureSlots: ['effects/refractnormal'], blendMode: 'add' }),
      '1',
      '2911105183',
    );
    expect(label).toContain('pass 1');
    expect(label).toContain('壁纸 2911105183');
    expect(label).toContain('target=_rt_a');
    expect(label).toContain('effects/refractnormal');
    expect(label).toContain('blend=add');
  });
});

// ===== Task 4：具名 RT 池与生命周期（setPlan）。按计划的执行（update）是 Task 5 的事，
// 这里只覆盖建池、重挂释放、dispose 收口、旧路径不残留、超上限告警五条。=====

/** 读私有具名 RT 池（只作观测；执行器不导出它）。 */
function namedOf(runner: EffectRunner): Map<string, THREE.WebGLRenderTarget> {
  return (runner as unknown as { namedRt: Map<string, THREE.WebGLRenderTarget> }).namedRt;
}

describe('EffectRunner.setPlan（具名 RT 池与生命周期）', () => {
  it('按计划的 namedTargets 建池，尺寸 = 对象 RT ÷ scale', () => {
    const { renderer } = createBindRenderer();
    const fb = { _rt_Q1: 4, _rt_Q2: 2 };
    const chain = [pass({ target: '_rt_Q1', fboScale: fb }), pass({ target: '_rt_Q2', fboScale: fb })];
    const plan = buildEffectPlan([chain], { baseWidth: 64, baseHeight: 32 });
    const runner = new EffectRunner(renderer as never, 64, 32);
    runner.setPlan(plan, [chain], 'wp1', { width: 64, height: 32 });
    const named = namedOf(runner);
    expect([...named.keys()]).toEqual(['0:_rt_Q1', '0:_rt_Q2']);
    expect([named.get('0:_rt_Q1')!.width, named.get('0:_rt_Q1')!.height]).toEqual([16, 8]);
    expect([named.get('0:_rt_Q2')!.width, named.get('0:_rt_Q2')!.height]).toEqual([32, 16]);
    runner.dispose();
  });

  it('resize 重挂（setPlan 新尺寸）→ 旧具名 RT 被释放、按新基准重建', () => {
    const { renderer } = createBindRenderer();
    const chain = [pass({ target: '_rt_Q1', fboScale: { _rt_Q1: 4 } })];
    const runner = new EffectRunner(renderer as never, 64, 32);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 64, baseHeight: 32 }), [chain], 'wp1', { width: 64, height: 32 });
    const oldRt = namedOf(runner).get('0:_rt_Q1')!;
    const spy = vi.spyOn(oldRt, 'dispose');
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 128, baseHeight: 64 }), [chain], 'wp1', { width: 128, height: 64 });
    expect(spy).toHaveBeenCalled();
    expect(namedOf(runner).get('0:_rt_Q1')!.width).toBe(32);
    runner.dispose();
  });

  it('dispose → 具名 RT 全部释放、池清空', () => {
    const { renderer } = createBindRenderer();
    const chain = [pass({ target: '_rt_Q1' })];
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 16, baseHeight: 16 }), [chain], 'wp1', { width: 16, height: 16 });
    const rt = namedOf(runner).get('0:_rt_Q1')!;
    const spy = vi.spyOn(rt, 'dispose');
    runner.dispose();
    expect(spy).toHaveBeenCalled();
    expect(namedOf(runner).size).toBe(0);
  });

  it('链被 droppedChains 丢弃 → 不建该链的池，且按壁纸+链序号告警一次', () => {
    const { renderer } = createBindRenderer();
    const many = Array.from({ length: NAMED_RT_LIMIT + 1 }, (_, i) => pass({ target: `_rt_${i}` }));
    const plan = buildEffectPlan([many], { baseWidth: 16, baseHeight: 16 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setPlan(plan, [many], 'wp9', { width: 16, height: 16 });
    expect(namedOf(runner).size).toBe(0);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('wp9')).length).toBe(1);
    warn.mockRestore();
    runner.dispose();
  });

  it('setChains（旧场景级路径）不残留上一份计划的具名 RT', () => {
    const { renderer } = createBindRenderer();
    const chain = [pass({ target: '_rt_Q1' })];
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 16, baseHeight: 16 }), [chain], 'wp1', { width: 16, height: 16 });
    expect(namedOf(runner).size).toBe(1);
    runner.setChains([[pass()]], 'wp1');
    expect(namedOf(runner).size).toBe(0);
    runner.dispose();
  });
});

// ===== Task 5：按计划执行（具名 RT 写读 / bind 覆盖槽 / previous 序列）======
// 断言下标按「每次 pass 渲染」计数：`mats[i]` / `targets[i]` = 第 i 个 pass 的渲染。
// getMaterial 内部的 1×1 编译探针也走同一个 render 入口，故 helper 把它过滤掉（否则下标整体偏移）。
describe('EffectRunner 按计划执行（具名 RT 写读 / previous 序列 / 槽覆盖）', () => {
  // 记录每次渲染的写端（renderIntoRenderTarget 会先 setRenderTarget(rt)）
  function createPlanRenderer() {
    const mats: THREE.ShaderMaterial[] = [];
    const targets: Array<THREE.WebGLRenderTarget | null> = [];
    let current: THREE.WebGLRenderTarget | null = null;
    const isProbe = (rt: THREE.WebGLRenderTarget | null) => !!rt && rt.width === 1 && rt.height === 1;
    const renderer = {
      debug: { onShaderError: null as null | ((...a: unknown[]) => void) },
      setRenderTarget: vi.fn((rt: THREE.WebGLRenderTarget | null) => {
        current = rt;
        if (rt && !isProbe(rt)) targets.push(rt);
      }),
      render: vi.fn((scene: THREE.Scene) => {
        if (isProbe(current)) return;
        const mesh = scene.children[0] as THREE.Mesh;
        mats.push(mesh.material as THREE.ShaderMaterial);
      }),
    };
    return { renderer, mats, targets };
  }

  it('blurprecise 形态：p0 写具名 RT、p1 的 g_Texture0 = 该 RT、g_Texture1 = previous(=输入)', async () => {
    const { renderer, mats, targets } = createPlanRenderer();
    const fb = { _rt_FullCompoBuffer1: 1 };
    const chain = [
      pass({ target: '_rt_FullCompoBuffer1', fboScale: fb }),
      pass({ bind: [{ index: 0, name: '_rt_FullCompoBuffer1' }, { index: 1, name: 'previous' }], fboScale: fb }),
    ];
    const runner = new EffectRunner(renderer as never, 32, 16);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 32, baseHeight: 16 }), [chain], 'wp', { width: 32, height: 16 });
    const input = new THREE.Texture();
    await runner.update(0, input);

    const namedRt = namedOf(runner).get('0:_rt_FullCompoBuffer1')!;
    // p0 写到具名 RT（尺寸 32×16），p1 写到 ping-pong RT（不是具名 RT）
    expect(targets[0]).toBe(namedRt);
    expect(targets[1]).not.toBe(namedRt);
    // p1 的 g_Texture0 = 具名 RT 纹理、g_Texture1 = 对象 RT 输入（previous 落在序列起点输入）
    const p1 = mats[1];
    expect(p1.uniforms.g_Texture0.value).toBe(namedRt.texture);
    expect(p1.uniforms.g_Texture1.value).toBe(input);
    // 输出 = p1 的输出（ping-pong RT 纹理）
    expect(runner.lastOutput()).toBe(targets[1]!.texture);
    runner.dispose();
  });

  // A3：WE 内置 g_TexelSize 未绑时保持 binder 默认 [0,0] ⇒ blur_gaussian 等效果采样偏移恒 0、效果失效。
  it('g_TexelSize 绑当前 pass 输出尺寸倒数（不是 binder 默认 [0,0]）', async () => {
    const { renderer, mats } = createPlanRenderer();
    const chain = [pass({ uniforms: new Map([['g_TexelSize', [0, 0]]]) })];
    const runner = new EffectRunner(renderer as never, 32, 16);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 32, baseHeight: 16 }), [chain], 'wp', { width: 32, height: 16 });
    await runner.update(0, new THREE.Texture());
    expect(mats[0].uniforms.g_TexelSize.value).toEqual([1 / 32, 1 / 16]);
    runner.dispose();
  });

  // WE 效果链内置投影矩阵（无 material 注解）：不预建时 three 不上传、GL 默认全 0，
  // depthparallax.vert 的 CAST3X3(0) 会让 normalize(0) 得 NaN，整层输出 NaN。
  // dsh 的全屏 quad 顶点就是画布 NDC，单位阵与桌面 1:1 层一致（webwallgl 同口径）。
  it('无注解的效果投影矩阵 uniform 预建单位阵（depthparallax 依赖）', async () => {
    const { renderer, mats } = createPlanRenderer();
    const vertSrc = 'uniform mat4 g_EffectTextureProjectionMatrix;\nuniform mat4 g_EffectTextureProjectionMatrixInverse;\nvoid main() { gl_Position = vec4(0.0); }';
    const chain = [pass({ vertSrc, fragSrc: 'void main() { gl_FragColor = vec4(1.0); }' })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    await runner.update(0, new THREE.Texture());
    const m = mats[0];
    const ident = new THREE.Matrix4().elements;
    expect((m.uniforms.g_EffectTextureProjectionMatrix?.value as THREE.Matrix4 | undefined)?.elements).toEqual(ident);
    expect((m.uniforms.g_EffectTextureProjectionMatrixInverse?.value as THREE.Matrix4 | undefined)?.elements).toEqual(ident);
    runner.dispose();
  });

  it('未声明效果投影矩阵的 pass 不凭空创建 uniform', async () => {
    const { renderer, mats } = createPlanRenderer();
    const chain = [pass({ fragSrc: 'void main() { gl_FragColor = vec4(1.0); }' })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    await runner.update(0, new THREE.Texture());
    expect(mats[0].uniforms.g_EffectTextureProjectionMatrix).toBeUndefined();
    expect(mats[0].uniforms.g_EffectTextureProjectionMatrixInverse).toBeUndefined();
    runner.dispose();
  });

  // 对象效果链的 g_EffectModelViewProjectionMatrix（godrays 的 v_ScreenCoord 采样 `_rt_FullFrameBuffer` 用）：
  // 无 material 注解 ⇒ 预建单位阵；注入对象窗口矩阵后每 pass 写入该值。
  it('g_EffectModelViewProjectionMatrix：预建单位阵，注入后每 pass 写入', async () => {
    const { renderer, mats } = createPlanRenderer();
    const vertSrc = 'uniform mat4 g_EffectModelViewProjectionMatrix;\nvoid main() { gl_Position = vec4(0.0); }';
    const chain = [pass({ vertSrc, fragSrc: 'void main() { gl_FragColor = vec4(1.0); }' })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    await runner.update(0, new THREE.Texture());
    const uniform = mats[0].uniforms.g_EffectModelViewProjectionMatrix;
    expect((uniform.value as THREE.Matrix4).elements).toEqual(new THREE.Matrix4().elements);
    const injected = new THREE.Matrix4().makeTranslation(0.5, -0.25, 0);
    runner.setEffectScreenMatrix(injected);
    await runner.update(1, new THREE.Texture());
    expect(uniform.value).toBe(injected);
    runner.dispose();
  });

  it('blur 形态：bind[0] 指向刚写的具名 RT，bind[2]=previous 拿到原始输入（不是上一 pass 输出）', async () => {
    const { renderer, mats } = createPlanRenderer();
    const fb = { _rt_Q1: 4, _rt_Q2: 4 };
    const chain = [
      pass({ target: '_rt_Q1', fboScale: fb }),
      pass({ target: '_rt_Q2', fboScale: fb }),
      pass({ target: '_rt_Q1', fboScale: fb }),
      pass({ bind: [{ index: 0, name: '_rt_Q1' }, { index: 2, name: 'previous' }], fboScale: fb }),
    ];
    const runner = new EffectRunner(renderer as never, 32, 16);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 32, baseHeight: 16 }), [chain], 'wp', { width: 32, height: 16 });
    const input = new THREE.Texture();
    await runner.update(0, input);
    const combine = mats[3];
    expect(combine.uniforms.g_Texture0.value).toBe(namedOf(runner).get('0:_rt_Q1')!.texture);
    expect(combine.uniforms.g_Texture2.value).toBe(input); // previous = 序列起点输入
    runner.dispose();
  });

  // Ruling 34：`previous` 不在 target 序列内（该 pass 之前没有任何写具名 RT 的 pass）⇒ 该槽保持
  // 默认（textures[1]）而不是 readTex；lwe 会回落到「当前内容提供者」，差异必须可诊断。
  it('previous 落在 target 序列外 → 该槽保持默认并告警一次（第二帧不重复）', async () => {
    const { renderer, mats } = createPlanRenderer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const slotTex = new THREE.Texture();
    const chain = [pass({ bind: [{ index: 1, name: 'previous' }], textureSlots: [null, 'masks/x'] })];
    const runner = new EffectRunner(renderer as never, 8, 8, { load: async () => slotTex });
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    const input = new THREE.Texture();
    await runner.update(0, input);
    // ① 槽 1 保持默认（textures[1] 的解析结果），不是序列起点输入 readTex
    expect(mats[0].uniforms.g_Texture1.value).toBe(slotTex);
    expect(mats[0].uniforms.g_Texture1.value).not.toBe(input);
    expect(mats[0].uniforms.g_Texture0.value).toBe(input); // slot 0 仍是当前内容提供者
    // ② 一条可辨识告警（壁纸 id / pass 键 / 槽位），第二帧不重复
    const hits = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('previous 不在 target 序列内'));
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain('壁纸 wp');
    expect(hits[0]).toContain('g_Texture1');
    await runner.update(1, input);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('previous 不在 target 序列内')).length).toBe(1);
    warn.mockRestore();
    runner.dispose();
  });

  it('bind 覆盖 textures：被 bind 覆写的槽用 bind 的源，未被覆写的槽保持 textures 解析结果', async () => {
    const { renderer, mats } = createPlanRenderer();
    const slotTex = new THREE.Texture();
    const chain = [
      pass({ target: '_rt_H' }),
      pass({
        bind: [{ index: 1, name: 'previous' }],
        textureSlots: [null, 'util/white'],
      }),
    ];
    const runner = new EffectRunner(renderer as never, 8, 8, {
      load: async () => slotTex,
    });
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    const input = new THREE.Texture();
    await runner.update(0, input);
    const p1 = mats[1];
    expect(p1.uniforms.g_Texture1.value).toBe(input);   // bind[1]=previous 覆写了 textures[1]
    expect(p1.uniforms.g_Texture0.value).toBe(namedOf(runner).get('0:_rt_H')!.texture);
    runner.dispose();
  });

  it('写具名 RT 的 pass 编译失败 → 整条计划放弃、lastOutput() 为 null（不采样半成品）', async () => {
    const { renderer } = createPlanRenderer();
    // 让探针渲染触发 onShaderError ⇒ getMaterial 判定编译失败
    renderer.render = vi.fn((scene: THREE.Scene) => {
      const cb = renderer.debug.onShaderError as null | ((...a: unknown[]) => void);
      if (cb) cb({ getShaderInfoLog: () => 'boom' } as never, {}, {}, {});
      void scene;
    });
    const chain = [pass({ target: '_rt_F' }), pass({ bind: [{ index: 0, name: '_rt_F' }] })];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    const out = await runner.update(0, new THREE.Texture());
    expect(out).toBeNull();
    expect(runner.lastOutput()).toBeNull();
    warn.mockRestore();
    runner.dispose();
  });

  it('无 plan（setChains 旧路径）→ 走线性 ping-pong，末输出非 null（零回归）', async () => {
    const { renderer } = createPlanRenderer();
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setChains([[pass()]], 'wp');
    const out = await runner.update(0, new THREE.Texture());
    expect(out).not.toBeNull();
    runner.dispose();
  });

  // Ruling 12：`textures` 里的全局运行时 RT（`_rt_*` 且不在本链具名 RT 表内，如 2597392171 的
  // _rt_FullFrameBuffer）不解析 —— 绑白等于凭空造内容，比留空更容易画错。
  it('textures 里的全局运行时 RT 不被解析成白纹：槽留空 + 可辨识告警一次', async () => {
    const { renderer, mats } = createPlanRenderer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chain = [pass({ target: '_rt_FullCompoBuffer1', textureSlots: [null, '_rt_FullFrameBuffer'] })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    await runner.update(0, new THREE.Texture());
    // 未拦截时这里是 resolveBuiltinTexture('_rt_*') 的 1×1 白纹
    expect(mats[0].uniforms.g_Texture1.value).toBeNull();
    const hits = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('_rt_FullFrameBuffer'));
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain('壁纸 wp');   // 可辨识：壁纸 id / 槽位 / 名字
    expect(hits[0]).toContain('g_Texture1');
    await runner.update(1, new THREE.Texture()); // 第二帧不重复告警
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('_rt_FullFrameBuffer')).length).toBe(1);
    warn.mockRestore();
    runner.dispose();
  });

  // Task 5（2597392171 obj#50 godrays_combine 的 `textures[2] = "_rt_FullFrameBuffer"`，
  // COPYBG=1 → `mix(bg.rgb, albedo.rgb, albedo.a)`）：段边界快照必须绑到该槽。
  it('godrays 的 g_Texture2（_rt_FullFrameBuffer）绑本帧快照；无快照仍留空 + 一次性告警', async () => {
    const { renderer, mats } = createPlanRenderer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // 最小 fixture：pass[0] 写光线 RT，pass[1]（godrays_combine）纹理槽 2 采样整帧背景。
    const combine = pass({
      target: '_rt_FullCompoBuffer1',
      textureSlots: [null, null, '_rt_FullFrameBuffer'],
      samplerNames: ['g_Texture0', 'g_Texture1', 'g_Texture2'],
    });
    const chain = [pass({ target: '_rt_Godrays1' }), combine];
    const runner = new EffectRunner(renderer as never, 32, 16);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 32, baseHeight: 16 }), [chain], '2597392171', { width: 32, height: 16 });
    const input = new THREE.Texture();
    const snapshot = new THREE.Texture();
    await runner.update(0, input, snapshot);
    expect(mats.at(-1)!.uniforms.g_Texture2.value).toBe(snapshot);
    // 快照不可用（段渲染未激活）→ 维持既有拦截：槽留空 + 可辨识告警一次，绝不绑 1×1 白
    await runner.update(1, input, null);
    expect(mats.at(-1)!.uniforms.g_Texture2.value).toBeNull();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('_rt_FullFrameBuffer')).length).toBe(1);
    warn.mockRestore();
    runner.dispose();
  });

  // 零回归：帧快照只认 `_rt_FullFrameBuffer` 这一个名字，其余表外 `_rt_*` 槽行为逐字不变。
  it('传了 frameTexture，不引用 _rt_FullFrameBuffer 的链仍逐字不变', async () => {
    const { renderer, mats } = createPlanRenderer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chain = [pass({ target: '_rt_H', textureSlots: [null, '_rt_imageLayerComposite_1_b'] })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    const input = new THREE.Texture();
    await runner.update(0, input, new THREE.Texture());
    expect(mats[0].uniforms.g_Texture1.value).toBeNull();  // 表外 `_rt_*`：仍是留空
    expect(mats[0].uniforms.g_Texture0.value).toBe(input); // 快照没有漫到槽 0
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('_rt_imageLayerComposite_1_b')).length).toBe(1);
    warn.mockRestore();
    runner.dispose();
  });

  // Ruling 18：`_rt_imageLayerComposite_*_a/_b` 这类表外 `_rt_*` 槽若同时被本 pass 的 bind 覆盖，
  // 实际用的是 bind 的源（真实库里 6 处均如此）⇒ 不得打「表外运行时 RT」的误导性告警。
  it('表外 _rt_* 槽同时被 bind 覆盖 → 不告警，且该槽绑到 bind 的源', async () => {
    const { renderer, mats } = createPlanRenderer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chain = [
      pass({ target: '_rt_H' }),
      pass({
        textureSlots: [null, '_rt_imageLayerComposite_1_b'],
        bind: [{ index: 1, name: 'previous' }],
      }),
    ];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    const input = new THREE.Texture();
    await runner.update(0, input);
    expect(mats[1].uniforms.g_Texture1.value).toBe(input); // bind 覆盖槽 = previous（序列起点输入）
    expect(warn.mock.calls.some((c) => String(c[0]).includes('_rt_imageLayerComposite_1_b'))).toBe(false);
    warn.mockRestore();
    runner.dispose();
  });

  // Ruling 5：`unresolvedBinds` 可能含空名（全库实测无此形态）——非空名按 pass 去重告警、空名静默。
  it('bind 里未解析的名字告警一次，空名 bind 不打噪声', async () => {
    const { renderer } = createPlanRenderer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chain = [pass({ target: '_rt_H', bind: [{ index: 2, name: '_rt_Missing' }, { index: 1, name: '' }] })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    await runner.update(0, new THREE.Texture());
    await runner.update(1, new THREE.Texture());
    const msgs = warn.mock.calls.map((c) => String(c[0]));
    expect(msgs.filter((m) => m.includes('_rt_Missing')).length).toBe(1);
    expect(msgs.filter((m) => m.includes('bind 引用的名字')).length).toBe(1); // 空名不产第二条
    warn.mockRestore();
    runner.dispose();
  });

  // Ruling 16：dispose 后计划作废，plannedPasses() 不得再走「有计划」分支。
  it('dispose → plan 作废（plannedPasses 退回退化分支）', () => {
    const { renderer } = createPlanRenderer();
    const chain = [pass({ target: '_rt_Q1' })];
    const runner = new EffectRunner(renderer as never, 8, 8);
    runner.setPlan(buildEffectPlan([chain], { baseWidth: 8, baseHeight: 8 }), [chain], 'wp', { width: 8, height: 8 });
    runner.dispose();
    expect((runner as unknown as { plan: unknown }).plan).toBeNull();
  });
});

// ===== v0.8.2 F18：效果 shader 全局 uniform（g_PointerPosition / g_ParallaxPosition）。
// 真实用法（3780477933 的 dot_matrix：`vec2 mouse = g_PointerPosition;`）是 vec2；
// 官方文档也只声明 vec2，vec4 按声明维度补零（不可把 4 分量压成 2 分量——three 上传会失败）。=====
describe('EffectRunner.setGlobalUniforms（全局 uniform 注入）', () => {
  /** 带全局 uniform 声明的 pass：uniforms 值与 binder 的输出同形（vec2/vec4 维度正确）。 */
  const globalPass = (uniforms: Record<string, number | number[]>): CompiledEffectPass =>
    failingPass({ uniforms: new Map(Object.entries(uniforms)) });

  /** 记录**每次 render 当刻**的全局 uniform（探针与正式 pass 是同一缓存的材质，只看最终值
   *  无法证明「建材质时就已注入」⇒ 必须在 render 调用当刻取值）。 */
  function createProbeAwareRenderer() {
    const atRender: Array<{ pointer?: unknown; parallax?: unknown }> = [];
    const renderer = {
      debug: { onShaderError: null as null | ((...a: unknown[]) => void) },
      setRenderTarget: vi.fn(),
      render: vi.fn((scene: THREE.Scene) => {
        const mesh = scene.children[0] as THREE.Mesh;
        const material = mesh.material as THREE.ShaderMaterial;
        atRender.push({
          pointer: material.uniforms.g_PointerPosition?.value,
          parallax: material.uniforms.g_ParallaxPosition?.value,
        });
      }),
    };
    return { renderer, atRender };
  }

  it('vec2：探针与 pass 渲染当刻都已是注入值', async () => {
    const { renderer, atRender } = createProbeAwareRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_PointerPosition: [0, 0], g_ParallaxPosition: [0, 0] })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ pointerPosition: [0.25, 0.75], parallaxPosition: [0.4, 0.6] });
    await runner.update(0, new THREE.Texture());
    // atRender = [1×1 探针渲染, 本帧 pass 渲染]
    expect(atRender).toEqual([
      { pointer: [0.25, 0.75], parallax: [0.4, 0.6] },
      { pointer: [0.25, 0.75], parallax: [0.4, 0.6] },
    ]);
    runner.dispose();
  });

  it('vec4 声明：保留 4 分量，xy = 注入值、zw 补零', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_PointerPosition: [0, 0, 0, 0], g_ParallaxPosition: [0, 0, 0, 0] })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ pointerPosition: [0.2, 0.8], parallaxPosition: [0.1, 0.9] });
    await runner.update(0, new THREE.Texture());
    expect(mats[1].uniforms.g_PointerPosition.value).toEqual([0.2, 0.8, 0, 0]);
    expect(mats[1].uniforms.g_ParallaxPosition.value).toEqual([0.1, 0.9, 0, 0]);
    runner.dispose();
  });

  it('非 2/4 维声明（vec3）→ 跳过、不改写（不猜语义）', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_PointerPosition: [0, 0, 0] })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ pointerPosition: [0.2, 0.8] });
    await runner.update(0, new THREE.Texture());
    expect(mats[1].uniforms.g_PointerPosition.value).toEqual([0, 0, 0]);
    runner.dispose();
  });

  it('非数组值（number）→ 跳过、不改写（不按 2 维猜测）', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    // 声明成 float / 其它非数组类型时 binder 的 value 是 number：旧实现按「非数组 = 2 维」补成数组，
    // 会把 float uniform 改写成 vec2（three 上传失败/数值错位）。
    runner.setChains([[globalPass({ g_PointerPosition: 0.5, g_ParallaxPosition: 1 })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ pointerPosition: [0.2, 0.8], parallaxPosition: [0.1, 0.9] });
    await runner.update(0, new THREE.Texture());
    expect(mats[1].uniforms.g_PointerPosition.value).toBe(0.5);
    expect(mats[1].uniforms.g_ParallaxPosition.value).toBe(1);
    runner.dispose();
  });

  it('逐帧更新：第二次 update 用新的全局值（不是只在建材质时写一次）', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_PointerPosition: [0, 0] })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ pointerPosition: [0.1, 0.2] });
    await runner.update(0, new THREE.Texture());
    expect(mats[mats.length - 1].uniforms.g_PointerPosition.value).toEqual([0.1, 0.2]);
    runner.setGlobalUniforms({ pointerPosition: [0.7, 0.9] });
    await runner.update(1, new THREE.Texture());
    expect(mats[mats.length - 1].uniforms.g_PointerPosition.value).toEqual([0.7, 0.9]);
    runner.dispose();
  });

  it('未声明该 uniform → 跳过、不报错、不凭空补建（缺失即不变）', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_Time: 0 })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ pointerPosition: [0.25, 0.75], parallaxPosition: [0.4, 0.6] });
    await expect(runner.update(0, new THREE.Texture())).resolves.not.toBeNull();
    expect(mats[1].uniforms.g_PointerPosition).toBeUndefined();
    expect(mats[1].uniforms.g_ParallaxPosition).toBeUndefined();
    runner.dispose();
  });

  it('未调用 setGlobalUniforms → 保留 binder 默认值（零回归：无注入即不变）', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_PointerPosition: [0, 0] })]], 'wp', { width: 16, height: 16 });
    await runner.update(0, new THREE.Texture());
    expect(mats[1].uniforms.g_PointerPosition.value).toEqual([0, 0]);
    runner.dispose();
  });

  it('分次注入：未提供的字段保持上一次的值（不互相清空）', async () => {
    const { renderer, mats } = createBindRenderer();
    const runner = new EffectRunner(renderer as never, 16, 16);
    runner.setChains([[globalPass({ g_PointerPosition: [0, 0], g_ParallaxPosition: [0, 0] })]], 'wp', { width: 16, height: 16 });
    runner.setGlobalUniforms({ parallaxPosition: [0.4, 0.6] });
    runner.setGlobalUniforms({ pointerPosition: [0.25, 0.75] });
    await runner.update(0, new THREE.Texture());
    expect(mats[1].uniforms.g_PointerPosition.value).toEqual([0.25, 0.75]);
    expect(mats[1].uniforms.g_ParallaxPosition.value).toEqual([0.4, 0.6]);
    runner.dispose();
  });
});
