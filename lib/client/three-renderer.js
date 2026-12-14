import { loadSceneToThree, resolvePixelRatio } from './threejs-player.js';
import { parseSceneJson, sceneJsonWithResolvedModulation } from './scene-json.js';
import { resolveWorldTransforms } from './scene-graph.js';
import { resolveImageAssets, fetchMdlBytes, resolveTexPath, resolveParticleMaterial } from './scene-assets.js';
// puppet（.mdl）→ three 网格/蒙皮：解析、网格装配与材质都在这里接线（SceneAssets.puppetMeshes）。
import { parseMdl } from './mdl-parser.js';
import { createPuppetMaterial, createPuppetMesh } from './puppet.js';
import { loadTexTexture } from './tex-loader.js';
import { defaultLoadWasm } from './wasm-loader.js';
import { fitIsolatedBudget, groupEffectsByObject, isolatedRtSize, objectRtSize, particleWorldSize, screenScalePx, sourcePixelsFromTexture, textWorldSize, utilWorldSize, } from './object-range.js';
import { ObjectEffectStage } from './object-effects.js';
import { createGlowStage } from './glow-stage.js';
import { createBloomStage } from './bloom-stage.js';
// 帧内快照：段渲染目标 + 消费者边界快照；按创建它的 renderer 复用，renderer 变化时换绑。
import { createFrameCapture } from './frame-capture.js';
import { readClientSettings, getUserPropertyValue } from './settings.js';
import { fetchWallpaperProperties } from './wallpaper-properties.js';
import { resolveEffectChain } from './shader/effect-chain.js';
import { createTextTexture, measureTextLayout, textLayerOffset, createClockDriver, createScriptDriver } from './text-object.js';
import { getTextScriptRuntime } from './text-script.js';
import { detectScriptPattern, detectVisualizerFamily, computePixelBarLayout, formatClockText } from './script-patterns.js';
import { computeEffectiveVisibility } from './visibility.js';
import { parseUserRef, propertyConditionMet, resolveSceneUserBindings } from './user-bindings.js';
import { createAudioAnalyzer, playWallpaperSound } from './audio-input.js';
import { startSystemAudioCapture } from './system-audio.js';
import { SceneScriptHost } from './scene-script-host.js';
import { applyLayerState } from './layer-state.js';
import { createTimelineRuntime } from './scene-timeline.js';
import { createMediaInput, sceneNeedsMedia, NEUTRAL_MEDIA_PALETTE } from './media-input.js';
import { createMediaOrchestration } from './media-orchestration.js';
import { paletteFromImage } from './media-palette.js';
import { createMediaThumbnailTextureSource } from './media-texture.js';
import { mediaCoverSwitches } from './media-cover.js';
import { DynamicMeshRegistry } from './dynamic-mesh.js';
import { createMeshMaterial, parseMeshMaterial } from './mesh-material.js';
import { createRenderHealthStore, isHardFailure } from './render-health.js';
// 指针输入（相机视差的宿主侧）：归一化 [0,1] + 幂等装/卸。
import { createPointerTracker } from './pointer-input.js';
import { effectPointerUniforms } from './parallax.js';
import { nowPlayingThumbnailUrl, sceneAssetUrl } from '../shared/routes.js';
import { SETTINGS_DEFAULTS } from '../shared/settings-spec.js';
// 去重告警（同一 key 只打印一次，防刷屏）。⚠️ 生命周期 = 当前壁纸：render() 开头清空一次，避免跨壁纸累积而漏报。
const warnedKeys = new Set();
function warnOnce(key, message) {
    if (warnedKeys.has(key))
        return;
    warnedKeys.add(key);
    console.warn(`[wallpaper-engine] ${message}`);
}
// 最近一次 render 计算出的世界变换表（只读，供测试断言接线；生产不消费）。
let lastWorldTransforms = null;
export function lastWorldTransformOf(id) {
    return lastWorldTransforms?.get(id) ?? null;
}
// 订阅者异常只告警一次（模块级 once）：完全静默会让面板的 UI bug 不可见，每次刷屏又没用。
let subscriberWarned = false;
// WE 字体（pkg 内 otf/ttf）经 FontFace 加载后按家族名绘制；失败或环境不支持（jsdom 无 FontFace）→ 回退系统 sans-serif。
// 按「壁纸 id + 字体路径」缓存：同一壁纸的多个 text 对象共用一次加载。
const FONT_CACHE = new Map();
let fontSeq = 0;
async function loadWallpaperFont(wallpaperId, font) {
    if (typeof font !== 'string' || !font)
        return undefined;
    // `systemfont_<family>` 是 WE 的**宿主系统字体别名**，永远不会在 pkg / 引擎 assets 目录里：直接交给
    // resolveFontFamily 映射 CSS 家族，省一次必然落空的请求。必须按 **basename** 判 —— scene.json 里也存在
    // `fonts/systemfont_arial` 这种带目录前缀的写法（OWE SceneTextObjectParser.cpp:290-292），按全路径判会去加载文件、失败后落 sans-serif。
    const base = font.split('/').pop() ?? font;
    if (base.toLowerCase().startsWith('systemfont_'))
        return undefined;
    if (!/\.(otf|ttf|ttc|woff2?)$/i.test(font))
        return undefined; // 家族名直接用
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts)
        return undefined;
    const key = `${wallpaperId}:${font}`;
    let pending = FONT_CACHE.get(key);
    if (!pending) {
        pending = (async () => {
            try {
                const r = await fetch(sceneAssetUrl(wallpaperId, font));
                if (!r.ok)
                    return null;
                const family = `we-font-${++fontSeq}`;
                const face = new FontFace(family, await r.arrayBuffer());
                await face.load();
                document.fonts.add(face);
                return family;
            }
            catch {
                return null; // 字体取不到/非法 → 上层回退默认字体（不阻断渲染）
            }
        })();
        FONT_CACHE.set(key, pending);
    }
    return (await pending) ?? undefined;
}
// 粒子混合模式：**优先读材质 json 的 `passes[0].blending`**（WE 权威字段），缺失时才回退按材质名启发式
//（对齐 wasm `BlendMode::from_material`）。
//
// ⚠️ 按路径名启发式会静默失效：WE 的辉光语义写在**材质 json 的 `blending` 字段**里，而**路径名里通常没有**
// 相应字样 —— additive 材质的粒子会走 alpha 混合，其纹理（如 `particle/chromaticdot`：alpha 全 255、形状写在 rgb）
// 画成**不透明黑方块**（DK WOTLK 满屏黑色小方块的根因），被画成方块噪声而非辉光。
export function particleBlend(blending, specText) {
    if (typeof blending === 'string' && blending) {
        // WE 枚举：add / additive 为加算；alpha / translucent / normal / opaque 等为普通透明叠加。
        return /^(add|additive)$/i.test(blending.trim()) ? 'additive' : 'alpha';
    }
    // 材质 json 不可得（拉取失败/无 passes）→ 回退旧启发式（材质名含 lightshaft/glow/additive）。
    try {
        const spec = JSON.parse(specText);
        const mat = spec.material;
        if (typeof mat === 'string' && /lightshaft|glow|additive/i.test(mat))
            return 'additive';
    }
    catch {
        /* 解析失败 → alpha */
    }
    return 'alpha';
}
// 空粒子模拟器兜底：spec 解析失败（`CpuParticleSim.new` throw）时返回**零粒子**模拟器，
// 使 loadSceneToThree 不因单个坏 spec 整场失败（对齐「失败只丢单个对象」原则）。
function createEmptySim() {
    return {
        update: () => { },
        vertices: () => new Float32Array(0),
        frame_count: () => 1,
        set_frame_count: () => { },
        particle_count: () => 0,
    };
}
// 递归收集 scene 内所有被 {user} 引用的属性键（渲染器无 project.json，只能从 scene 反推）。
// 绑定节点不再下钻（与 host 的 usedBy 扫描口径一致）。
function collectUserKeys(node, out) {
    if (Array.isArray(node)) {
        for (const item of node)
            collectUserKeys(item, out);
        return;
    }
    if (typeof node !== 'object' || node === null)
        return;
    const obj = node;
    const ref = parseUserRef(obj.user);
    if (ref) {
        out.add(ref.name);
        return;
    }
    for (const value of Object.values(obj))
        collectUserKeys(value, out);
}
// 收集并解析「带效果对象」的链：按 scene.json objects 顺序，每对象保留自身 effects（不展平）。
// 解析失败的链过滤掉并 warn（该对象回退无效果显示，不黑屏）。
//
// ⚠️ 收链口径含 `models/util/*` 的 util 对象（合成层/全屏层）——它们不渲染 ⇒ 永远没有隔离条目；
// 调用方按「是否真的隔离成功」再过滤一次（见 render() 的挂链循环），本函数保持「解析与分类」单一职责。
// `loadFile` 内部是多次 await fetch，全部发生在**加载期**：帧内只写 uniform + 提交 pass，不建管线/不 fetch。
export async function collectObjectEffectChains(desc, loadFile, 
// 静态隐藏判定（可选）：隐藏对象不参与渲染 ⇒ 也不解析它的链（省掉整条链的 fetch 与 runner）。
// 缺省不过滤 → 既有调用/单测行为逐字不变。
isHidden) {
    const out = new Map();
    for (const group of groupEffectsByObject(desc.objects)) {
        if (isHidden?.(group.obj))
            continue;
        const chains = [];
        for (const fx of group.effects) {
            if (typeof fx?.file !== 'string')
                continue;
            // effect 级可见性：lwe CImage::setupPasses 对 visible=false 的 effect 整条跳过（正常内容，不告警）
            if (fx.visible === false)
                continue;
            const chain = await resolveEffectChain({ file: fx.file, passes: fx.passes }, loadFile, {
                // util 层（project/fullscreen/compose）的效果输入是整帧场景快照；image 层输入是自身贴图。
                // 该分叉影响 Simple_Audio_Bars 的 BLENDMODE（见 effect-chain.ts 注释）。
                contentIsSceneSnapshot: group.obj.kind === 'util',
            });
            if (!chain) {
                console.warn('[wallpaper-engine] 效果链解析失败，跳过:', fx.file);
                continue;
            }
            chains.push(chain);
        }
        if (chains.length > 0)
            out.set(group.obj.id, chains);
    }
    return out;
}
// 每对象收集：visible.script（VisibleBinding 通道）+ 每个属性脚本（objectScripts）。
// ⚠️ 不能再用 obj.script 当 visible：text 对象的 obj.script 是 text.script（会被 text 运行时消费）。
export function collectScriptSources(desc) {
    const out = [];
    for (const obj of desc.objects) {
        // user 绑定也可能同时携带 visible.script（WE 真实数据，如 3797976859 的媒体层）：
        // 装载期可见性按用户开关，脚本走运行期通道，不能按 kind 过滤掉。
        if (typeof obj.visible?.script === 'string' && obj.visible.script) {
            out.push({
                objectId: obj.id, source: obj.visible.script,
                ...(obj.visible.scriptProperties ? { scriptProperties: obj.visible.scriptProperties } : {}),
            });
        }
        for (const e of obj.objectScripts ?? []) {
            // 空/非字符串 source 直接跳过（防御残缺 scene.json；空 source 会白建 VM 模块）。
            if (typeof e?.script !== 'string' || !e.script)
                continue;
            // alpha 属性脚本只在绑定 alpha 时间线动画时装载：VM 不调 alpha 模块的 init/update（见 callOne），
            // 只用媒体事件播动画；无动画的 alpha 脚本（光标/节拍脉冲）保持不装载。
            if (e.property === 'alpha' && !obj.animations?.alpha)
                continue;
            out.push({
                objectId: obj.id, source: e.script, property: e.property,
                ...(e.scriptProperties ? { scriptProperties: e.scriptProperties } : {}),
            });
        }
    }
    return out;
}
// 创建 three.js 播放器场景渲染器（sceneRenderer 接口）。opts 两项可注入（测试），缺省用生产实现。
//
// 已知边界：粒子 quad 自旋按 WE `ComputeParticleTangents` 三轴欧拉旋转基向量；可见性统一走
// computeEffectiveVisibility（含对象形态 condition 与父链继承，script 绑定不在装载期定论）。
// loadSceneToThree 沿用「缺 spec/工厂则跳过该粒子对象」语义，绝不全屏失败。
export function createThreeSceneRenderer(opts) {
    const loadWasm = opts?.loadWasm ?? defaultLoadWasm;
    const resolveTextScriptRuntime = opts?.getTextScriptRuntime ?? getTextScriptRuntime;
    // 模块加载缓存：同一 renderer 内多次 render 只加载/初始化一次 wasm（对齐 wasm-renderer）。
    let modulePromise = null;
    // 跨 render 持有本次装配的 three 播放器 + sim（供替换/dispose 释放）。
    let current = null;
    // 本次装配的对象级效果链编排器（模块内闭包持有，供 window.resize 同步预算与 teardown 释放）。
    let currentStage = null;
    // 本次装配的应用级 Glow stage（同上：闭包持有，teardown 释放）。
    let currentGlow = null;
    // 本次装配的壁纸级 bloom stage（参数来自 scene.json general.bloom*，同上 teardown 释放）。
    let currentBloom = null;
    // 帧内快照：按**创建它的 renderer** 复用同一实例（换 canvas/renderer 必须换新实例，否则拍到旧画布）；
    // 每次装配开始 `reset()` 复位 active，否则换壁纸后会永久走段渲染路径。
    let frameCapture = null;
    let frameCaptureRenderer = null;
    // 应用级 Glow 的**运行期**下发值（面板改阈值/强度/开关）：非空即优先于设置的持久值。
    let glowOverride = null;
    // 最近一次装配时从设置读到的 Glow 值：运行期只改一项时，其余项以它为基准。
    let glowFromSettings = null;
    // Glow stage 的尺寸基准 = 画布缓冲尺寸（运行期「打开」需要新建 stage 时用；resize 时同步）。
    let glowSize = { width: 1, height: 1 };
    // 省电与画质档位（跨 render 有效）：render 内读设置同步，装配时就地应用。
    let paused = false;
    let qualityScale = 1;
    // window.resize 监听：窗口尺寸变化时按新窗口比例重推 cover（对齐 wasm 窗口视口语义）。
    let onWindowResize = null;
    // 本次装配的背景纹理：teardown 时显式 dispose（视频的 `<video>`/Blob URL 清理挂在纹理 dispose 事件上，
    // renderer.dispose() 不会停解码）。见 AGENT.md §5.23。
    let currentTextures = null;
    // 本次装配的封面共享纹理源（instance.usertextures=$mediaThumbnail 的对象共用一张 Texture）。
    let currentMediaThumbnailSource = null;
    // 本次装配的 text 脚本 binding（每个持 quickjs 堆 handle），teardown 必须逐个 dispose。
    let currentScriptBindings = [];
    // 本次装配的 SceneScript 运行时（visible.script）：持有 quickjs ctx/handle，teardown 释放。
    let currentScriptHost = null;
    // 本次装配的时间线动画运行时（仅 scene.json 含 animation 块时创建，其余壁纸零开销）。
    let currentTimeline = null;
    // 媒体集成（Windows SMTC 1s 轮询）：仅 sceneNeedsMedia 的场景启动；运行期开关由面板下发。
    // 编排（初始派发/轮询事件/开关/暂停）在 media-orchestration.ts（纯逻辑、可单测），这里只接线。
    let currentMedia = null;
    let mediaIntegrationEnabled = true;
    // 面板状态行读的「最近一次媒体状态」（不含曲目/封面）：装配中实时读编排，切走后保留最近值。
    let lastMediaStatus = null;
    // 本次装配的动态网格注册表（脚本 createModelData/createLayer 建的运行时 mesh），teardown 释放。
    let currentMeshRegistry = null;
    // canvas 上的点击监听（脚本的 cursorClick，触发脚本内的切换特效）。
    let scriptClick = null;
    let scriptClickTarget = null;
    // ── 壁纸音效 ───────────────────────────────────────────────────────────────────
    // sound 对象 → playWallpaperSound → analyser；频谱每帧喂给效果链（Simple_Audio_Bars 等）。
    let currentAudio = null;
    // 系统音频（v0.9 P1）：浏览器模式 getDisplayMedia 捕获；桌面 App 宿主禁用 → 失败开放。
    let currentSystemAudio = null;
    let systemAudioStarting = false;
    const stopSystemAudioCapture = () => {
        const cap = currentSystemAudio;
        currentSystemAudio = null;
        try {
            cap?.stop();
        }
        catch { /* 收尾不抛 */ }
    };
    // 运行期音效开关（面板 soundEnabled）：null = 未下发 ⇒ 用装配期读到的设置值。
    let soundEnabledOverride = null;
    // 运行期主音量（面板 soundVolume）：null = 未下发 ⇒ 用装配期读到的设置值（0-1 由 analyzer clamp）。
    let soundVolumeOverride = null;
    // 最近一次装配读到的设置音量：运行期关→开音效时沿用，不跳回 1。
    let soundVolumeFromSettings = null;
    // 最近一次装配的音频规格：运行期重新打开时按它重播（不必重选壁纸）。
    let lastAudioSpec = null;
    // 上下文丢失回调（由控制器注册：只有它知道当前壁纸的 preview 地址）。
    let contextLostHandler = null;
    // 本次装配的壁纸 id（闭包持有）：不往调用方的 canvas 写 `data-wp-id`（外部 DOM 副作用），
    // 也不再有「dataset 必须先于监听注册」的隐式次序依赖。
    let contextLostId = null;
    // 本次装配注册了 `webglcontextlost` 监听的 canvas：teardown 必须移除（跨壁纸/跨 canvas 不残留）。
    let contextLostCanvas = null;
    // 「上下文在本次 render 进行中丢失」标记：onContextLost 置位、render 入口复位；长异步的 render
    // 靠它在每个 await 后作废自己，不把回退掀翻。
    let contextLost = false;
    // ── 渲染看护状态（Task 2）────────────────────────────────────────────────
    const health = opts?.healthStore ?? createRenderHealthStore();
    let currentHealthId = '';
    let healthHandler = null;
    const publish = (snap) => {
        if (!healthHandler)
            return;
        try {
            healthHandler(snap);
        }
        catch (e) {
            // 订阅者异常不得影响渲染，但首次必须留痕（否则 UI bug 彻底隐形）。
            if (!subscriberWarned) {
                subscriberWarned = true;
                console.warn('[wallpaper-engine] 健康订阅者抛错（同类异常不再重复告警）:', e instanceof Error ? e.message : String(e));
            }
        }
    };
    // id 由调用方按**本次 render 的作用域**传入：render 可重叠（controller 允许 select 竞态），
    // 用实例级 currentHealthId 会把被取代那次 render 的结论记到新壁纸键上。
    const fail = (id, kind, detail) => {
        const hard = isHardFailure(kind);
        if (hard)
            health.recordHard(id, kind, detail);
        else
            health.recordSoft(id, kind, detail);
        publish(health.snapshot(id));
    };
    const succeed = (id, assembleMs, firstFrameMs) => {
        health.recordOk(id, { assembleMs, firstFrameMs });
        publish(health.snapshot(id));
    };
    // 省电暂停音频：挂起 context 冻结解码路径，流式元素另需 pause/play（保留播放位置）。
    const applyAudioPause = (audio, value) => {
        if (value) {
            for (const handle of audio.handles) {
                try {
                    handle.pause?.();
                }
                catch { /* 单个失败不阻断其余 */ }
            }
            audio.analyzer.setSuspended(true);
        }
        else {
            audio.analyzer.setSuspended(false);
            for (const handle of audio.handles) {
                try {
                    handle.resume?.();
                }
                catch { /* 同上 */ }
            }
        }
    };
    const stopAudio = () => {
        const audio = currentAudio;
        currentAudio = null;
        if (!audio)
            return;
        // 先停各 sound（buffer source / <audio>），再 close context（不释放会累积到浏览器上限）
        for (const handle of audio.handles) {
            try {
                handle.stop();
            }
            catch { /* 单个失败不阻断其余收尾 */ }
        }
        audio.handles.length = 0;
        void audio.analyzer.context.close().catch(() => { });
    };
    const startAudio = (id, sounds, enabled, volume) => {
        if (!enabled || sounds.length === 0)
            return;
        const analyzer = createAudioAnalyzer();
        if (!analyzer)
            return; // 无 Web Audio → 静音回退（不阻断渲染）
        // 主音量在起播前应用：迟到的 sound 也从正确音量开始
        analyzer.setVolume(volume);
        const audio = { analyzer, id, sounds, handles: [] };
        currentAudio = audio;
        // 失败的 sound（404/解码失败）在 playWallpaperSound 内部静默降级，不影响其余与画面。
        for (const s of sounds) {
            // 每个 sound 对象选一首（OWE SoundParser：loop 从第一首起，random/single 随机起点）。
            const file = s.playbackmode === 'loop'
                ? s.files[0]
                : s.files[Math.floor(Math.random() * s.files.length)];
            void playWallpaperSound(sceneAssetUrl(id, file), analyzer, { volume: s.volume, loop: s.playbackmode !== 'single' }).then((handle) => {
                if (!handle)
                    return;
                // 播放期间已被 stop/切壁纸 → 立即停掉迟到句柄，避免泄漏
                if (currentAudio !== audio) {
                    try {
                        handle.stop();
                    }
                    catch { /* 已释放 */ }
                    return;
                }
                audio.handles.push(handle);
                // 暂停期间迟到的句柄：立即挂起，避免最小化中突然出声
                if (paused) {
                    try {
                        handle.pause?.();
                    }
                    catch { /* 已释放 */ }
                }
            }).catch(() => { });
        }
        if (paused)
            applyAudioPause(audio, true); // 装配期已在暂停态（最小化中换壁纸）：创建即挂起
    };
    // 上下文丢失（显存耗尽/驱动重置）→ 停播并交给上层换回该壁纸 preview（比留一块空白背景好）。
    // 一次性语义：只注册在本次装配的 canvas 上、`once` + teardown 移除 ⇒ 最多回调一次。
    const onContextLost = (e) => {
        e.preventDefault();
        // 先作废仍在飞的 render：它若继续装好 player 并返回 true，控制器会把 preview 换回失效 canvas。
        contextLost = true;
        const id = contextLostId;
        // 硬失败只在这里记一次（事件驱动）：覆盖「装配进行中」与「装配完成、帧循环已跑起来后」两条路径；
        // abortIfContextLost 只管中止装配，不再记录（否则同一次丢失会被记两遍）。归属用监听所属的那次装配。
        fail(id ?? '', 'context-lost', 'webglcontextlost');
        try {
            teardown();
        }
        catch { /* 释放失败不得掩盖回退 */ }
        // 先告警再早退：没有 id 也不得让上下文丢失完全静默（诊断上必须留痕）。
        if (!id) {
            console.warn('[wallpaper-engine] WebGL 上下文丢失，但无本次装配的壁纸 id，已停播（不回退 preview）');
            return;
        }
        console.warn(`[wallpaper-engine] WebGL 上下文丢失，已回退 preview（壁纸 ${id}）`);
        contextLostHandler?.(id);
    };
    const teardown = () => {
        if (onWindowResize) {
            window.removeEventListener('resize', onWindowResize);
            onWindowResize = null;
        }
        // 指针监听随本次装配一并卸掉（tracker 自身幂等，重复调用安全）——见 AGENT.md §5.43。
        pointer.dispose();
        // 上下文丢失监听随本次装配一起移除（否则切壁纸后旧 canvas 的丢失事件还会回调新状态）。
        if (contextLostCanvas) {
            contextLostCanvas.removeEventListener('webglcontextlost', onContextLost);
            contextLostCanvas = null;
        }
        contextLostId = null;
        // 顺序契约：先释放编排器（其 runner 持有对象 RT/材质），再释放播放器（player.dispose 会释放 renderer
        // 与隔离 RT）——反了会让 runner 的 dispose 触碰已释放的 GL 资源。
        currentStage?.dispose();
        currentStage = null;
        // Glow stage 持有自己的 RT/材质，同样要在 player.dispose（释放 renderer）之前释放。
        currentGlow?.dispose();
        currentGlow = null;
        currentBloom?.dispose();
        currentBloom = null;
        current?.player.dispose();
        for (const sim of current?.sims ?? [])
            sim.free?.();
        current = null;
        // 纹理放在播放器之后释放（GPU 侧已随 renderer.dispose 收口，再触发纹理自身的清理钩子）。
        for (const tex of currentTextures?.values() ?? []) {
            // 共享封面纹理由 currentMediaThumbnailSource 统一释放，跳过重复 dispose。
            if (tex !== currentMediaThumbnailSource?.texture)
                tex.dispose();
        }
        currentTextures = null;
        // 1.0 P0-4：装配期创建的粒子/折射/文字画布等纹理（player.dispose 故意不释放 texture）。
        // dispose 用可选调用：测试夹具可能只给假纹理，收尾不得因单个纹理抛错而中断。
        for (const tex of currentExtraTextures)
            tex.dispose?.();
        currentExtraTextures = [];
        currentMediaThumbnailSource?.dispose();
        currentMediaThumbnailSource = null;
        // 脚本 binding 独立于 GL 资源，但同样只在本次装配内有效（切壁纸不留 handle）；SceneScript 运行时同理。
        for (const b of currentScriptBindings)
            b.dispose();
        currentScriptBindings = [];
        if (scriptClickTarget && scriptClick)
            scriptClickTarget.removeEventListener('click', scriptClick);
        scriptClickTarget = null;
        scriptClick = null;
        // 媒体轮询先停（它持有本次 host/sink 的引用），再释放脚本宿主。
        if (currentMedia)
            lastMediaStatus = currentMedia.getStatus();
        currentMedia?.dispose();
        currentMedia = null;
        // 时间线运行时纯数据；先于脚本宿释放（其 applyLocal/readLocal 引用 host，但 dispose 不再触达）。
        currentTimeline?.dispose();
        currentTimeline = null;
        currentScriptHost?.dispose();
        currentScriptHost = null;
        currentMeshRegistry?.dispose();
        currentMeshRegistry = null;
        // 壁纸音效随本次装配一起释放（AudioContext 不 close 会一路累积到浏览器上限）。
        stopAudio();
        // 音频规格属于本次装配：切到视频/图片/网页壁纸后不能让 setSoundEnabled 按旧规格重播。
        lastAudioSpec = null;
        // 系统音频捕获属于本渲染器实例：卸载/换渲染器时一并停止（用户可重新授权）。
        stopSystemAudioCapture();
    };
    // 失败出口一律收尾；收尾自身抛错不得改写已记下的失败原因（照 onContextLost 的写法）。
    const teardownQuietly = () => {
        try {
            teardown();
        }
        catch { /* 收尾失败不掩盖失败原因 */ }
    };
    // 1.0 P0-3：render 代际——并发 render（兜底，正常调用方已由 controller 串行化）时，
    // 后发起者递增；先发起者在 await 点/装配出口发现代际过期 ⇒ 作废本次装配并释放自己的 player。
    let renderGen = 0;
    // 上下文丢失或本 render 已被更新的一次取代 ⇒ 作废本次装配。
    // 被取代时**不清理共享状态**（并发下可能正被新一次装配使用，其资源由新一次的 teardown 收口）；
    // 上下文丢失仍按原逻辑收尾。正常调用方已由 controller 串行化，此守卫只兜底漏网并发。
    const abortIfStale = (gen) => {
        if (gen === renderGen && !contextLost)
            return false;
        if (contextLost)
            teardownQuietly();
        return true;
    };
    // 本轮装配创建的纹理（粒子槽 0/槽 1、文字画布等）：player.dispose 故意不释放 texture，
    // 之前切壁纸会泄漏 VRAM（1.0 P0-4）。统一在 teardown 释放。
    let currentExtraTextures = [];
    // 当前生效的 Glow 三值：运行期下发 > 装配时读到的设置（缺省交给 glow-stage 归一）。
    const effectiveGlow = () => ({
        enabled: glowOverride?.enabled ?? glowFromSettings?.enabled ?? true,
        threshold: glowOverride?.threshold ?? glowFromSettings?.threshold,
        strength: glowOverride?.strength ?? glowFromSettings?.strength,
    });
    // 运行期即时应用 Glow（面板改完立刻可见，不必重选壁纸）：已装配 → 就地改 uniform 或装卸 stage；
    // 未装配 → 只记状态，下次装配按新值生效。
    const applyGlowRuntime = () => {
        if (!current)
            return;
        const glow = effectiveGlow();
        if (!glow.enabled) {
            if (currentGlow) {
                currentGlow.dispose();
                currentGlow = null;
                current.player.setGlowStage(null);
            }
            return;
        }
        // 已装配：只改两个 uniform（不重建 RT），拖动滑杆每帧调用也只是写两个 float。
        if (currentGlow) {
            currentGlow.setOptions({ threshold: glow.threshold, strength: glow.strength });
            return;
        }
        currentGlow = createGlowStage(glowSize.width, glowSize.height, { threshold: glow.threshold, strength: glow.strength });
        current.player.setGlowStage(currentGlow);
    };
    // 当前窗口/视口尺寸（clamp ≥1，对齐 wasm-renderer 的 vw/vh 推导）。
    const viewportSize = () => ({
        width: Math.max(1, Math.round(window.innerWidth || 0)),
        height: Math.max(1, Math.round(window.innerHeight || 0)),
    });
    // 指针：整个 renderer 生命周期一个 tracker（幂等装/卸），每次 render 把最新值下发给 player。
    const pointer = createPointerTracker();
    return {
        async render(id, fg, _bg, sceneEntry = 'scene.json') {
            // 1.0 P0-3：本次装配的代际（见 abortIfStale）；dispose 会递增以作废在途装配。
            const gen = ++renderGen;
            // 诊断去重集合的生命周期 = 当前壁纸：每次 render 清空，避免跨壁纸累积而漏报新壁纸的告警。
            warnedKeys.clear();
            // 新一次装配（新 canvas）重新开始：复位上一次的上下文丢失标记。
            contextLost = false;
            // 每次装配开始复位 active（消费者集合换了）——否则上一张壁纸的消费者会让新壁纸也永久走段渲染路径。
            frameCapture?.reset();
            // 看护归属：本次装配的壁纸 id。计时是**本次 render 的局部状态**（render 可重叠）：
            // 实例级共享会把被取代那次的起点算进本次的装配/首帧耗时。
            currentHealthId = id;
            const timer = { startedAt: performance.now(), firstFrameAt: -1 };
            // 装配耗时（本次 render 作用域）：装配出口记一次，首帧回填沿用它 —— 否则首帧慢时
            // 「首帧时刻 − 起始」会被当成装配耗时写回，面板显示装配 ≈ 首帧，夸大装配。
            let assembledMs = -1;
            try {
                // 替换/切壁纸前先释放上次播放器资源（首次渲染 no-op）。
                teardown();
                // 上下文丢失监听绑定在**本次装配的 canvas** 上（id 存入闭包 contextLostId，teardown 一并移除）。
                contextLostId = id;
                contextLostCanvas = fg;
                fg.addEventListener('webglcontextlost', onContextLost, { once: true });
                // `CpuParticleSim` 是纯 CPU（无需 WebGPU）；模块初始化失败 → 仍可渲染背景，仅跳过粒子。
                modulePromise ??= loadWasm();
                const mod = await modulePromise;
                if (abortIfStale(gen))
                    return false;
                // 拉取场景描述并解析（与 wasm-renderer 共用 parseSceneJson，对象归类/正交尺寸一致）。
                let sceneJsonResp;
                try {
                    sceneJsonResp = await fetch(sceneAssetUrl(id, sceneEntry));
                }
                catch (e) {
                    // 网络/磁盘一时没供上 ⇒ 软失败（不落盘，冷却后自动重试一次）
                    fail(id, 'load-error', e instanceof Error ? e.message : String(e));
                    teardownQuietly();
                    return false;
                }
                if (!sceneJsonResp.ok) {
                    // 服务端明确回答「这份 scene.json 拿不到」⇒ 硬失败
                    fail(id, 'scene-json', 'http ' + sceneJsonResp.status);
                    teardownQuietly();
                    return false;
                }
                const sceneJson = await sceneJsonResp.text();
                if (abortIfStale(gen))
                    return false;
                const parsedDesc = parseSceneJson(sceneJson);
                // 畸形 scene.json：正交尺寸非有限/非正 ⇒ 相机范围无效、必然黑屏。显式硬失败走降级链（P1）。
                if (!(Number.isFinite(parsedDesc.orthogonal.width) && parsedDesc.orthogonal.width > 0
                    && Number.isFinite(parsedDesc.orthogonal.height) && parsedDesc.orthogonal.height > 0)) {
                    fail(id, 'scene-json', 'invalid orthogonal size');
                    teardownQuietly();
                    return false;
                }
                // 用户属性表：localStorage override ?? host/project 默认值（spec §4.4）。键来自 scene 内
                // 所有 {user} 引用（不止 visible）；fetch 失败 → 空表（失败开放，不阻断渲染）。
                const userKeys = new Set();
                collectUserKeys(JSON.parse(sceneJson), userKeys);
                const propertiesResponse = await fetchWallpaperProperties(id);
                if (abortIfStale(gen))
                    return false;
                const propertyDefs = propertiesResponse.properties;
                const defaults = new Map(propertyDefs.map((p) => [p.key, p.value]));
                const userProps = {};
                for (const key of userKeys) {
                    const value = getUserPropertyValue(key, id) ?? defaults.get(key);
                    if (value !== undefined)
                        userProps[key] = value;
                }
                // 属性级 condition 不满足 ⇒ 属性不可用：删除键使下游回退作者 value（spec §4.1）。
                // 先按完整表求值再统一删，避免依赖 propertyDefs 的遍历顺序。
                const unavailable = propertyDefs
                    .filter((def) => def.condition && !propertyConditionMet(def.condition, userProps))
                    .map((def) => def.key);
                for (const key of unavailable)
                    delete userProps[key];
                // 装配前统一 resolve：之后所有消费（worldTransforms/effects/instanceoverride/脚本）都用静态值。
                const desc = resolveSceneUserBindings(parsedDesc, userProps);
                // 前景 canvas 逻辑尺寸 = 视口（对齐 wasm-renderer 的 vw/vh；cover 相机按此裁剪）。
                const vw = Math.max(1, Math.round(window.innerWidth || desc.orthogonal.width));
                const vh = Math.max(1, Math.round(window.innerHeight || desc.orthogonal.height));
                fg.width = vw;
                fg.height = vh;
                // ── 场景树：折叠出每个对象的**世界变换** ────────────────────────────────────────
                // 时间线动画的基准是**本地**变换；下面的 resolveWorldTransforms 会把 obj.origin/scale/angles
                // 覆写成世界值，必须先留一份本地快照（含缺省 angles）。
                const localTransforms = new Map(desc.objects.map((o) => [o.id, {
                        origin: [...o.origin],
                        scale: [...o.scale],
                        angles: [...(o.angles ?? [0, 0, 0])],
                    }]));
                // ⚠️ 位置：任何消费对象变换的动作之前（纹理/粒子/隔离尺寸/文本锚点）；世界值随 assets 下发给
                // loadSceneToThree，由它统一替换 obj.origin/scale/angles。
                const worldTransforms = resolveWorldTransforms(desc.objects);
                lastWorldTransforms = worldTransforms;
                for (const obj of desc.objects) {
                    const wt = worldTransforms.get(obj.id);
                    if (wt) {
                        obj.origin = wt.origin;
                        obj.scale = wt.scale;
                        obj.angles = wt.angles;
                    }
                }
                // ── 组装 SceneAssets：背景纹理 + 粒子条件 + 模拟器工厂 ──────────────────────────
                const backgroundTextures = new Map();
                currentTextures = backgroundTextures; // teardown 负责 dispose（见 currentTextures 注释）
                // 封面（`$mediaThumbnail`）共享纹理源：首个封面对象出现时才创建，非媒体壁纸零开销。
                let mediaThumbnailSource = null;
                const mediaThumbnailObjects = new Set();
                // 装配期带默认纹理的封面对象：无系统封面时显示默认纹理（WE 占位图语义），封面到达后切共享纹理。
                const mediaCoverTargets = [];
                // puppet 实例（对象 id → 网格）：所有权交给 player（addPuppet 后由 player.dispose 释放）。
                const puppetMeshes = new Map();
                const particles = new Map();
                // 有效可见性 = 自身绑定（含 condition）&& 父链继承：装配期一次定论，供下列所有过滤点共用。
                const effectiveVisible = computeEffectiveVisibility(desc.objects, userProps);
                // 音频可视化（visualizer 脚本）对象：装配后由 player 代建 64 条 bar（脚本 init 的动态层）。
                const visualizerSpecs = [];
                for (const obj of desc.objects) {
                    // 装载期静态隐藏：布尔 / 用户属性（含 condition 与父链）在此定论；script 绑定不在装载期剔掉。
                    if (effectiveVisible.get(obj.id) === false)
                        continue;
                    if (obj.kind === 'image') {
                        // 图片对象资源（与 scene-renderer 同一套模型→材质→tex 推导）：纹理与 puppet 路径同源于一次
                        // model json 拉取。
                        const { texture, puppetPath, mediaThumbnail } = await resolveImageAssets(id, obj);
                        if (mediaThumbnail) {
                            // 封面层：默认纹理（对象自身/作者预留的占位图，WE 语义）先上屏；系统封面到达后由
                            // syncMediaCover 切到共享封面纹理。共享源只承载「当前封面」——切歌只换 image。
                            mediaThumbnailSource ??= createMediaThumbnailTextureSource();
                            currentMediaThumbnailSource = mediaThumbnailSource;
                            backgroundTextures.set(obj.id, texture ?? mediaThumbnailSource.texture);
                            mediaThumbnailObjects.add(obj.id);
                            if (texture)
                                mediaCoverTargets.push({ objectId: obj.id, fallback: texture });
                        }
                        else if (texture) {
                            backgroundTextures.set(obj.id, texture);
                        }
                        else if (!puppetPath) {
                            // 纹理缺失：后续 addBackground 用白图兜底（用户看到白块）→ 留一条诊断，否则无从排查（P1）
                            warnOnce(`image-tex:${id}:${obj.id}`, `图片对象纹理缺失，渲染成白图兜底：object=${obj.id} image=${obj.image}`);
                        }
                        // SceneScript 音频可视化（Simple Visualizer）：64 条 bar 由脚本 init 动态 createLayer 创建，
                        // three 路径由 player 代建并按音频频谱更新（bar 贴图 = 对象自身 image 的白色 4×4 纹理）。
                        // 音频可视化（visualizer 脚本）：v0.9 起区分家族（Simple Visualizer / pixel-bars 自定义家族）。
                        if (obj.script) {
                            const props = (obj.scriptProperties ?? {});
                            const family = detectVisualizerFamily(obj.script, props);
                            if (family) {
                                const spec = {
                                    family,
                                    origin: obj.origin,
                                    scale: obj.scale,
                                    angles: obj.angles ?? [0, 0, 0],
                                    alignment: obj.alignment,
                                    texture: texture ?? undefined,
                                    props,
                                    renderOrder: desc.objects.indexOf(obj),
                                };
                                if (family === 'pixel-bars') {
                                    const layout = computePixelBarLayout(props, obj.scale);
                                    const barAssets = await resolveImageAssets(id, { ...obj, image: layout.barPath });
                                    spec.layout = layout;
                                    spec.barPath = layout.barPath;
                                    spec.barTexture = barAssets.texture ?? undefined;
                                }
                                visualizerSpecs.push(spec);
                                continue;
                            }
                        }
                        if (puppetPath) {
                            // puppet：.mdl → 蒙皮网格（有骨骼段才是 SkinnedMesh，本机样本是静态族 → 普通 Mesh）。
                            // 材质 = three 内建材质 + 普通 alpha（WE 的 colorBlendMode 自定义混合不复刻）。
                            try {
                                const bytes = await fetchMdlBytes(id, puppetPath);
                                const parsed = bytes ? parseMdl(bytes) : { ok: false, error: 'mdl-fetch-failed' };
                                if (parsed.ok) {
                                    const puppet = createPuppetMesh(parsed.puppet, createPuppetMaterial(texture ?? null, obj.colorBlendMode));
                                    puppetMeshes.set(obj.id, puppet);
                                }
                                else {
                                    // 取字节/解析失败 ⇒ 该对象退化成普通背景贴图（本节拍出图来源链的最末一级），只留一条告警。
                                    warnOnce(`puppet:${id}:${obj.id}`, `puppet 解析失败（object=${obj.id} ${puppetPath}）：${parsed.error}`);
                                }
                            }
                            catch (e) {
                                // 畸形 .mdl 不得把整张壁纸拖成硬失败：退化成普通贴图（同「解析失败」口径）。
                                warnOnce(`puppet-throw:${id}:${obj.id}`, `puppet 装配异常（object=${obj.id} ${puppetPath}）：${e instanceof Error ? e.message : String(e)}`);
                            }
                        }
                    }
                    else if (obj.kind === 'particle' && obj.particle) {
                        // 粒子 spec json（raw，供 CpuParticleSim::new 解析）。
                        const specResp = await fetch(sceneAssetUrl(id, obj.particle));
                        if (!specResp.ok)
                            continue;
                        const specText = await specResp.text();
                        // 材质 json → 静态纹理 URL（ptex-*.tex）+ 混合模式（`passes[0].blending`）。
                        // 无纹理/解析失败 → 白图兜底；材质不可得 → blending null → 名启发式兜底。
                        const mat = await resolveParticleMaterial(id, specText);
                        const tex = mat?.texUrl ? (await loadTexTexture(mat.texUrl)) ?? undefined : undefined;
                        if (tex)
                            currentExtraTextures.push(tex); // P0-4：随本次装配释放
                        // 折射层（材质 REFRACT=1）另需槽 1 的法线/遮罩纹理：缺失或加载失败 ⇒ **不装配该层**
                        //（WE NORMALMAP=0 语义：位移恒 0、输出≡背景）。绝不回退白方块：槽 0 在这类材质里是 RGBA 全 255 的占位图。
                        let refract;
                        if (mat?.refract) {
                            const normalTex = mat.normalTexUrl
                                ? (await loadTexTexture(mat.normalTexUrl)) ?? undefined
                                : undefined;
                            if (!normalTex) {
                                warnOnce(`refract-normal:${id}:${obj.id}`, `折射层槽 1 法线纹理缺失/加载失败，跳过该层（不画白方块）：object=${obj.id} ${mat.normalTexUrl ?? '(无槽1)'}`);
                                continue;
                            }
                            currentExtraTextures.push(normalTex); // P0-4
                            refract = { normalTex, amount: mat.refractAmount };
                        }
                        particles.set(obj.id, {
                            specJson: specText,
                            tex,
                            blend: particleBlend(mat?.blending, specText),
                            refract,
                            // 对象级 instanceoverride：由 wasm `CpuParticleSim` 按官方 OverrideSpawnProgram 语义应用
                            //（alpha/size/lifetime/speed 乘数 + color 覆盖 + emitter rate × count）。无覆盖 → undefined → 工厂传空串。
                            overrideJson: obj.instanceOverrideJson,
                            // softness 缺省由 addParticle 按有无纹理推导（有纹理 0.15 / 无纹理 1.0，对齐 wasm
                            // particle_render SOFTNESS_*）；不得硬编码 0：无纹理白图兜底时硬边白方块会叠成白斑。
                        });
                    }
                }
                // 上面的 image/particle 资源 await（贴图/粒子 spec/材质）可能横跨丢失事件。
                if (abortIfStale(gen))
                    return false;
                // ── text 对象 ────────────────────────────────────────────────────────────────
                // text 与 image/particle 共用 effectiveVisible（含 condition 与父链）：不过滤会叠出本应隐藏的时钟。
                const textLayers = new Map();
                // 只有可见的 text 脚本才实例化 quickjs runtime —— 无脚本壁纸不该付 wasm 实例化成本。
                let scriptRuntime = null;
                if (desc.objects.some((o) => o.kind === 'text' && o.script && effectiveVisible.get(o.id) !== false)) {
                    scriptRuntime = (await resolveTextScriptRuntime().catch(() => null)) ?? null;
                }
                for (const obj of desc.objects) {
                    if (obj.kind !== 'text')
                        continue;
                    if (effectiveVisible.get(obj.id) === false)
                        continue;
                    const props = obj.scriptProperties ?? {};
                    const isClock = obj.script ? detectScriptPattern(obj.script) === 'clock' : false;
                    // 优先序：脚本 bind 成功 → 脚本驱动；bind 失败且是 clock 形态 → 回退 clock；都不可用 → 跳过。
                    // **绝不画 `text.value`**：它只是作者占位值，画出来比不画更糟。
                    // engine.userProperties 需要用户属性表（脚本可能用 engine.userProperties.<name>）。
                    const binding = obj.script && scriptRuntime
                        ? scriptRuntime.bind(obj.script, props, obj.text, userProps)
                        : null;
                    if (obj.script && !binding && !isClock)
                        continue;
                    // pkg 内字体经 FontFace 加载后返回家族名；未加载（系统字体名/加载失败）→ 传回 WE 原始字体名，交给
                    // resolveFontFamily 映射（systemfont_consolas → Consolas；否则会被当成未知字体回退 sans-serif）。
                    const initial = binding ? (binding.update() ?? '') : isClock ? formatClockText(new Date(), props) : obj.text;
                    const font = (await loadWallpaperFont(id, obj.font)) ?? obj.font;
                    const measureOpts = {
                        font,
                        pointsize: obj.pointsize,
                        padding: obj.padding,
                        horizontalAlign: obj.horizontalAlign,
                        // v0.8.2 F12：限宽换行参与布局测量（驱动器重绘沿用同一 opts）
                        limitwidth: obj.limitwidth,
                        maxwidth: obj.maxwidth,
                    };
                    // 图层尺寸 = measureText 文本 + 2×padding（scene.json 的 size 字段不参与）
                    const layout = measureTextLayout(initial, measureOpts);
                    const size = { w: layout.width, h: layout.height };
                    const opts = { ...measureOpts, color: obj.color, brightness: obj.brightness, width: size.w, height: size.h };
                    // F12：anchor（非 none）优先决定 origin 落在文本框哪条边
                    const anchorOffset = textLayerOffset(layout, obj.horizontalAlign, obj.verticalAlign, obj.alignment, obj.scale, obj.anchor);
                    if (binding) {
                        // 初值取脚本首帧输出（传给 driver 避免首帧以相同文本重绘一次）。
                        currentScriptBindings.push(binding);
                        const scriptTexture = createTextTexture(initial, opts);
                        currentExtraTextures.push(scriptTexture); // P0-4：文字画布纹理随装配释放
                        textLayers.set(obj.id, {
                            texture: scriptTexture,
                            driver: createScriptDriver(scriptTexture.image, opts, binding, initial),
                            size: [size.w, size.h],
                            anchorOffset,
                        });
                        continue;
                    }
                    const texture = createTextTexture(initial, opts);
                    currentExtraTextures.push(texture); // P0-4：文字画布纹理随装配释放
                    textLayers.set(obj.id, {
                        texture,
                        // 时钟：每帧判文本是否变化（同分钟不重绘），变了由 player 置 needsUpdate 上传。
                        driver: isClock ? createClockDriver(texture.image, opts, props, initial) : undefined,
                        size: [size.w, size.h],
                        anchorOffset,
                    });
                }
                // 上面的 text 资源 await（字体加载）同样可能横跨丢失事件（此后会推入脚本 binding）。
                if (abortIfStale(gen))
                    return false;
                // `createParticleSim`：wasm CpuParticleSim 构造器（测试可注入 loadWasm 得到假模块）；模块无
                // CpuParticleSim → undefined → loadSceneToThree 自动跳过粒子对象（只渲染背景）。
                const cpSim = mod?.CpuParticleSim;
                const createParticleSim = cpSim
                    ? (json, origin, sceneW, sceneH, overrideJson) => {
                        try {
                            return cpSim.new(json, Float32Array.from(origin), sceneW, sceneH, overrideJson);
                        }
                        catch (e) {
                            console.warn('[three] 粒子模拟器构造失败（用零粒子兜底）:', e instanceof Error ? e.message : String(e));
                            return createEmptySim();
                        }
                    }
                    : undefined;
                // ── 对象级效果链：解析 + 隔离尺寸预算 ─────────────────────────────────────────
                // ⚠️ 位置：必须在「组装 SceneAssets」的 objects 循环**之后**（本段依赖已被填充的
                // backgroundTextures/particles：图片尺寸兜底、粒子 spec 的 distanceMax），且在 loadSceneToThree 之前。
                // ⚠️ 全部在**加载期**完成（resolveEffectChain 的多次 loadFile、EffectRunner 创建与探针编译）。
                const loadFile = async (name) => {
                    const r = await fetch(sceneAssetUrl(id, name));
                    if (!r.ok)
                        return null;
                    return new Uint8Array(await r.arrayBuffer());
                };
                const effectChains = await collectObjectEffectChains(desc, loadFile, (o) => effectiveVisible.get(o.id) === false);
                // ── SceneScript 运行时（visible.script）──────────────────────────────────────────
                // 收集范围含 util 与纯控制器对象（见 collectScriptSources）；脚本按 objects 顺序装载，靠全局
                // shared 互通（拆成多个 ctx 会静默失效）。
                const scriptSources = collectScriptSources(desc);
                // 插件设置：一次读取。画质档位必须在算屏幕密度**之前**拿到——对象 RT 尺寸基准与画布缓冲必须用
                // 同一个渲染像素比（口径不一致会让整层模糊，见 AGENT.md §5.15/§5.21）。
                const settings = await readClientSettings();
                // 设置读取之后要建渲染状态（画质档位/音频/glow），丢失则不再往下走。
                if (abortIfStale(gen))
                    return false;
                qualityScale = settings.qualityScale ?? SETTINGS_DEFAULTS.qualityScale;
                // 壁纸音效：sound 对象默认播放（对齐桌面 WE，可用面板关掉）。关掉时**不创建** AudioContext。
                lastAudioSpec = desc.sounds && desc.sounds.length > 0 ? { id, sounds: desc.sounds } : null;
                soundVolumeFromSettings = settings.soundVolume ?? SETTINGS_DEFAULTS.soundVolume;
                startAudio(id, desc.sounds ?? [], soundEnabledOverride ?? (settings.soundEnabled !== false), soundVolumeOverride ?? soundVolumeFromSettings);
                // Glow 三值来自持久设置；运行期下发过则以后者为准（effectiveGlow 里合并）。
                glowFromSettings = {
                    enabled: settings.glowEnabled,
                    threshold: settings.glowThreshold,
                    strength: settings.glowStrength,
                };
                const dpr = resolvePixelRatio(typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1, qualityScale);
                // 屏幕密度（设备像素 / 世界单位）= 对象 RT 尺寸的**唯一基准**，与主相机共用同一套 cover 语义
                //（object-range.screenScalePx 与 player.applyCover 共用 coverRange）。窗口 resize 时用
                // `player.screenScalePx()` 重算同一个量，**不得**另起一套「视口 × dpr 预算」。
                const screenScale = screenScalePx(desc.orthogonal.width, desc.orthogonal.height, vw, vh, dpr);
                // 隔离对象的尺寸表（挂载期唯一来源）：世界尺寸 = 未钳制 |size × 世界 scale|（含父链；缺 size 按纹理
                // 像素兜底，不得改用逐轴钳 4096 的相机范围），RT = min(源纹理长边, 4096) 等比收口、下限屏占位、按预算收窄。
                // 准入判定抽成局部谓词：下面 isolate 段（只认 image）复用同一份条件，避免两处各写一份后漂移。
                const isAdmittedImage = (o) => o.kind === 'image'
                    && effectiveVisible.get(o.id) !== false
                    && (effectChains.get(o.id)?.length ?? 0) > 0;
                // util 层（v0.8.2 F2）：有链才隔离；world 按 utilWorldSize（project/fullscreen=场景，其余=size×|scale|）。
                const isAdmittedUtil = (o) => o.kind === 'util'
                    && effectiveVisible.get(o.id) !== false
                    && (effectChains.get(o.id)?.length ?? 0) > 0;
                // puppet 对象也参与隔离：WE 的 puppet 效果链在**贴图空间**合成（内容 = 对象贴图平面），
                // 输出直接当网格贴图；人物网格仍在主场景按骨骼动画绘制（player 的 puppet 隔离条目无合成 quad）。
                const isPuppetRendered = (o) => o.kind === 'image' && puppetMeshes.has(o.id);
                // 带类型谓词，filter 后仍收窄成 SceneImageObject（下面要读 size）。
                const isIsolatedImage = (o) => isAdmittedImage(o);
                const isolateItems = desc.objects
                    .filter(isIsolatedImage)
                    .map((o) => {
                    const tex = backgroundTextures.get(o.id);
                    const s = o.scale;
                    const w = (o.size?.[0] ?? tex?.image?.width ?? 1) * s[0];
                    const h = (o.size?.[1] ?? tex?.image?.height ?? 1) * s[1];
                    return {
                        objId: o.id, worldW: Math.abs(w), worldH: Math.abs(h),
                        source: sourcePixelsFromTexture(tex),
                        // puppet 的效果链输出是**贴图**（人物按纹理采样），RT 用源分辨率才不糊：
                        // 预算只压缩它的升级幅度会先把人物贴图降采样（用户反馈「人物没桌面清晰」）。
                        puppet: isPuppetRendered(o),
                    };
                });
                const budgetScale = fitIsolatedBudget(
                // puppet 不参与隔离预算：它的链输出是**贴图**（人物按纹理采样），预算压缩会先把人物
                // 贴图降采样 ⇒ 人物比桌面糊（Laplacian 5.60 vs WE 7.16，提到源分辨率后 6.84）。
                // 数量少（单场景 1~3 个）且体积上限 = 源纹理，单独承担；resize 期同口径（见 budgetedIds）。
                isolateItems.filter((it) => !it.puppet), screenScale);
                const isolatedSizes = new Map(isolateItems.map((it) => [it.objId, {
                        rt: isolatedRtSize(it.worldW, it.worldH, screenScale, it.source, it.puppet ? {} : { budgetScale }),
                        worldW: it.worldW, worldH: it.worldH,
                    }]));
                // 源纹理尺寸表（键 = 对象 id）：与挂载期的尺寸计算**同一份数据**，resize 期同源复用（不重算）。
                // 粒子对象不在表内 ⇒ 源未知 ⇒ 回退屏占位。
                const sourceOf = new Map(isolateItems.map((it) => [it.objId, it.source]));
                // util 层**不参与**隔离预算（spec §2.2）：RT 恒为屏占位，不挤占 image 的 4096 升级幅度。
                const utilSizes = new Map();
                for (const o of desc.objects) {
                    if (!isAdmittedUtil(o))
                        continue;
                    const world = utilWorldSize(o.layerKind, o.size, [o.scale[0], o.scale[1]], desc.orthogonal.width, desc.orthogonal.height);
                    utilSizes.set(o.id, { rt: objectRtSize(world.w, world.h, screenScale), worldW: world.w, worldH: world.h });
                }
                // isolate 的键 = scene.json 的**对象 id**（值里的 objectId 同值）：player 的隔离条目（attachIsolated）
                // 与 ObjectEffectStage 用同一把键 ⇒ 三者同键空间，没有「对象 id → 图层计数器 id」翻译层，也就不会撞键。
                const isolate = new Map();
                // resize 期预算输入集合 = 挂载期 isolateItems 的同一个集合（只有 image）。util/particle/text
                // 的 RT 恒按屏占位，计入预算会在一次 resize 后把 image 的升级幅度挤回去。
                const budgetedIds = new Set();
                // isolate 准入 = 「有链」：线性链与具名 RT 图链都由 ObjectEffectStage 建 runner 与计划执行。
                for (const obj of desc.objects) {
                    // 静态隐藏的对象不隔离：隔离会给它建对象 RT + 合成 quad ⇒ 本应隐藏的层又画回来。
                    if (effectiveVisible.get(obj.id) === false)
                        continue;
                    const chains = effectChains.get(obj.id);
                    // 无链 → 早退（effectChains 只在链非空时入表）。
                    if (!chains || chains.length === 0)
                        continue;
                    if (obj.kind === 'image') {
                        // puppet 也走隔离：效果链在贴图空间合成（见 isPuppetRendered 注释），标记给 player 建
                        // 「无合成 quad 的 puppet 隔离条目」。
                        if (!isAdmittedImage(obj))
                            continue;
                        // 尺寸取自上面的 isolateItems 段（同条件、同口径）；此处只做键空间转换。
                        const sized = isolatedSizes.get(obj.id);
                        // 条件同 isAdmittedImage ⇒ 正常走不到这里；真漂移了**不得**悄悄不隔离：那会让「有链的
                        // 对象」退化成直渲（比给它一张小 RT 更违背「只升不降」）。
                        if (!sized)
                            continue;
                        isolate.set(obj.id, {
                            objectId: obj.id,
                            rtWidth: sized.rt.width, rtHeight: sized.rt.height,
                            worldW: sized.worldW, worldH: sized.worldH,
                            ...(isPuppetRendered(obj) ? { puppet: true } : {}),
                        });
                        // puppet RT 不参与预算（resize 期同口径，见 ObjectEffectStage.onViewportResize）。
                        if (!isPuppetRendered(obj))
                            budgetedIds.add(obj.id);
                    }
                    else if (obj.kind === 'particle') {
                        const p = particles.get(obj.id);
                        if (!p)
                            continue;
                        let spec = {};
                        try {
                            spec = JSON.parse(p.specJson);
                        }
                        catch { /* 缺省 distanceMax */ }
                        // 世界尺寸用**未钳制**的 distanceMax × 世界 scale（quad 的世界占位，也是 RT 尺寸的唯一基准）；
                        // 局部相机范围由 player 按同一世界尺寸建立（见 particleWorldSize）。
                        const s = obj.scale;
                        const world = particleWorldSize(spec, [s[0], s[1]]);
                        // RT 像素尺寸 = 屏占位（世界尺寸 × 屏幕密度），等比收口到 4096。⚠️ 粒子不进预算
                        //（isolateItems 只含 image）、RT 恒用屏占位口径而不按源纹理升级（见 AGENT.md §7.36②）。
                        const rt = objectRtSize(world.w, world.h, screenScale);
                        isolate.set(obj.id, {
                            objectId: obj.id,
                            rtWidth: rt.width, rtHeight: rt.height,
                            worldW: Math.abs(world.w), worldH: Math.abs(world.h),
                        });
                    }
                    else if (obj.kind === 'text') {
                        // text 世界尺寸取装配期实测布局（时钟变宽时保持装配期尺寸，见 spec D1 边界）。
                        const layer = textLayers.get(obj.id);
                        if (!layer?.size)
                            continue;
                        const world = textWorldSize(layer.size, [obj.scale[0], obj.scale[1]]);
                        // 源分辨率下限 = 布局 canvas 像素（与 image 的 source 口径同源）：只按屏占位会把小字号
                        // 文本降到几十像素再跑效果链，blur 半径相对笔画过强 ⇒ 文字糊成一团（Spider Man 日期/时钟）。
                        const source = { width: layer.size[0], height: layer.size[1] };
                        const rt = isolatedRtSize(world.w, world.h, screenScale, source);
                        sourceOf.set(obj.id, source);
                        isolate.set(obj.id, {
                            objectId: obj.id,
                            rtWidth: rt.width, rtHeight: rt.height,
                            worldW: world.w, worldH: world.h,
                        });
                    }
                    else if (obj.kind === 'util') {
                        // 尺寸取自 utilSizes（同一份计算，RT = 屏占位、不进预算）；此处的 chains 早退已保证有链。
                        const sized = utilSizes.get(obj.id);
                        if (!sized)
                            continue;
                        isolate.set(obj.id, {
                            objectId: obj.id,
                            rtWidth: sized.rt.width, rtHeight: sized.rt.height,
                            worldW: sized.worldW, worldH: sized.worldH,
                        });
                    }
                }
                // 装配前的最后一道闸：丢失则绝不安装 player（装上就是无人回收的僵尸帧循环 + GL 资源）。
                if (abortIfStale(gen))
                    return false;
                // 装配并启动播放。viewport 显式传真实窗口尺寸：ThreeScenePlayer 不再把 canvas 重置回场景尺寸，
                // 由 player.resize(vw,vh) 使 cover 相机按窗口宽高比裁剪（窗口比例 ≠ 场景比例时是裁切而非拉伸）。
                const assets = {
                    backgroundTextures, particles, createParticleSim, isolate, textLayers, qualityScale, worldTransforms,
                    // 绘制链路与装配期共用同一份有效可见性（含 condition/父链），player 不再用空 userProps 重判。
                    effectiveVisible,
                    puppetMeshes,
                    // SceneScript 帧钩子：脚本状态是本帧渲染的权威来源，先 tick → 应用脏写入，
                    // 再走原有的粒子/文本更新与 render。host 未就绪（quickjs 加载中/失败）时直接返回。
                    onFrame: (dt) => {
                        // 音频频谱：本帧渲染前刷新一次；runner 读同一缓冲（无音频 → null）。
                        // v0.9 P1：系统音频授权后优先用它（浏览器模式），否则回落包内 sound 的 analyser。
                        const audioSource = currentSystemAudio ?? currentAudio?.analyzer;
                        audioSource?.update();
                        currentStage?.setAudioSpectrum(audioSource?.freqData ?? null);
                        // 音频可视化条（visualizer）：与频谱同步刷新高度（无音频 → null → 归零）。
                        current?.player.updateVisualizerBars?.(audioSource?.freqData ?? null);
                        // util 快照槽门控：把 player 最近一次段边界快照同步给编排器（`_rt_FullFrameBuffer` 兜底）。
                        currentStage?.setFrameSnapshot(current?.player.currentFrameSnapshot?.() ?? null);
                        const host = currentScriptHost;
                        const loaded = current;
                        if (!host || !loaded)
                            return;
                        // 顺序契约：时间线推进/写值（先）→ 脚本 tick（覆盖）→ 应用脏写入 → 重算世界变换（最终）。
                        // 无时间线时 advance/sampleAndWrite/syncWorld 都是 no-op，与改动前逐帧一致。
                        currentTimeline?.advance(dt);
                        currentTimeline?.sampleAndWrite();
                        const dirty = host.tick(dt);
                        if (dirty.size > 0)
                            applyLayerState(dirty, layerLookup);
                        currentTimeline?.syncWorld();
                    },
                };
                // 首帧耗时：宿主注入的 onFrame 第一次被调用即「真的画出了一帧」。
                // 归属与计时都用本闭包捕获的本次 render 局部量（与出口打点同一套）。
                const userOnFrame = assets.onFrame;
                assets.onFrame = (dt) => {
                    // 视差：每帧把指针的最新值下发给 player（插值在 player 的 tickParallax 内按 dt 推进）。
                    const pointerState = pointer.target();
                    current?.player.setParallaxPointer(pointerState);
                    // 效果 shader 全局 uniform（F18）：视差跟随值读上一帧（1 帧滞后）；无 stage 不分配。
                    if (currentStage) {
                        const follow = current?.player.parallaxPointer?.() ?? pointerState;
                        currentStage.setGlobalUniforms(effectPointerUniforms(pointerState, desc.parallax, follow));
                    }
                    if (timer.firstFrameAt < 0) {
                        timer.firstFrameAt = performance.now() - timer.startedAt;
                        // 只补 firstFrameMs：沿用装配出口记下的耗时；装配还没到出口（-1）时先用首帧时刻占位，
                        // 随后的出口会用真实装配耗时纠正它。
                        succeed(id, assembledMs >= 0 ? assembledMs : timer.firstFrameAt, timer.firstFrameAt);
                    }
                    userOnFrame?.(dt);
                };
                const result = loadSceneToThree(sceneJsonWithResolvedModulation(sceneJson, desc), assets, fg, {
                    width: vw,
                    height: vh,
                });
                // 1.0 P0-3：装配被取代（或上下文丢失）⇒ 释放刚创建的 player/sim，不覆盖 current。
                if (abortIfStale(gen)) {
                    try {
                        result.player.dispose();
                    }
                    catch { /* 释放失败不掩盖作废 */ }
                    for (const sim of result.sims ?? []) {
                        try {
                            sim.free?.();
                        }
                        catch { /* ignore */ }
                    }
                    return false;
                }
                current = result;
                // 脚本/时间线写入的落点查找（对象 id → 最终显示对象）。
                const layerLookup = (objectId) => {
                    const obj = result.player.displayObject(objectId);
                    if (!obj)
                        return undefined;
                    const DEG = Math.PI / 180;
                    return {
                        object: obj,
                        sceneW: desc.orthogonal.width,
                        sceneH: desc.orthogonal.height,
                        // 位置写入统一走 player：粒子 origin 增量 / text 补 renderOffset / 隔离合成 quad（P1）。
                        updateTransform: (origin) => result.player.updateBackgroundTransform?.(objectId, {
                            origin,
                            scale: [obj.scale.x, obj.scale.y, obj.scale.z],
                            angles: [obj.rotation.x / DEG, obj.rotation.y / DEG, obj.rotation.z / DEG],
                        }) ?? false,
                    };
                };
                // 时间线动画运行时（无 animation 块 ⇒ null，零开销）。applyLocal 写进脚本状态表（与脚本同一
                // 优先级通道：时间线先写、脚本 tick 覆盖，符合 WE「脚本返回值优先于时间线」语义）；host 在
                // 下方异步创建，applyInitial 必须等它建好后再调。
                const timelineRuntime = desc.objects.some((o) => o.animations)
                    ? createTimelineRuntime({
                        desc,
                        localTransforms,
                        worldTransforms,
                        applyLocal: (writes) => currentScriptHost?.applyExternal(writes),
                        readLocal: (objectId) => currentScriptHost?.read(objectId) ?? {},
                        applyWorld: (objectId, wt) => { result.player.updateBackgroundTransform(objectId, wt); },
                    })
                    : null;
                currentTimeline = timelineRuntime;
                // 播放状态必须在脚本 init 之前初始化：init 里的 play/setFrame 不得被后续 applyInitial 写值重置（I3）。
                timelineRuntime?.primeInitial();
                // 音频可视化条（visualizer）：按家族代建（pixel-bars 用脚本 props + 对象 scale/angles）。
                for (const spec of visualizerSpecs) {
                    const num = (v, def) => (typeof v === 'number' && isFinite(v) ? v : def);
                    if (spec.family === 'pixel-bars' && spec.layout) {
                        const layout = spec.layout;
                        result.player.setPixelVisualizerBars({
                            origin: spec.origin,
                            scale: spec.scale,
                            angles: spec.angles,
                            barSize: [
                                spec.barTexture?.image?.width ?? 1,
                                spec.barTexture?.image?.height ?? 2,
                            ],
                            barWidth: layout.barWidth,
                            minBarHeight: layout.minBarHeight,
                            scaleY: layout.scaleY,
                            barPath: layout.barPath,
                            downscaleMode: layout.downscaleMode,
                            texture: spec.barTexture ?? spec.texture,
                            alignment: spec.alignment,
                            sceneW: desc.orthogonal.width,
                            sceneH: desc.orthogonal.height,
                            renderOrder: spec.renderOrder,
                            count: layout.count,
                        });
                        continue;
                    }
                    result.player.setVisualizerBars({
                        origin: spec.origin,
                        barSize: [
                            spec.texture?.image?.width ?? 4,
                            spec.texture?.image?.height ?? 4,
                        ],
                        texture: spec.texture,
                        barWidth: num(spec.props.barWidth, 0.83),
                        scaleY: num(spec.props.scaleY, 23.89),
                        originX: num(spec.props.originX, 12.67),
                        sceneW: desc.orthogonal.width,
                        sceneH: desc.orthogonal.height,
                        renderOrder: spec.renderOrder,
                    });
                }
                // 把帧内快照 capture 注入本播放器（无消费者时 active=false ⇒ 走现状路径，零回归）。
                // renderer 身份变了（换 canvas/上下文）⇒ 旧实例绑的是旧 renderer，释放后按新 renderer 重建。
                const captureRenderer = result.player.renderer;
                if (frameCapture && frameCaptureRenderer !== captureRenderer) {
                    frameCapture.dispose();
                    frameCapture = null;
                }
                if (frameCapture === null)
                    frameCapture = createFrameCapture(captureRenderer);
                frameCaptureRenderer = captureRenderer;
                result.player.setFrameCapture(frameCapture);
                // util 层内容输入（v0.8.2 T3）：passthrough 层（project/fullscreen/compose）登记帧消费者，段边界写快照。
                // solid 层内容是纯色、effectOnly（shape:"quad"）无内容 ⇒ 不登记、不参与快照槽门控。
                const utilContentIds = new Set();
                for (const objId of isolate.keys()) {
                    const obj = desc.objects.find((o) => o.id === objId);
                    if (obj?.kind === 'util' && obj.layerKind !== 'solid' && !obj.effectOnly)
                        utilContentIds.add(objId);
                }
                for (const utilId of utilContentIds)
                    result.player.registerFrameConsumer(utilId);
                // 装配 SceneScript 运行时。失败（quickjs 不可用）→ host 为 null，onFrame 直接返回，画面等于现状；
                // 绝不把脚本异常抛进帧循环。
                if (scriptSources.length > 0) {
                    // ── 动态网格：脚本 createModelData/createLayer/applyData 的落点 ──
                    // 材质表先为空、materialFor 返回兜底白图；脚本装载期收集到路径后立刻解析填表 ⇒ 最前面
                    // 1~2 帧用兜底材质，之后换真实材质。
                    const materialTable = new Map();
                    const materialPaths = new Set();
                    const fallbackMaterial = createMeshMaterial(null, null);
                    const meshRegistry = new DynamicMeshRegistry({
                        parent: result.player.scene,
                        materialFor: (p) => (p ? materialTable.get(p) ?? fallbackMaterial : fallbackMaterial),
                        onWarn: (m) => warnOnce(`mesh:${id}`, m),
                    });
                    currentMeshRegistry = meshRegistry;
                    currentScriptHost = await SceneScriptHost.create({
                        scripts: scriptSources,
                        userProperties: userProps,
                        wallpaperId: id,
                        dynamicMesh: meshRegistry,
                        onAsset: (p) => materialPaths.add(p),
                        onWarn: (m) => console.warn(`[wallpaper-engine] ${m}`),
                        // 对象级脚本的 thisLayer.getTextureAnimation → 本次 player 的精灵表控制。
                        textureAnimation: {
                            pause: (objId) => result.player.pauseSpriteSheet(objId),
                            play: (objId) => result.player.playSpriteSheet(objId),
                            stop: (objId) => result.player.stopSpriteSheet(objId),
                            isPlaying: (objId) => result.player.isSpriteSheetPlaying(objId),
                            setFrame: (objId, frame) => result.player.setSpriteSheetFrame(objId, frame),
                            getFrame: (objId) => result.player.getSpriteSheetFrame(objId),
                        },
                        // thisObject.getAnimation / thisLayer.getAnimation(name) 先查时间线播放器。
                        timeline: timelineRuntime ?? undefined,
                        // thisScene.getLayer(名字) 的解析依据（未命中的名字必须能返回 null，见 scene-script-vm）。P1
                        layerNames: Object.fromEntries(desc.objects.filter((o) => o.name.trim()).map((o) => [o.name, o.id])),
                    });
                    // 解析材质资产：material json → three 材质；纹理 `source/xxx` → materials/source/xxx.tex
                    for (const p of materialPaths) {
                        if (materialTable.has(p))
                            continue;
                        try {
                            const matRaw = await loadFile(p.endsWith('.json') ? p : `${p}.json`);
                            if (!matRaw) {
                                warnOnce(`mesh-mat:${id}:${p}`, `动态网格材质文件缺失：${p}`);
                                continue;
                            }
                            const spec = parseMeshMaterial(new TextDecoder().decode(matRaw));
                            if (!spec) {
                                warnOnce(`mesh-mat:${id}:${p}`, `动态网格材质解析失败：${p}`);
                                continue;
                            }
                            let tex = null;
                            if (spec.texturePath) {
                                // 纹理走与 resolveImageAssets **同源**的路径推导 + 路由 URL（用 Blob URL 会绕开
                                // loadTexTexture 依赖的 `/wallpapers/...` 路由与 .tex 解码链路）。
                                const texPath = resolveTexPath(p, spec.texturePath);
                                tex = await loadTexTexture(sceneAssetUrl(id, texPath));
                                if (!tex)
                                    warnOnce(`mesh-tex:${id}:${texPath}`, `动态网格纹理加载失败：${texPath}（白图兜底）`);
                                else
                                    currentExtraTextures.push(tex); // P0-4：动态网格纹理随装配释放
                            }
                            const mat = createMeshMaterial(spec, tex);
                            materialTable.set(p, mat);
                            // 回填：脚本 init 期已建好的 mesh 此刻还挂着兜底白图材质（材质解析是异步的）。
                            meshRegistry.setMaterialForPath(p, mat);
                        }
                        catch { /* 单个材质失败 → 保持兜底白图，不影响其他网格 */ }
                    }
                    if (currentScriptHost) {
                        scriptClick = () => currentScriptHost?.click();
                        scriptClickTarget = fg;
                        // 生产不可达（背景层 pointer-events:none）；按 2026-10-20 产品决策不转发点击，
                        // 该监听只服务 e2e/harness（GUI 内点击循环为已知边界）。
                        fg.addEventListener?.('click', scriptClick);
                        console.log(`[three] scene scripts id=${id} collected=${scriptSources.length} loaded=${currentScriptHost.scriptCount} active=${currentScriptHost.activeCount} meshes=${meshRegistry.modelCount} materials=${materialTable.size}`);
                    }
                }
                // 时间线运行时需要 LayerStateTable 作为写入通道：无脚本场景也建一个空 host
                //（SceneScriptHost.create([]) 不初始化 quickjs，只提供状态表）。
                if (!currentScriptHost && timelineRuntime) {
                    currentScriptHost = await SceneScriptHost.create({ scripts: [], userProperties: userProps });
                }
                // SceneScript 宿主的创建/材质解析也是 await：丢失则连宿主带 player 一起作废。
                if (abortIfStale(gen))
                    return false;
                // 时间线初始值：装配完成时求值一次（startPaused 取第 0 帧；其余从第 0 帧开始自动播放），
                // 在媒体初始派发前落地，首帧即正确。状态已在脚本 init 前 primeInitial，这里只写值（I3）。
                if (timelineRuntime) {
                    timelineRuntime.applyInitial();
                    applyLayerState(currentScriptHost?.drainDirty() ?? new Map(), layerLookup);
                    // 顺序契约：applyLayerState 把脚本口径的**本地** origin/scale 直接写进 three 对象，
                    // 会覆盖 applyInitial 刚算好的世界值 ⇒ 首帧前必须再 syncWorld 一次。
                    timelineRuntime.syncWorld();
                }
                // ── 媒体集成：初始事件（无会话 = stopped，立即隐藏媒体层，避免白框闪烁）────────────
                // 装配期同步派发 status + playback(stopped)，并在首帧前应用脏写入：媒体层不会先画一帧
                // 白色占位再消失。之后由 1s 轮询驱动 status/playback/properties/thumbnail。
                // 封面：快照只提供 rev 通知；字节拉取/解码/取色/共享纹理更新在本闭包内异步完成，成功后直接
                // 把真实调色板派发给 SceneScriptHost（编排的 onThumbnail 返回 null ⇒ 不先派中性色）。
                // 只有封面纹理、没有脚本的壁纸同样要轮询（用空 host 吸收事件）。
                if (sceneNeedsMedia(desc) && (currentScriptHost || mediaThumbnailObjects.size > 0)) {
                    const scriptHost = currentScriptHost;
                    let mediaSession = null;
                    let thumbnailSeq = 0;
                    const lookup = (objectId) => {
                        const obj = result.player.displayObject(objectId);
                        return obj ? { object: obj, sceneW: desc.orthogonal.width, sceneH: desc.orthogonal.height } : undefined;
                    };
                    const neutral = () => ({
                        hasThumbnail: false,
                        primaryColor: NEUTRAL_MEDIA_PALETTE.primary,
                        secondaryColor: NEUTRAL_MEDIA_PALETTE.secondary,
                        tertiaryColor: NEUTRAL_MEDIA_PALETTE.tertiary,
                        textColor: NEUTRAL_MEDIA_PALETTE.text,
                        highContrastColor: NEUTRAL_MEDIA_PALETTE.highContrast,
                    });
                    const dispatchThumbnail = (payload) => {
                        try {
                            scriptHost?.mediaThumbnail(payload);
                        }
                        catch { /* 脚本回调异常不阻断纹理链路 */ }
                    };
                    // 封面纹理切换：有系统封面 → 共享封面纹理；无封面 → 对象自身默认纹理（WE 占位图语义，
                    // 而不是共享源的 1×1 白）。无默认图的对象的 map 恒为共享源，随 setImage 自动更新 ⇒ 不切换。
                    const syncMediaCover = (hasThumbnail) => {
                        if (mediaCoverTargets.length === 0)
                            return;
                        for (const sw of mediaCoverSwitches({
                            targets: mediaCoverTargets,
                            thumbnail: mediaThumbnailSource?.texture ?? null,
                            hasThumbnail,
                        })) {
                            result.player.setBackgroundTexture?.(sw.objectId, sw.texture);
                        }
                    };
                    /** teardown/换壁纸/切歌后迟到的响应一律丢弃（序号 + 当前编排身份双保险）。 */
                    const stale = (seq) => seq !== thumbnailSeq || currentMedia !== mediaSession;
                    const loadThumbnail = async (rev) => {
                        const seq = ++thumbnailSeq;
                        let bitmap;
                        try {
                            if (typeof createImageBitmap !== 'function')
                                throw new Error('createImageBitmap unavailable');
                            const resp = await fetch(nowPlayingThumbnailUrl(rev));
                            if (!resp.ok)
                                throw new Error('thumbnail http ' + resp.status);
                            // 方向：ImageBitmap 上传忽略 texture.flipY（见 tex-loader.ts），必须在解码时翻转。
                            bitmap = await createImageBitmap(await resp.blob(), { imageOrientation: 'flipY' });
                        }
                        catch {
                            // 拉取/解码失败：中性色 + 空纹理。**不计入媒体轮询的 failures**（那套退避只归快照轮询）。
                            if (stale(seq))
                                return;
                            mediaThumbnailSource?.setImage(null);
                            syncMediaCover(false);
                            dispatchThumbnail(neutral());
                            return;
                        }
                        // 非采纳分支（序号过期）：解码出的 bitmap 必须主动释放。
                        if (stale(seq)) {
                            bitmap.close();
                            return;
                        }
                        // 无封面对象（只有脚本的场景）也照常取色派发，只是 bitmap 不进任何纹理源。
                        const source = mediaThumbnailSource;
                        if (source)
                            source.setImage(bitmap); // 所有权转移：替换/dispose 由纹理源关闭
                        // 新封面立即上屏（取色在之后异步做，不阻塞画面更新）。
                        syncMediaCover(true);
                        try {
                            const palette = await paletteFromImage(bitmap);
                            if (stale(seq))
                                return;
                            dispatchThumbnail({
                                hasThumbnail: true,
                                primaryColor: palette.primary,
                                secondaryColor: palette.secondary,
                                tertiaryColor: palette.tertiary,
                                textColor: palette.text,
                                highContrastColor: palette.highContrast,
                            });
                        }
                        catch {
                            // 取色失败不丢可用封面：保留 bitmap，只派中性调色板（失败开放）。
                            if (stale(seq))
                                return;
                            dispatchThumbnail({ ...neutral(), hasThumbnail: true });
                        }
                        finally {
                            // 未被纹理源收养的 bitmap：取色后释放（采纳分支由源在替换/dispose 时关闭）。
                            if (!source)
                                bitmap.close();
                        }
                    };
                    const host = {
                        mediaStatus: (enabled) => scriptHost?.mediaStatus(enabled),
                        mediaPlayback: (state) => scriptHost?.mediaPlayback(state),
                        mediaProperties: (properties) => scriptHost?.mediaProperties(properties),
                        mediaThumbnail: (thumb) => scriptHost?.mediaThumbnail(thumb),
                        applyExternal: (writes) => scriptHost?.applyExternal(writes),
                        drainDirty: () => scriptHost?.drainDirty() ?? new Map(),
                    };
                    const orchestration = createMediaOrchestration({
                        host,
                        bindings: currentScriptBindings,
                        createInput: createMediaInput,
                        applyDirty: (dirty, lookupFn) => { applyLayerState(dirty, lookupFn); },
                        lookup,
                        getEnabled: () => mediaIntegrationEnabled,
                        onThumbnail: (payload) => {
                            if (!payload.hasThumbnail) {
                                thumbnailSeq += 1; // 作废在途请求（无封面 ⇒ 不显示旧图）
                                mediaThumbnailSource?.setImage(null);
                                syncMediaCover(false);
                                dispatchThumbnail(neutral());
                                return null;
                            }
                            void loadThumbnail(payload.rev);
                            return null;
                        },
                        inputOptions: { pageTitle: () => (typeof document !== 'undefined' ? document.title : '') },
                    });
                    mediaSession = orchestration;
                    currentMedia = orchestration;
                    orchestration.setPaused(paused); // 暂停中装配：派发初始事件但不启动轮询
                    orchestration.start();
                }
                // ── 装配 ObjectEffectStage（对象级效果链的编排器）──────────────────────────────
                // 键空间：isolate 表的键、player 隔离条目的 id（isolatedObjects()[].id）、stage 的键**都是
                // scene.json 的对象 id**。⚠️ 不得再引入「对象 id → 图层计数器 id」翻译层：对侧一改建层条件/顺序，
                // 测试全绿而效果链静默全失效，且两个计数器都从 0 起、同一壁纸的隔离 image/particle 会撞键。
                //
                // 挂在「不参与渲染的对象类型」（缺粒子 spec/资源、音频空对象）上的效果拿不到隔离条目、无法挂链——
                // 为免静默丢弃（诊断上完全不可见），按壁纸汇总一条告警（每壁纸一条，不按对象刷屏）。
                let stage = null;
                let droppedEffects = 0;
                for (const [objId, chains] of effectChains) {
                    // 没有隔离条目 = 对象不参与渲染（缺粒子资源），并入本条汇总告警。
                    if (isolate.has(objId))
                        continue;
                    droppedEffects += chains.length;
                }
                if (droppedEffects > 0) {
                    warnOnce(`unrendered-effects:${id}`, `${droppedEffects} 条效果挂在未参与渲染的对象类型上（缺粒子资源/音频），已跳过`);
                }
                // 有对象被真正隔离才需要编排器。
                if (isolate.size > 0) {
                    stage = new ObjectEffectStage(result.player, {
                        wallpaperId: id, screenScale,
                        // 快照槽放行：util 内容层经 `allowFrameSnapshot` 显式放行；对象链门控已开启（object-effects.ts
                        // 的 ENABLE_CHAIN_FRAME_SNAPSHOT_CONSUMER = true，引用快照即登记段边界消费者）。无 util 内容层 ⇒ 不下发。
                        allowFrameSnapshot: utilContentIds.size > 0
                            ? (objId) => utilContentIds.has(objId)
                            : undefined,
                    });
                    // 顺序契约：先 setWorldSize（尺寸的唯一来源），再 setObjectChains（后者不覆盖世界尺寸）。
                    // 世界尺寸直接用 isolate 里已算好的值（同一份计算的两个消费者），不另存一份映射；键一律用对象 id。
                    for (const [objId, iso] of isolate) {
                        // 源尺寸与挂载期同一份数据（sourceOf）；未知（粒子对象/纹理未就绪）显式下发 null（统一形状）。
                        // 第 5 参 = 是否进 resize 期预算（与挂载期 isolateItems 同集合 = image）。
                        stage.setWorldSize(objId, iso.worldW, iso.worldH, sourceOf.get(objId) ?? null, budgetedIds.has(objId));
                    }
                    for (const [objId, chains] of effectChains) {
                        // 没有隔离条目的对象不挂链：挂也找不到 view，只会产生误导性的「调用顺序错误」告警且画不出内容。
                        if (!isolate.has(objId))
                            continue;
                        stage.setObjectChains(objId, chains);
                    }
                    result.player.setObjectEffectStage(stage);
                    currentStage = stage;
                }
                // 壁纸级 bloom：参数来自 scene.json general.bloom*（作者设定，非用户设置）；尺寸用画布缓冲。
                // 仅有该字段时装配（新 player 的 bloomStage 初始即 null，无需显式清除）。
                if (desc.bloom) {
                    currentBloom = createBloomStage(fg.width, fg.height, {
                        strength: desc.bloom.strength,
                        threshold: desc.bloom.threshold,
                    });
                    // 非法视口（0/NaN）时 stage 为 null：不阻断装配，但要留痕（否则 bloom 静默失效）。
                    if (!currentBloom) {
                        console.warn(`[wallpaper-engine] 壁纸 ${id} 的 bloom 视口非法（${fg.width}×${fg.height}），已跳过壁纸级 bloom`);
                    }
                    result.player.setBloomStage(currentBloom);
                }
                // 应用级 Glow：按插件设置装配（关闭时零资源）。⚠️ 必须在 isolate 块**之外** —— Glow 与「有无对象被
                // 隔离」无关；尺寸用画布缓冲，resize 由 player.resize 内部单点同步，此处不重复。
                currentGlow?.dispose();
                const glow = effectiveGlow();
                currentGlow = glow.enabled
                    ? createGlowStage(fg.width, fg.height, {
                        threshold: glow.threshold,
                        strength: glow.strength,
                    })
                    : null;
                glowSize = { width: fg.width, height: fg.height }; // 运行期「开 Glow」新建 stage 的尺寸基准
                result.player.setGlowStage(currentGlow);
                // 相机视差：配置来自 scene.json（缺省全 0 = 与加此功能前观感一致）。关闭态一律用 enabled:false
                // 的**具体配置**表达（player 据此把对象写回一次基准位），绝不传 null —— null 会让 tickParallax
                // 整体早退、不复位。
                result.player.setParallax(desc.parallax);
                pointer.install();
                // 省电：装配时若已处于暂停态（如切到后台时换壁纸）→ 直接不排程。
                if (paused)
                    result.player.pause();
                // 窗口尺寸变化 → 按新窗口比例重推 cover（对齐 wasm 路径的 window.innerWidth/Height 语义），并把新的
                // **屏幕密度**同步给效果链编排器（隔离对象 RT 随视口重设）。⚠️ 密度取自 `player.screenScalePx()`
                //（与 applyCover 同一套 state，与刚执行的 `player.resize` 天然同源）——挂载期与 resize 期各算一遍
                // 正是「RT 尺寸被 resize 打回旧口径」那类漏检的结构性原因。
                onWindowResize = () => {
                    if (!current)
                        return;
                    const { width, height } = viewportSize();
                    current.player.resize(width, height);
                    glowSize = { width: fg.width, height: fg.height }; // 运行期开 Glow 的尺寸基准随视口同步
                    currentStage?.onViewportResize(current.player.screenScalePx());
                };
                window.addEventListener('resize', onWindowResize);
                // 返回 true 之前的最后一道兜底：不得把「已丢失」的装配报告成成功（否则护栏被掀翻）。
                if (abortIfStale(gen)) {
                    // current 已被新装配覆盖时不碰它（新装配/其 teardown 负责）；仍指向本次结果才由我们释放。
                    if (current === result) {
                        current = null;
                        try {
                            result.player.dispose();
                        }
                        catch { /* 已释放 */ }
                        for (const sim of result.sims ?? []) {
                            try {
                                sim.free?.();
                            }
                            catch { /* ignore */ }
                        }
                    }
                    return false;
                }
                // 观测：确认走的是 three 路径（浏览器回归探测用）。
                console.log(`[three] scene loaded id=${id} background=${result.backgroundIds.length} particleLayers=${result.particleLayers.length} puppetLayers=${result.puppetLayers.length}`);
                // 零背景 + 零粒子 + 零 puppet → 无内容，返回 false 由 controller 走 preview 兜底（不显示空 canvas）。
                if (result.backgroundIds.length === 0
                    && result.particleLayers.length === 0
                    && result.puppetLayers.length === 0) {
                    fail(id, 'no-visible-objects', 'background=0 particleLayers=0 puppetLayers=0');
                    teardownQuietly();
                    return false;
                }
                // 打点必须在零可见对象判定**之后**：空场景不是成功。
                assembledMs = performance.now() - timer.startedAt;
                succeed(id, assembledMs, timer.firstFrameAt);
                return true;
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                console.warn('[three] scene render failed:', msg);
                fail(id, 'exception', msg);
                teardownQuietly();
                return false;
            }
        },
        // 省电：暂停/恢复当前播放器的帧循环（无播放器时只记状态，下次装配时就地应用）。
        setPaused(value) {
            paused = value;
            // 媒体轮询随暂停停/走（编排内部按启用态决定是否重启）。
            currentMedia?.setPaused(value);
            if (currentAudio)
                applyAudioPause(currentAudio, value);
            if (!current)
                return;
            if (value)
                current.player.pause();
            else
                current.player.resume();
        },
        // 媒体集成开关（面板即时生效）：关闭 → 停轮询 + 派发 stopped + 应用脏写入（媒体层立即隐藏）；
        // 打开 → 重开轮询（stop 已清 prev ⇒ 首个快照按首帧重放，暂停态由 setPaused 决定）。
        setMediaIntegration(enabled) {
            mediaIntegrationEnabled = enabled;
            currentMedia?.setEnabled(enabled);
            // 无媒体场景 / 已切走：同步最近状态的开关位，面板状态行不得显示旧的「已启用」原因。
            if (lastMediaStatus) {
                lastMediaStatus = {
                    ...lastMediaStatus,
                    enabled,
                    available: enabled ? lastMediaStatus.available : false,
                    reason: enabled ? 'no-session' : 'disabled',
                };
            }
        },
        // 画质档位：改渲染像素比后重推画布缓冲，并把新屏幕密度同步给效果链编排器（对象 RT 随其重设）。
        setQualityScale(scale) {
            qualityScale = scale;
            if (!current)
                return;
            current.player.setQualityScale(scale);
            currentStage?.onViewportResize(current.player.screenScalePx());
        },
        // 上下文丢失回调（控制器注册，见 onContextLost）：传 null 撤销，可重复设。
        setOnContextLost(cb) {
            contextLostHandler = cb;
        },
        // 应用级 Glow 的运行期参数（面板即时生效）：已装配就地重配 / 装卸 stage，不必重选壁纸。
        setGlow(patch) {
            glowOverride = { ...(glowOverride ?? {}), ...patch };
            applyGlowRuntime();
        },
        // 系统音频（v0.9 P1）：浏览器模式捕获系统/标签页音频驱动频谱；桌面 App 宿主禁用 → 返回失败码。
        async startSystemAudio() {
            if (systemAudioStarting)
                return 'error';
            systemAudioStarting = true;
            stopSystemAudioCapture();
            try {
                let cap = null;
                const result = await startSystemAudioCapture(() => {
                    if (cap && currentSystemAudio === cap)
                        currentSystemAudio = null;
                });
                if (typeof result === 'string')
                    return result;
                cap = result;
                currentSystemAudio = cap;
                return 'ok';
            }
            finally {
                systemAudioStarting = false;
            }
        },
        stopSystemAudio() {
            stopSystemAudioCapture();
        },
        // 音效开关（面板即时生效）：关 → 停声并释放 AudioContext；开 → 按上次规格重播。
        setSoundEnabled(value) {
            soundEnabledOverride = value;
            if (!value) {
                stopAudio();
                return;
            }
            // 没有装配中的场景（视频/图片/网页壁纸或已 dispose）时不得重播上一次场景的音频。
            if (!current)
                return;
            if (!currentAudio && lastAudioSpec) {
                // 沿用当前音量：运行期 override 优先，否则用装配期设置值（不跳回 1）
                startAudio(lastAudioSpec.id, lastAudioSpec.sounds, true, soundVolumeOverride ?? soundVolumeFromSettings ?? 1);
            }
        },
        // 主音量（面板即时生效）：已装配 → 立即改 masterGain；未装配 → 只记 override，下次装配应用。
        setSoundVolume(value) {
            soundVolumeOverride = value;
            currentAudio?.analyzer.setVolume(value);
        },
        // 抓帧（v0.8 首帧缓存）：读取下一帧渲染结果；未装配/不支持 → null（调用方只跳过）。
        async captureFrame() {
            return current?.player?.captureNextFrame?.() ?? null;
        },
        // 释放当前 three 播放器 + wasm 模拟器（切壁纸/卸载时防泄漏）。
        // `frameCapture` 绑定创建它的 renderer（换 renderer 时已在 render 内换绑），随本 renderer 一并释放。
        dispose() {
            renderGen += 1; // 作废在途装配（其出口检查 gen 后自行释放，见 abortIfStale）
            teardown();
            lastMediaStatus = null;
            frameCapture?.dispose();
            frameCapture = null;
            frameCaptureRenderer = null;
        },
        // 看护读接口：设置面板与 `window.__wallpaperEngine.health()` 用它取当前壁纸状态。
        getLastHealth() {
            return currentHealthId ? health.snapshot(currentHealthId) : null;
        },
        // 媒体集成状态（面板状态行）：只给 available/reason/enabled，绝不带曲目信息。
        getMediaStatus() {
            return currentMedia?.getStatus() ?? lastMediaStatus;
        },
        setOnHealth(cb) {
            healthHandler = cb;
        },
    };
}
