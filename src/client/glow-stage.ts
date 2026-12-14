// 应用级 Glow（全屏后处理）：bright-pass → 三级降采样 box blur → composite 加法回叠。
// 语义来源是 WE 的应用级设置（general.user.postprocessing），不属于任何壁纸字段。
// 2026-11-17：bright-pass 改成 WE `assets/shaders/downsample_quarter_bloom.frag` 的口径
//（max 通道 + saturate，不除 (1-t)），composite 加软膝；公式与 glow-math.ts 逐式镜像。
// ⚠️ 颜色空间前提：threejs-player 强制 outputColorSpace = LinearSRGBColorSpace 且纹理未标 colorSpace
// ⇒ 全链路字节域恒等，base RT 的值与离线标定 threshold 的域一致；该前提若改变，threshold 须重标定。
import * as THREE from 'three';
import { SHOULDER_KNEE } from './glow-math.js';
import { renderIntoRenderTarget } from './rt-render.js';
import { SETTINGS_DEFAULTS } from '../shared/settings-spec.js';

export interface GlowOptions {
  threshold?: number;
  strength?: number;
}

/**
 * 缺省参数（2026-09-21 用户真机定档）。⚠️ 2026-11-17 起 bright-pass 改成 WE 口径：同阈值下的
 * 系数比旧口径小 (1-t) 倍 ⇒ 这组数在观感上比旧版本清淡（t=0.65 时约 1/2.86）。想要旧观感把
 * 强度调到 ≈1.0 即可（面板即时生效）。
 */
export const GLOW_DEFAULTS = { threshold: SETTINGS_DEFAULTS.glowThreshold, strength: SETTINGS_DEFAULTS.glowStrength } as const;

const THRESHOLD_MAX = 0.99; // 沿用 WE 的 [0, 0.999]：1 = 全部低于阈值（滑杆顶到底，无意义）
const STRENGTH_MAX = 4;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 参数归一：缺省 / NaN / 越界一律收敛到合法区间，绝不把非法值灌进 uniform。 */
export function normalizeGlowOptions(opts?: GlowOptions): Required<GlowOptions> {
  const t = Number(opts?.threshold);
  const s = Number(opts?.strength);
  return {
    threshold: Number.isFinite(t) ? clamp(t, 0, THRESHOLD_MAX) : GLOW_DEFAULTS.threshold,
    strength: Number.isFinite(s) ? clamp(s, 0, STRENGTH_MAX) : GLOW_DEFAULTS.strength,
  };
}

/** 三级降采样 RT 尺寸（L1 = 1/2、L2 = 1/4、L3 = 1/8），逐级取半且不小于 1px。 */
export function glowLevelSizes(width: number, height: number): Array<{ w: number; h: number }> {
  const out: Array<{ w: number; h: number }> = [];
  let w = Math.max(1, Math.floor(width));
  let h = Math.max(1, Math.floor(height));
  for (let i = 0; i < 3; i++) {
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
    out.push({ w, h });
  }
  return out;
}

export interface GlowStage {
  /**
   * 跑一遍 Glow 链。`preRendered`（段渲染）非空时**跳过自渲主场景**那一步，直接把它当 base RT 做
   * bright-pass（调用方已把主场景写进该 RT，且它就是画布缓冲尺寸的段目标）。
   * `outTarget`（两级串联）非空时 composite 写入该 RT（bloom → Glow）；缺省 null = 画布。
   */
  apply(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    preRendered?: THREE.WebGLRenderTarget | null,
    outTarget?: THREE.WebGLRenderTarget | null,
  ): void;
  resize(width: number, height: number): void;
  setOptions(opts: GlowOptions): void;
  dispose(): void;
}

// ── shader ────────────────────────────────────────────────────────────────────
// 不做颜色空间转换：链路字节域恒等（见文件头前提），直接按纹理值算。
const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// 仅供测试的源码契约（GLSL 在 node 里无法执行）：断言「公式与 glow-math.ts 同源、不是旧口径」。
export const BRIGHT_FRAG = `
uniform sampler2D tSrc;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb;
  // WE downsample_quarter_bloom：saturate(max(rgb) - threshold)；不除 (1 - t)、不用 luma 判阈值
  float k = clamp(max(max(c.r, c.g), c.b) - uThreshold, 0.0, 1.0);
  gl_FragColor = vec4(c * k, 1.0);
}
`;

// 固定 9 taps + uniform 步长（GLSL ES 1.00 要求循环边界为常量表达式；半径由 uStep 表达）
const BLUR_FRAG = `
uniform sampler2D tSrc;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 9; i++) {
    float o = float(i - 4);
    sum += texture2D(tSrc, vUv + uStep * o).rgb;
  }
  gl_FragColor = vec4(sum / 9.0, 1.0);
}
`;

const COPY_FRAG = `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0);
}
`;

// 软膝（镜像 glow-math.ts 的 shoulderCurve）：x ≤ knee 恒等，之上指数压向 1（C1 连续、不过冲）。
export const COMPOSITE_FRAG = `
uniform sampler2D tBase;
uniform sampler2D tL1;
uniform sampler2D tL2;
uniform sampler2D tL3;
uniform float uStrength;
uniform float uKnee;
varying vec2 vUv;
vec3 shoulder(vec3 x) {
  vec3 over = max(x - uKnee, vec3(0.0)) / (1.0 - uKnee);
  vec3 curve = uKnee + (1.0 - uKnee) * (1.0 - exp(-over));
  return mix(x, curve, step(vec3(uKnee), x));
}
void main() {
  vec3 base = texture2D(tBase, vUv).rgb;
  vec3 glow = (texture2D(tL1, vUv).rgb + texture2D(tL2, vUv).rgb + texture2D(tL3, vUv).rgb) / 3.0;
  // max(base, ...)：底图已经到白时保持 1.0（只压光晕新增的能量，不把 255 压成灰）
  vec3 summed = shoulder(base + glow * uStrength);
  gl_FragColor = vec4(clamp(max(base, summed), 0.0, 1.0), 1.0);
}
`;

/** 离线实验的 box blur 半径（像素）：L1 / L2 / L3 = 4 / 6 / 8。 */
const BLUR_RADII = [4, 6, 8];

function rtOptions(): THREE.RenderTargetOptions {
  return {
    type: THREE.HalfFloatType, // 浮点 RT：8 位在多次累加后会有 banding
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping, // RT 必须 CLAMP（§5.19）
    wrapT: THREE.ClampToEdgeWrapping,
  };
}

export function createGlowStage(
  width: number,
  height: number,
  opts?: GlowOptions,
): GlowStage | null {
  if (!(width > 0) || !(height > 0)) return null; // 非法视口 ⇒ 调用方回退直渲
  let options = normalizeGlowOptions(opts);

  // quad + 正交相机：所有 pass 都是全屏覆盖写
  const quadScene = new THREE.Scene();
  const quadCamera = new THREE.Camera();
  const geometry = new THREE.PlaneGeometry(2, 2);
  // 泛型写成 Material：同一个 quad 逐 pass 换 material（占位 MeshBasicMaterial 从不参与渲染）
  const placeholderMat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(geometry, placeholderMat);
  quadScene.add(mesh);

  const brightMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BRIGHT_FRAG, uniforms: { tSrc: { value: null }, uThreshold: { value: options.threshold } }, depthTest: false, depthWrite: false });
  const blurMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BLUR_FRAG, uniforms: { tSrc: { value: null }, uStep: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false });
  const copyMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COPY_FRAG, uniforms: { tSrc: { value: null } }, depthTest: false, depthWrite: false });
  const compositeMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COMPOSITE_FRAG, uniforms: { tBase: { value: null }, tL1: { value: null }, tL2: { value: null }, tL3: { value: null }, uStrength: { value: options.strength }, uKnee: { value: SHOULDER_KNEE } }, depthTest: false, depthWrite: false });

  let baseRT: THREE.WebGLRenderTarget | null = null;
  let levelRTs: THREE.WebGLRenderTarget[] = []; // [L1a, L1b, L2a, L2b, L3a, L3b]
  let levelSizes: Array<{ w: number; h: number }> = [];
  let glowFailed = false;
  let disposed = false;
  let baseRendered = false; // 本帧主场景是否已成功渲进 base RT（失败回退时决定「贴图」还是「直渲」）
  // three 在 shader 链接失败时只调 renderer.debug.onShaderError（不抛），故首帧 apply 期间临时挂钩子：
  // 抓到就置 glowFailed；首帧结束摘掉，避免误判其它材质的 shader 失败。
  // ⚠️ 钩子窗口只该覆盖**我们自己的 4 个材质** ⇒ 主场景 → base RT 那一次渲染放在装钩子**之前**。
  let hooked = false; // 当前是否挂着
  let hookSpent = false; // 首帧已挂过：glow program 那时就编译完，之后不再挂
  let hookedRenderer: THREE.WebGLRenderer | null = null;
  let prevOnShaderError: ((...a: unknown[]) => void) | undefined;
  type DebugCapable = { debug?: { onShaderError?: (...a: unknown[]) => void } };

  // three 的钩子只「通知」不带错误详情，且钩子在位时会跳过它自带的详细 console.error ⇒
  // 自己用 gl.getShaderInfoLog 取 GLSL 编译错误打进告警（范式同 effect-runner.ts）。
  function shaderErrorDetail(gl: unknown, program: unknown, vs: unknown, fs: unknown): string {
    const g = gl as {
      getShaderInfoLog?: (s: unknown) => string | null;
      getProgramInfoLog?: (p: unknown) => string | null;
    } | null;
    const take = (name: 'getShaderInfoLog' | 'getProgramInfoLog', x: unknown): string => {
      const fn = g?.[name];
      if (!x || typeof fn !== 'function') return '';
      try { return (fn.call(g, x) ?? '').trim(); } catch { return ''; }
    };
    return ([
      ['vertex', take('getShaderInfoLog', vs)],
      ['fragment', take('getShaderInfoLog', fs)],
      ['program', take('getProgramInfoLog', program)],
    ] as Array<[string, string]>).filter(([, text]) => text).map(([kind, text]) => `${kind}: ${text}`).join(' | ');
  }

  function installShaderErrorHook(r: THREE.WebGLRenderer): void {
    if (hooked || hookSpent) return;
    hookSpent = true;
    hooked = true;
    hookedRenderer = r;
    const dbg = (r as unknown as DebugCapable).debug;
    if (!dbg) return; // renderer 无 debug（mock / 老版本）⇒ 只剩 try/catch 兜底
    prevOnShaderError = dbg.onShaderError;
    dbg.onShaderError = (...args: unknown[]) => {
      glowFailed = true;
      const detail = shaderErrorDetail(args[0], args[1], args[2], args[3]);
      console.warn('[wallpaper-engine] 应用级 Glow 的 shader 编译/链接失败，已降级为直渲' + (detail ? `：${detail}` : ''));
      try { prevOnShaderError?.(...args); } catch { /* 原钩子抛错不影响降级 */ }
    };
  }

  function removeShaderErrorHook(): void {
    if (!hooked) return;
    const dbg = hookedRenderer ? (hookedRenderer as unknown as DebugCapable).debug : undefined;
    if (dbg) dbg.onShaderError = prevOnShaderError;
    hooked = false;
    hookedRenderer = null;
    prevOnShaderError = undefined;
  }

  const rtCount = () => (baseRT ? 1 : 0) + levelRTs.length;

  function buildTargets(w: number, h: number): void {
    disposeTargets();
    baseRT = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), rtOptions());
    levelSizes = glowLevelSizes(w, h);
    levelRTs = [];
    for (const s of levelSizes) {
      levelRTs.push(new THREE.WebGLRenderTarget(s.w, s.h, rtOptions()));
      levelRTs.push(new THREE.WebGLRenderTarget(s.w, s.h, rtOptions()));
    }
  }

  function disposeTargets(): void {
    baseRT?.dispose();
    baseRT = null;
    for (const rt of levelRTs) rt.dispose();
    levelRTs = [];
  }

  function runPass(r: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, dst: THREE.WebGLRenderTarget | null): void {
    mesh.material = mat;
    if (dst) renderIntoRenderTarget(r, dst, quadScene, quadCamera);
    else { r.setRenderTarget(null); r.render(quadScene, quadCamera); }
  }

  /** 一级：先水平后垂直各一次 9-tap box blur（ping-pong 回写 a）。 */
  function blurLevel(r: THREE.WebGLRenderer, idx: number, a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget): void {
    const radius = BLUR_RADII[idx];
    const size = levelSizes[idx];
    blurMat.uniforms.tSrc.value = a.texture;
    blurMat.uniforms.uStep.value.set(radius / 4 / size.w, 0);
    runPass(r, blurMat, b);
    blurMat.uniforms.tSrc.value = b.texture;
    blurMat.uniforms.uStep.value.set(0, radius / 4 / size.h);
    runPass(r, blurMat, a);
  }

  // 失败回退用：把已渲好的 base 贴到 dst（null = canvas，= 本帧的无 Glow 输出，且**不重复渲染主场景**）。
  // 两级串联（bloom）必须贴进 outTarget：下游 Glow 还要读它，只贴画布会让下游读到黑。贴图失败返回 false。
  function copyBaseTo(r: THREE.WebGLRenderer, base: THREE.Texture, dst: THREE.WebGLRenderTarget | null): boolean {
    try {
      copyMat.uniforms.tSrc.value = base;
      runPass(r, copyMat, dst);
      return true;
    } catch {
      return false;
    }
  }

  // 9 个 pass（主场景 → base RT 那一步在 apply 里、钩子之前做），顺序与离线实验的**链式**一致：
  // down → blur → 作为下一级输入。`base`：bright-pass 与 composite 采样的底图 —— 自渲时是 baseRT，
  // 段渲染时是调用方的 frameRT。`outTarget`：composite 的输出目标（null = 画布）。
  function renderGlowPasses(r: THREE.WebGLRenderer, base: THREE.Texture, outTarget: THREE.WebGLRenderTarget | null): void {
    const [l1a, l1b, l2a, l2b, l3a, l3b] = levelRTs;
    // 1) bright-pass（含降采样）：base → L1a
    brightMat.uniforms.tSrc.value = base;
    runPass(r, brightMat, l1a);
    // 2–3) L1 模糊
    blurLevel(r, 0, l1a, l1b);
    // 4) 降采样：**模糊后的** L1a → L2a
    copyMat.uniforms.tSrc.value = l1a.texture; runPass(r, copyMat, l2a);
    // 5–6) L2 模糊
    blurLevel(r, 1, l2a, l2b);
    // 7) 降采样：L2a → L3a
    copyMat.uniforms.tSrc.value = l2a.texture; runPass(r, copyMat, l3a);
    // 8) L3 模糊（H + V 两个 pass 计入上一步之后）
    blurLevel(r, 2, l3a, l3b);
    // 9) composite：base + 三级等权上采样累加 → canvas（两级串联时写 outTarget）
    compositeMat.uniforms.tBase.value = base;
    compositeMat.uniforms.tL1.value = l1a.texture;
    compositeMat.uniforms.tL2.value = l2a.texture;
    compositeMat.uniforms.tL3.value = l3a.texture;
    compositeMat.uniforms.uStrength.value = options.strength;
    runPass(r, compositeMat, outTarget ?? null);
  }

  buildTargets(width, height);

  return {
    apply(r, scene, camera, preRendered, outTarget) {
      if (disposed) return;
      if (glowFailed) {
        // 永久降级：两级串联时主场景仍须写进 outTarget（下游 Glow 读它），否则直渲画布。
        // outTarget 是后处理底图 ⇒ 保留清屏色（否则清屏 alpha 0 会把背景色乘成黑）。
        if (outTarget) renderIntoRenderTarget(r, outTarget, scene, camera, { preserveClearAlpha: true });
        else { r.setRenderTarget(null); r.render(scene, camera); }
        return;
      }
      // 段渲染已把主场景写进 preRendered（= 同一张画布尺寸 RT）⇒ 跳过自渲那一步；不传时保持原行为。
      const base = preRendered ?? baseRT!;
      try {
        // 1) 主场景 → base RT，保留清屏色（后处理底图；强制 alpha 0 会被 premultipliedAlpha 乘成黑）。
        //    在装钩子之前：钩子只盯我们自己的 4 个材质，否则场景材质 shader 失败会被误判成 Glow 失败。
        baseRendered = false;
        // 段渲染路径：内容已由调用方写进 preRendered ⇒ 不得再渲一次主场景（会双重绘制段内容）。
        if (!preRendered) renderIntoRenderTarget(r, baseRT!, scene, camera, { preserveClearAlpha: true });
        baseRendered = true; // 两条路径到这里 base 都已有**本帧**内容（preRendered 由调用方写入）
        installShaderErrorHook(r);
        renderGlowPasses(r, base.texture, outTarget ?? null);
      } catch (e) {
        // 绝不白屏：一次失败即永久降级为直渲（运行期异常 / pass 失败）
        glowFailed = true;
        console.warn('[wallpaper-engine] 应用级 Glow 失败，已降级为直渲：' + String((e as Error)?.message ?? e));
        // 本帧回退：base 里已是本帧内容 ⇒ 贴回 outTarget/画布即可。只有连 base 都没渲成
        //（baseRendered=false，内容不可信）才退回直渲。
        if (baseRendered && copyBaseTo(r, base.texture, outTarget ?? null)) return;
        r.setRenderTarget(null);
        r.render(scene, camera);
      } finally {
        removeShaderErrorHook(); // 只盯首帧：之后其它材质（场景效果链）的 shader 失败不算 Glow 的
      }
    },
    resize(w, h) {
      if (disposed) return;
      if (!(w > 0) || !(h > 0)) return; // 与创建期一致：非法尺寸不动 RT 池
      buildTargets(w, h);
    },
    setOptions(o) {
      options = normalizeGlowOptions(o);
      brightMat.uniforms.uThreshold.value = options.threshold;
      compositeMat.uniforms.uStrength.value = options.strength;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      removeShaderErrorHook();
      disposeTargets();
      geometry.dispose();
      placeholderMat.dispose();
      brightMat.dispose(); blurMat.dispose(); copyMat.dispose(); compositeMat.dispose();
    },
    // 仅供测试观测（不参与渲染语义）
    get rtCount() { return rtCount(); },
    get levelSizes() { return levelSizes; },
    get options() { return options; },
    get glowFailed() { return glowFailed; },
  } as GlowStage;
}
