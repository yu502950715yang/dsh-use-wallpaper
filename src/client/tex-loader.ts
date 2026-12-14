import * as THREE from 'three';
import LZ4 from 'lz4js';
import { fetchWithRetry } from './fetch-util.js';
import { SETTINGS_DEFAULTS } from '../shared/settings-spec.js';

// Wallpaper Engine .tex 容器（TEXV0005）解析器：
//   "TEXV0005\0" + "TEXI0001\0" + 28B 头（Format/Flags/TextureW/TextureH/ImageW/ImageH/UnkInt0）
//   + "TEXB0001|0002\0" + imageCount(i32) + 每 image: mipmapCount(i32)
//   + 每 mipmap: V2: width height isLZ4 decompressedBytes bytesLen + 数据 / V1: width height bytesLen + 数据
// mipmap 数据为 LZ4 block 或未压缩；本模块负责解压为原始像素/块数据。

// TexFormat 枚举（真实格式，与 RePKG 逆向一致）
export const TEX_FORMAT = {
  RGBA8888: 0,
  DXT5: 4,
  DXT3: 6,
  DXT1: 7,
  RG88: 8,
  R8: 9,
} as const;

// FreeImage 格式枚举（TEXB0003+ 容器的 ImageFormat 字段，与 RePKG 一致）
export const FIF = {
  JPEG: 2,
  PNG: 13,
  WEBP: 21,
} as const;

// fourCC → three/WebGL 压缩纹理格式常量。
// DXT1/3/5 对应 EXT_texture_compression_s3tc；BC4/BC5 用 three 的 CompressedPixelFormat 常量
//（RED_RGTC1=0x8dbb、SIGNED_RED_RGTC1=0x8dbc、RED_GREEN_RGTC2=0x8dbd、SIGNED_RED_GREEN_RGTC2=0x8dbe，是 0x8d 而非 0x8f）。
const FORMAT_MAP: Record<string, number> = {
  DXT1: 0x83f1, DXT3: 0x83f2, DXT5: 0x83f3,
  BC4U: 0x8dbb, BC4S: 0x8dbc, BC5U: 0x8dbd, BC5S: 0x8dbe,
};

export function glFormatForDds(fourCC: string): number {
  return FORMAT_MAP[fourCC] ?? 0;
}

// TexFormat 枚举值 → three 压缩纹理格式（仅压缩格式，非压缩格式走 DataTexture 分支）
const FORMAT_TO_GL: Record<number, number> = {
  [TEX_FORMAT.DXT1]: 0x83f1,
  [TEX_FORMAT.DXT3]: 0x83f2,
  [TEX_FORMAT.DXT5]: 0x83f3,
};

export interface TexMipmap {
  width: number;
  height: number;
  // 已解压的原始数据（独立 ArrayBuffer，非输入视图）。TS 5.9 泛型化后需显式标注 ArrayBuffer 背景：
  // Blob/DataTexture 等 DOM API 不接受 ArrayBufferLike（含 SharedArrayBuffer）背景的视图。
  data: Uint8Array<ArrayBuffer>;
}

export interface TexInfo {
  width: number;        // ImageWidth（实际图像尺寸）
  height: number;       // ImageHeight
  textureWidth: number; // 纹理尺寸（可能大于 ImageSize）
  textureHeight: number;
  format: number;       // TexFormat 枚举值
  flags: number;
  imageFormat?: number; // TEXB0003+ 容器的 FreeImage 格式（mipmap 数据为 JPEG/PNG 编码）
  mipmaps: TexMipmap[]; // 全部 image 的所有 mipmap（按文件顺序）
  // 精灵表（flags 位 2）动画段（TEXS000x）解析结果；非精灵表/解析失败 → undefined。
  sprite?: TexSpriteInfo;
}

// 精灵表动画信息（TEXS000x 段）：帧数 + 网格布局（帧宽高由第一帧的 xAxis/yAxis 像素长度得出）。
export interface TexSpriteInfo {
  frames: number;
  cols: number;
  rows: number;
  /** 首帧时长（秒）；<=0 / 缺失 = 未知（调用方保持 1fps 旧语义）。 */
  frametime?: number;
}

function readI32(buf: Uint8Array, pos: number): number {
  return buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16) | (buf[pos + 3] << 24);
}

function readF32(buf: Uint8Array, pos: number): number {
  return new DataView(buf.buffer as ArrayBuffer, buf.byteOffset + pos, 4).getFloat32(0, true);
}

function ascii(buf: Uint8Array, pos: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(buf[pos + i]);
  return s;
}

const MIN_LEN = 18 + 28 + 9 + 4 + 4; // magic + header + container + imageCount + mipmapCount

// ── 纹理解压预算（1.0 S3 加固，2026-11-10）──────────────────────────────────
// .tex 的 mip 记录里「解压字节数 / 宽高」都是**第三方素材自己声明的**。此前按声明的解压字节数
// 直接 new Uint8Array，恶意/损坏素材（如 64 image × 256 mip 各声明 1GB + 空载荷）可让渲染进程 OOM。
// 现在的口径：**分配大小按 format + 宽高推导**（正常素材 100% 一致，本机实测 295/295），
// 声明值只用于一致性校验；再多层预算兜底。
//
// 4 个阈值都**可通过 profile config 调整**（后期排查/适配超大素材不用改代码）：
//   texMaxMipBytes       单条 mip 解压上限（默认 512 MiB；8K RGBA 单 mip = 256 MiB）
//   texMaxTextureBytes   单纹理全部 mip 解压总和（默认 1 GiB；8K RGBA 的 LOD 链 ≈ 341 MiB）
//   texMaxMipCount       单文件 mip 总数（默认 4096；正常 ≈ 13/纹理，64 image 最多 832）
//   texMaxDimension      单 mip 宽/高上限（默认 16384；WebGL2 最大纹理尺寸，超过无法渲染）
// 配置写入 profile `cordis.patch.yml` 的 `dsh-wallpaper-engine.config`；client 启动时读回，
// 读不到/非法值一律回退这里的默认值（安全兜底，不阻断渲染）。
export interface TexBudget {
  maxMipBytes: number;
  maxTextureBytes: number;
  maxMipCount: number;
  maxDimension: number;
}

export const DEFAULT_TEX_BUDGET: Readonly<TexBudget> = Object.freeze({
  maxMipBytes: SETTINGS_DEFAULTS.texMaxMipBytes,
  maxTextureBytes: SETTINGS_DEFAULTS.texMaxTextureBytes,
  maxMipCount: SETTINGS_DEFAULTS.texMaxMipCount,
  maxDimension: SETTINGS_DEFAULTS.texMaxDimension,
});

let texBudget: TexBudget = { ...DEFAULT_TEX_BUDGET };

/** 设置解压预算（index.ts bootstrap 从 profile config 注入；缺省/非法值回退默认）。 */
export function setTexBudget(patch?: Partial<TexBudget> | null): void {
  if (!patch) { texBudget = { ...DEFAULT_TEX_BUDGET }; return; }
  const pick = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
  texBudget = {
    maxMipBytes: pick(patch.maxMipBytes, DEFAULT_TEX_BUDGET.maxMipBytes),
    maxTextureBytes: pick(patch.maxTextureBytes, DEFAULT_TEX_BUDGET.maxTextureBytes),
    maxMipCount: pick(patch.maxMipCount, DEFAULT_TEX_BUDGET.maxMipCount),
    maxDimension: pick(patch.maxDimension, DEFAULT_TEX_BUDGET.maxDimension),
  };
}

export function getTexBudget(): Readonly<TexBudget> {
  return texBudget;
}

/** 按 format + 尺寸推导解压后字节数（0 = 未知格式，调用方应拒绝 LZ4 分配）。 */
export function expectedDecompressedBytes(format: number, width: number, height: number): number {
  const b4 = (n: number): number => Math.max(1, Math.ceil(n / 4));
  switch (format) {
    case TEX_FORMAT.RGBA8888: return width * height * 4;
    case TEX_FORMAT.DXT5: return b4(width) * b4(height) * 16;
    case TEX_FORMAT.DXT3: return b4(width) * b4(height) * 16;
    case TEX_FORMAT.DXT1: return b4(width) * b4(height) * 8;
    case TEX_FORMAT.RG88: return width * height * 2;
    case TEX_FORMAT.R8: return width * height;
    default: return 0;
  }
}


// flags&0x40 变体（WE 自带颜色分级 LUT）在每条 mip 记录前多一个 u32：用载荷自洽判据择一，
// 避免标准布局被误跳（同源导出器也可能出现标准布局）。
function mipRecordOk(buf: Uint8Array, at: number): boolean {
  if (at + 20 > buf.length) return false;
  const isLZ4 = readI32(buf, at + 8);
  const decompressed = readI32(buf, at + 12);
  const bytesLen = readI32(buf, at + 16);
  return (isLZ4 === 0 || isLZ4 === 1) && decompressed >= 0 && bytesLen >= 0 && at + 20 + bytesLen <= buf.length;
}

export function parseTex(buf: Uint8Array): TexInfo | null {
  if (buf.length < MIN_LEN) return null;
  if (ascii(buf, 0, 9) !== 'TEXV0005\0') return null;
  if (ascii(buf, 9, 9) !== 'TEXI0001\0') return null;

  const format = readI32(buf, 18);
  const flags = readI32(buf, 22);
  const textureWidth = readI32(buf, 26);
  const textureHeight = readI32(buf, 30);

  // 容器魔数定位：标准布局在 46；flags&0x40 导出器（WE 自带 LUT）在 imageWidth 前
  // 多写一个 = 像素数的 u32 ⇒ 落在 50。按 magic 定位后由「容器前 12/8 字节」反推尺寸。
  let containerOffset = -1;
  let container = '';
  for (let off = 34; off <= 64; off++) {
    const m = ascii(buf, off, 9);
    if (m === 'TEXB0001\0' || m === 'TEXB0002\0' || m === 'TEXB0003\0' || m === 'TEXB0004\0') {
      containerOffset = off;
      container = m;
      break;
    }
  }
  if (containerOffset < 0) return null;
  const width = readI32(buf, containerOffset - 12);  // ImageWidth
  const height = readI32(buf, containerOffset - 8);  // ImageHeight
  // 头部 map 尺寸同样是素材声明：超上限拒绝（cropToMap 会用它推导裁剪区）
  if (width > texBudget.maxDimension || height > texBudget.maxDimension) return null;

  const v2 = container === 'TEXB0002\0';
  const v3plus = container === 'TEXB0003\0' || container === 'TEXB0004\0';

  let pos = containerOffset + 9;
  const imageCount = readI32(buf, pos);
  if (imageCount <= 0 || imageCount > 64) return null;
  pos += 4;

  // TEXB0003/0004：imageCount 后紧跟 FreeImage 格式；V4 再跟逐 mip 扩展开关
  let imageFormat: number | undefined;
  let v4MipExtension = false;
  if (v3plus) {
    imageFormat = readI32(buf, pos);
    pos += 4;
    if (container === 'TEXB0004\0') {
      // =1：每条 mip 前有 param1/2 + null 结尾 condition JSON + param3（编辑器显隐条件）
      if (pos + 4 > buf.length) return null;
      v4MipExtension = readI32(buf, pos) === 1;
      pos += 4;
    }
  }

  const mipmaps: TexMipmap[] = [];
  // S3 预算（跨 image 累计）：mip 总数 + 解压字节总量，见 DEFAULT_TEX_BUDGET 注释
  let totalMips = 0;
  let totalDecompressed = 0;
  for (let img = 0; img < imageCount; img++) {
    if (pos + 4 > buf.length) return null;
    const mipmapCount = readI32(buf, pos);
    if (mipmapCount <= 0 || mipmapCount > 256) return null;
    pos += 4;
    for (let m = 0; m < mipmapCount; m++) {
      if (v4MipExtension) {
        if (pos + 8 > buf.length) return null;
        pos += 8;
        while (pos < buf.length && buf[pos] !== 0) pos++;
        pos += 1 + 4;
        if (pos > buf.length) return null;
      }
      // flags&0x40 变体：记录前多一个 u32（只在 V2+ 有该布局，V1 无 LZ4 字段）
      let extra = 0;
      if ((flags & 0x40) !== 0 && (v2 || v3plus)
        && !mipRecordOk(buf, pos) && mipRecordOk(buf, pos + 4)) extra = 4;
      const at = pos + extra;
      const fieldLen = v2 || v3plus ? 20 : 12;
      if (at + fieldLen > buf.length) return null;
      const mw = readI32(buf, at);
      const mh = readI32(buf, at + 4);
      let isLZ4 = 0;
      let decompressedBytes = 0;
      let bytesLen: number;
      if (v2 || v3plus) {
        // V2/V3/V4 的 mipmap 记录结构一致：width height isLZ4 decompressedBytes bytesLen
        isLZ4 = readI32(buf, at + 8);
        decompressedBytes = readI32(buf, at + 12);
        bytesLen = readI32(buf, at + 16);
      } else {
        bytesLen = readI32(buf, at + 8);
      }
      pos = at + fieldLen;
      if (mw <= 0 || mh <= 0 || bytesLen < 0) return null;
      // S3：宽高来自素材声明，先受尺寸上限约束（下面的 expected 由它推导，不能直接信）
      if (mw > texBudget.maxDimension || mh > texBudget.maxDimension) return null;
      if (pos + bytesLen > buf.length) return null;
      const payload = buf.subarray(pos, pos + bytesLen);
      pos += bytesLen;
      totalMips += 1;
      if (totalMips > texBudget.maxMipCount) return null;
      if (isLZ4) {
        // 分配大小按 format + 宽高推导（正常素材 100% 与声明一致，本机实测 295/295）；
        // 声明与推导不符 ⇒ 视为异常素材拒绝，绝不按声明值分配。
        const expected = expectedDecompressedBytes(format, mw, mh);
        if (expected <= 0) return null;
        if (expected > texBudget.maxMipBytes) return null;
        if (decompressedBytes !== expected) return null;
        if (bytesLen === 0) return null; // 空载荷不可能解压出数据（S3 炸弹形态）
        totalDecompressed += expected;
        if (totalDecompressed > texBudget.maxTextureBytes) return null;
        const data = lz4Decompress(payload, expected);
        if (data.length !== expected) return null; // 数据不足/损坏 ⇒ 整纹理拒绝（走降级链）
        mipmaps.push({ width: mw, height: mh, data });
      } else {
        // 非 LZ4：编码图像/视频载荷是压缩流，不适用「像素尺寸」口径，仍按 bytesLen 计预算
        const encoded = imageFormat === FIF.JPEG || imageFormat === FIF.PNG || imageFormat === FIF.WEBP
          || (flags & FLAG_VIDEO) !== 0;
        if (encoded) {
          totalDecompressed += bytesLen;
          if (totalDecompressed > texBudget.maxTextureBytes) return null;
          mipmaps.push({ width: mw, height: mh, data: new Uint8Array(payload) });
        } else {
          // 载荷长度同样不可信：按 format+宽高推导，不足即拒绝（多出的字节不保留）
          const expected = expectedDecompressedBytes(format, mw, mh);
          if (expected <= 0 || expected > texBudget.maxMipBytes) return null;
          if (bytesLen < expected) return null;
          totalDecompressed += expected;
          if (totalDecompressed > texBudget.maxTextureBytes) return null;
          mipmaps.push({ width: mw, height: mh, data: new Uint8Array(payload.subarray(0, expected)) });
        }
      }
    }
  }
  if (mipmaps.length === 0) return null;
  // 精灵表（flags 位 2）：mip 循环之后紧跟 TEXS000x 动画段，记录**真实帧数**与每帧 uv。不解析就只能按
  //「纹理宽/高」猜帧数（8×8 精灵表被当单帧采样 → 每个粒子画出一整片网格亮点，见 parseSpriteSection）。
  const first = mipmaps[0];
  const sprite = (flags & FLAG_SPRITE) !== 0
    ? parseSpriteSection(buf, pos, first.width, first.height)
    : undefined;
  return { width, height, textureWidth, textureHeight, format, flags, imageFormat, mipmaps, sprite };
}

// 解析 TEXV0005 的精灵表动画段（TEXS000x，紧跟在全部 image/mip 数据之后；对齐 open-wallpaper-engine
// `TexImageParser.cpp::ParseHeader` 的 sprite 分支）：
//   TEXS000x(9B, 尾随 NUL) + frameCount(i32) + [atlasW, atlasH](i32×2, texs>=3)
//   + 每帧: imageId(i32) + frametime(f32) + (x, y, xAxis0, xAxis1, yAxis0, yAxis1)
//           （texs==1 → 6×i32 像素；否则 6×f32 像素）
// 本函数只取「帧数 + 网格列/行数」：帧像素尺寸 = 第一帧 xAxis/yAxis 的欧氏长度，网格 = mip0 尺寸 / 帧尺寸
// （校验 cols×rows ≥ frames，装不下则视为不是规则精灵表 → undefined）。
//
// 为什么必须解析：精灵表纹理的 mip0 是**整张表**，只按 `frameCountFromDims(宽,高)=1` 判定时，
// 粒子 shader 会把整张表当**一帧**采样 → 单个粒子渲染出整片帧网格的亮点（additive 下叠成全屏泛光）。
// 任何越界/非法字段 → undefined（回退旧的宽高推导语义，绝不抛）。
export function parseSpriteSection(
  buf: Uint8Array,
  pos: number,
  mipWidth: number,
  mipHeight: number,
): TexSpriteInfo | undefined {
  if (!Number.isFinite(pos) || pos < 0 || pos + 13 > buf.length) return undefined;
  const stamp = ascii(buf, pos, 9);
  if (!stamp.startsWith('TEXS000')) return undefined;
  const texs = Number(stamp.slice(4, 8));
  if (!Number.isFinite(texs) || texs < 1 || texs > 9) return undefined;
  let p = pos + 9;
  const frames = readI32(buf, p);
  p += 4;
  if (frames <= 0 || frames > 4096) return undefined;
  if (texs >= 3) p += 8; // atlas 尺寸（未使用：帧几何取自每帧 xAxis/yAxis）
  const intCoords = texs === 1;
  const coord = (): number => {
    const v = intCoords ? readI32(buf, p) : readF32(buf, p);
    p += 4;
    return v;
  };
  if (p + 8 + 24 > buf.length) return undefined;
  coord(); // imageId
  const frametime = coord(); // frametime（秒，GIF 模板 40 帧约 0.06）
  coord(); coord(); // x, y（帧左上角像素坐标）
  const ax0 = coord();
  const ax1 = coord();
  const ay0 = coord();
  const ay1 = coord();
  const frameW = Math.hypot(ax0, ax1);
  const frameH = Math.hypot(ay0, ay1);
  if (!(frameW > 0) || !(frameH > 0)) return undefined;
  const cols = Math.max(1, Math.round(mipWidth / frameW));
  const rows = Math.max(1, Math.round(mipHeight / frameH));
  // 网格装不下全部帧（GIF 等非规则精灵表）→ 不按精灵表处理（对齐 owe 的保守判断）。
  if (cols * rows < frames) return undefined;
  const info: TexSpriteInfo = { frames, cols, rows };
  if (Number.isFinite(frametime) && frametime > 0) info.frametime = frametime;
  return info;
}

// LZ4 block 解压（Wallpaper Engine .tex 内嵌为 LZ4 block，非 frame 格式）
function lz4Decompress(src: Uint8Array, decompressedSize: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(decompressedSize);
  const n = LZ4.decompressBlock(src, out, 0, src.length, 0);
  return n === decompressedSize ? out : out.subarray(0, Math.min(n, decompressedSize));
}

// 基础层 mip = 全分辨率（mip[0]）：选「宽度 ≤2048 的最大级」做下采样时，场景/视口需要更高分辨率
// 就要**放大**该纹理 → 画面整体发糊。统一取 mip[0]（解压后的原始尺寸）使背景/粒子纹理保持原始分辨率。
// 本仓库 three 页面所有纹理均经 textureFromTex 处理；mipmaps 非空（parseTex 空 → null）故 mip[0] 恒存在。

// TEXV0005 flags 的 sprite 位（对齐 wasm/src/tex.rs `FLAG_SPRITE = 1 << 2` /
// open-wallpaper-engine `TexFlagEnum::sprite`）：精灵表纹理的 mip0 是**整张表**，头部 map 尺寸
// 只是其中一格 → **不可裁剪**（当前无精灵 UV 偏移支持，保持整表行为）。
const FLAG_SPRITE = 1 << 2;

// TEXV0005 flags 的 clampuvs 位（值 2，bit 1）—— 决定采样 wrap 模式。位定义（逐字对齐参考实现
// `research/.lwe/src/WallpaperEngine/Data/Assets/Texture.h:88-98`）：NoInterpolation=1（bit 0）、
// ClampUVs=2（bit 1，★ 本常量）、IsGif=4（bit 2，本文件 FLAG_SPRITE）、ClampUVsBorder=8（bit 3）、
// Video=32（bit 5）、AlphaChannelPriority=524288（bit 19）。flags 的来源是 **.tex 文件头本身**
//（`TextureParser.cpp:196` 读入 `header.flags`），与 scene.json / material.json 无关。
const FLAG_CLAMP_UVS = 1 << 1;
// flags bit 0 NoInterpolation：WE 用 NEAREST（像素风素材），与默认线性采样相反。
const FLAG_NO_INTERPOLATION = 1 << 0;

// ⚠️ 已知未实现（wrap 修复**刻意不碰**）：
//   · bit 0 `NoInterpolation`：WE 用 NEAREST（`CTexture.cpp:185-191`）—— 已由 applySampling 消费
//     （带该位的像素风纹理走 Nearest + mip，不再被无条件线性插值）。
//   · bit 3 `ClampUVsBorder`：WE 对**渲染目标**用 GL_CLAMP_TO_BORDER（`CFBO.cpp:29-31`）；磁盘 .tex 在参考
//     实现里只有 ClampUVs 分支、该位落到 else 的 REPEAT（`CTexture.cpp:177-183`），three 亦无对应常量 ⇒ 视作 REPEAT。
//   · bit 19 `AlphaChannelPriority`：R8/RG88 的「alpha 写在 G/R 通道」语义，权威来源是该位，现由
//     `EffectRunner` 按调用方路径传 `{ alphaPriority: false }` 推断（效果槽语义）。

// 2 的幂填充裁剪（与 wasm/src/tex.rs `crop_to_map` 同源语义）：TEXV0005 的 **mip 记录尺寸**（w/h）若不裁剪
// 就是**上传尺寸**（2 的幂，如 4096×2048），而头部 @34/@38 的 width/height 是**逻辑内容宽高**（如 2400×1555）：
// 内容在 mip0 **左上角**，右侧/底部是 2 的幂填充（黑/透明）。不裁剪就把整张上传纹理当 UV 0-1 采样 ⇒
// 内容只出现在 quad 的左上 map/mip 比例区域、右侧/底部露出填充黑边（quad 尺寸与场景一致、cover 相机也正确，
// 问题在纹理内容域）；「size 缺省回退纹理宽高」的对象还会拿到错误的世界尺寸。
// 裁剪后纹理尺寸 = 头部记录的内容宽高 → UV 0-1 恰好是内容，与 wasm 渲染路径（crop_to_map）产出一致。
// 无填充（map ≥ mip）/ sprite / map 非法（0）→ 原样返回（不复制数据，零开销）。
export function cropToMap(
  data: Uint8Array<ArrayBuffer>,
  mipWidth: number,
  mipHeight: number,
  mapWidth: number,
  mapHeight: number,
  format: number,
  flags: number,
): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  const valid = Number.isFinite(mapWidth) && Number.isFinite(mapHeight) && mapWidth > 0 && mapHeight > 0;
  const cw = valid ? Math.min(Math.floor(mapWidth), mipWidth) : mipWidth;
  const ch = valid ? Math.min(Math.floor(mapHeight), mipHeight) : mipHeight;
  // ⚠️ sprite 位（`flags & 4`）刻意不裁：精灵表按整幅 mip 的帧网格寻址，裁 padding 会让帧坐标错位。
  // 真实残留是**无法表达「内容域偏移」**（`(内容,内容,打包,打包)`，mesh-shaders.ts:26-32）；本实现每个分支
  // 只报一个 `(w,h)` 对 ⇒「四分量同值」对它恒成立（AGENT.md §5.17）。
  if ((flags & FLAG_SPRITE) !== 0 || (cw >= mipWidth && ch >= mipHeight)) {
    return { width: mipWidth, height: mipHeight, data };
  }
  if (format === TEX_FORMAT.DXT1 || format === TEX_FORMAT.DXT3 || format === TEX_FORMAT.DXT5) {
    const blockSize = format === TEX_FORMAT.DXT1 ? 8 : 16;
    return cropCompressedToMap(data, mipWidth, mipHeight, cw, ch, blockSize);
  }
  // 非压缩格式的每像素字节数：RGBA8888=4、RG88=2、R8=1（其余按 4 处理，与既有 Rgba 兜底一致）。
  const bpp = format === TEX_FORMAT.RG88 ? 2 : format === TEX_FORMAT.R8 ? 1 : 4;
  return cropRowsToMap(data, mipWidth, mipHeight, cw, ch, bpp);
}

// 非压缩格式按行裁剪：每行取 cw×bpp 字节、取前 ch 行（内容在左上角）。
function cropRowsToMap(
  data: Uint8Array<ArrayBuffer>,
  mipWidth: number,
  mipHeight: number,
  cw: number,
  ch: number,
  bpp: number,
): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  const rowBytes = cw * bpp;
  const out = new Uint8Array(rowBytes * ch);
  for (let y = 0; y < ch; y++) {
    const src = y * mipWidth * bpp;
    const end = Math.min(src + rowBytes, data.length);
    if (src >= data.length) break;
    out.set(data.subarray(src, end), y * rowBytes);
  }
  return { width: cw, height: ch, data: out };
}

// 块压缩格式按 4×4 块阵列裁剪（BC 纹理尺寸须为 4 的倍数 → 目标宽高向上取整到 4）。
// 截取左上角块阵列；内容区外的 1-3px 冗余行/列取自原内容边缘块（无害，对齐 wasm crop_bc）。
function cropCompressedToMap(
  data: Uint8Array<ArrayBuffer>,
  mipWidth: number,
  mipHeight: number,
  cw: number,
  ch: number,
  blockSize: number,
): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  const nw = Math.ceil(cw / 4) * 4;
  const nh = Math.ceil(ch / 4) * 4;
  const srcBlockW = Math.max(1, Math.ceil(mipWidth / 4));
  const dstBlockW = nw / 4;
  const dstBlockH = nh / 4;
  const rowBytes = dstBlockW * blockSize;
  const out = new Uint8Array(rowBytes * dstBlockH);
  for (let by = 0; by < dstBlockH; by++) {
    const src = by * srcBlockW * blockSize;
    if (src >= data.length) break;
    const end = Math.min(src + rowBytes, data.length);
    out.set(data.subarray(src, end), by * rowBytes);
  }
  return { width: nw, height: nh, data: out };
}

// 纹理 v 约定（**两条，必须与消费方匹配**）：
//   · `'bottomUp'`（缺省）= **显示约定**：`.tex` 首行是图像顶部 → 上传前翻转行序，使 v=0 落在图像**底部**，
//     与 three 的 PlaneGeometry（v=0 = quad 底边）/ CanvasTexture（flipY 生效）等显示侧语义一致 ⇒ 画面正立。
//   · `'topDown'`  = **WE 约定**：`.tex` 首行直接落在 v=0（= 图像顶部），与 WE/lwe
//     (`CTexture.cpp:84` 直接 `glTexImage2D(..., dataptr)`，无翻转) 及对象 RT 一致。
//     只给「对象 RT 上的效果链纹理槽」用：那些 shader 拿 `v_TexCoord.y` 当**图像空间**坐标
//     （`waterflow.frag` 用它采样 flowmap 并按 `(rg-0.498)*2` 做**带符号位移**、`clouds.frag` 用它旋转/滚动、
//     `foliagesway` 用它决定摆动方向），而下游 RT 的 v=0 也是图像顶部（见 `threejs-player.attachIsolated`
//     的局部相机 y 镜像）—— 两侧同一套 WE 约定，位移方向才与桌面 WE 一致。
//     ⚠️ 若只让一侧翻（例如只翻 mask 或只翻 RT），条带位置对而**方向仍反**：条带位置由「两侧一起翻不翻」
//     决定，而位移/滚动方向由「v 轴朝上还是朝下」决定，两者是不同的事。
export type TexRowOrder = 'bottomUp' | 'topDown';

export interface TexLoadOptions {
  alphaPriority?: boolean;
  // 缺省 `'bottomUp'`（显示路径，行为与本参数引入前逐字一致）。
  rowOrder?: TexRowOrder;
}

// TEXV0005 flags 的 video 位（值 32，bit 5）：带此位时 mip0 载荷是**完整 mp4 文件**（不是像素）。
const FLAG_VIDEO = 1 << 5;

/** 视频纹理判定（纯函数，node 可测）：flags 带 Video 位 **且** mip0 载荷以 mp4 的 `ftyp` box 开头。 */
export function isVideoTexPayload(info: TexInfo): boolean {
  if ((info.flags & FLAG_VIDEO) === 0) return false;
  const d = info.mipmaps[0]?.data;
  return !!d && d.length >= 12 && d[4] === 0x66 && d[5] === 0x74 && d[6] === 0x79 && d[7] === 0x70;
}

// 等 `loadeddata`（首帧可绘制）的上限；超时按「播不了」处理。
const VIDEO_READY_TIMEOUT_MS = 5000;

/** 等 `<video>` 就绪：`loadeddata`/已就绪 → true；`error`/超时 → false（幂等）。 */
function waitForVideoReady(video: HTMLVideoElement, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
      resolve(ok);
    };
    const onReady = (): void => finish(true);
    const onError = (): void => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
    // 已就绪（HAVE_CURRENT_DATA=2）时不会再有 loadeddata → 直接放行。
    if (typeof video.readyState === 'number' && video.readyState >= 2) finish(true);
  });
}

/** 视频不可播时的降级纹理：1×1 透明像素。 */
function transparentTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/**
 * 由 mp4 载荷建 `THREE.VideoTexture`（浏览器原生解码）。失败返回 null，由调用方降级。
 *
 * 三个约束：静音 `muted + playsInline` 才允许无手势起播（被拒则等一次手势重试）；
 * 不进 mip 链（`VideoTexture` 每帧 needsUpdate）；`<video>`/Blob URL 不受 GPU 释放管，
 * 故清理挂在纹理 `dispose` 事件上。详见 AGENT.md §5.23。
 */
async function videoTextureFromMp4(
  data: Uint8Array<ArrayBuffer>,
  info: TexInfo,
  topDown: boolean,
  decorate: (tex: THREE.Texture) => THREE.Texture,
): Promise<THREE.Texture | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null; // 非浏览器环境（node 测试/SSR）→ 交给调用方降级
  }
  const url = URL.createObjectURL(new Blob([data], { type: 'video/mp4' }));
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  const release = (): void => {
    try { video.pause(); } catch { /* 未起播时可能抛，忽略 */ }
    try { video.removeAttribute('src'); video.src = ''; video.load(); } catch { /* 忽略 */ }
    URL.revokeObjectURL(url);
    try { video.remove(); } catch { /* 未插入 DOM 时无 remove，忽略 */ }
  };
  if (!(await waitForVideoReady(video, VIDEO_READY_TIMEOUT_MS))) {
    release();
    return null;
  }
  const tex = new THREE.VideoTexture(video);
  // 行序与 ImageBitmap 分支同语义：显示约定翻行序，效果槽约定（WE v=0=顶部）不翻。
  tex.flipY = !topDown;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.addEventListener('dispose', release);
  void video.play().catch(() => {
    if (typeof window === 'undefined') return;
    const resume = (): void => { void video.play().catch(() => { /* 仍失败则保持首帧 */ }); };
    window.addEventListener('pointerdown', resume, { once: true });
    window.addEventListener('keydown', resume, { once: true });
  });
  return decorate(tex);
}

// 由解析结果构造 three 纹理：
//   TEXB0003+ 编码图像（imageFormat=JPEG/PNG/WEBP）→ 解码为 ImageBitmap 后包装为 Texture（异步）。
//   ⚠️ 编码图像的 format 字段仍为 RGBA8888(0)，但 mipmap 数据是 JPEG/PNG 字节流，必须先按 imageFormat
//   判断，否则会被误当原始 RGBA 创建 DataTexture → 渲染乱码。
//   RGBA8888 → DataTexture（`rowOrder` 决定是否翻转行序）；DXT1/3/5 → CompressedTexture。
export async function textureFromTex(info: TexInfo, opts?: TexLoadOptions): Promise<THREE.Texture | null> {
  const mip = info.mipmaps[0];
  if (!mip) return null;
  const topDown = opts?.rowOrder === 'topDown';
  // 精灵表信息（TEXS 段）随纹理带走：three.js 粒子路径需要**真实帧数与网格**做多帧 uv 切片
  //（否则 8×8 精灵表被当单帧 → 每个粒子画出整片网格亮点，见 parseSpriteSection）。
  const withSprite = (tex: THREE.Texture, w: number, h: number): THREE.Texture => {
    const ud: Record<string, unknown> = { ...(tex.userData ?? {}) };
    if (info.sprite) ud.sprite = info.sprite;
    // g_TextureNResolution 四分量一律同值 = **本分支实际上传的宽高**：效果 shader 用 `.z/.x` 缩放遮罩 UV，
    // 比值必须为 1（见 AGENT.md §5.17）。
    ud.fxRes = [w, h, w, h];
    tex.userData = ud;
    return tex;
  };
  // 过滤/采样：three.js `DataTexture` 缺省 **NearestFilter**（放大成马赛克方块、缩小无 mip 抗锯齿 ⇒ 观感「糊」）。
  // 这里对非压缩背景/粒子纹理统一设 `magFilter=LinearFilter` + `minFilter=LinearMipmapLinearFilter` +
  // `generateMipmaps=true`：1:1 清晰、放大柔和、缩小抗锯齿（three r170 仅 WebGL2，NPOT 也能生成 mip）。
  // 例外：tex flags bit 0（NoInterpolation）= 像素风素材声明点过滤 → Nearest（保持锐利）。
  const applySampling = (tex: THREE.Texture, info: TexInfo): void => {
    if ((info.flags & FLAG_NO_INTERPOLATION) !== 0) {
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestMipmapNearestFilter;
    } else {
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
    }
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
  };
  // wrap 模式：WE **默认 REPEAT**，只有 .tex 头 flags 带 `clampuvs`（bit 1）才 clamp —— 参考实现
  //   `research/.lwe/src/WallpaperEngine/Render/CTexture.cpp:176-183`
  //     if (flags & TextureFlags_ClampUVs) → GL_CLAMP_TO_EDGE else → GL_REPEAT
  // 不设 wrapS/wrapT 会落到 three 默认的 ClampToEdgeWrapping（与 WE 相反）：clamp 下 clouds.frag 有意旋转到
  // 负象限的第二组 UV（cloudTexCoods.zw = vec2(-w, z)，u∈[-0.5,0]）整幅塌到纹理最左一列 ⇒ 整屏被提亮、
  // 随时间越来越白。
  //
  // ⚠️ **边界（务必保持）**：本函数只作用于**经 textureFromTex 创建的 `.tex` 资源纹理**。
  // `WebGLRenderTarget.texture`（对象 RT / ping-pong RT / 具名 RT）**不经过本函数**，必须保持
  // three 默认的 CLAMP —— `src/client/object-range.ts:147-163` 的对象合成 quad 明确依赖 clamp
  //（窗口外侧 UV 夹到 RT 边缘），一旦改成 REPEAT 就会把 RT 内容平铺到对象四周。
  // 因此**绝不要把 wrap 设成全局默认**（例如 Three.js 层的 `Texture.DEFAULT_WRAPPING` 或渲染器钩子）。
  const applyWrap = (tex: THREE.Texture, info: TexInfo): void => {
    const clamp = (info.flags & FLAG_CLAMP_UVS) !== 0;
    tex.wrapS = tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  };
  // 视频纹理优先（必须在编码图像/原始像素两条分支之前：mp4 当像素解是乱码）。
  if (isVideoTexPayload(info)) {
    const decorate = (t: THREE.Texture): THREE.Texture => {
      applyWrap(t, info);
      // 上传尺寸 = `<video>` 内在尺寸（VideoTexture 的 tex.image 即该元素）。
      const v = t.image as HTMLVideoElement;
      // 任一分量非正（未解码却 readyState ≥ 2 的畸形素材）⇒ 两轴同源整对回退 mip0 记录。
      const vw = v.videoWidth, vh = v.videoHeight;
      const ready = vw > 0 && vh > 0;
      return withSprite(t, ready ? vw : mip.width, ready ? vh : mip.height);
    };
    const videoTex = await videoTextureFromMp4(mip.data, info, topDown, decorate);
    if (videoTex) return videoTex;
    // 播不了 → 画透明（返回 null 会退回**白色不透明**面板），并留一条可辨识告警。
    console.warn(
      `[wallpaper-engine] 视频纹理无法播放，回退为透明: flags=${info.flags} `
      + `${mip.width}x${mip.height} ${mip.data.length}B`,
    );
    // 故意不带 fxRes：1×1 兜底由 resolveTextureResolution4 回退到 tex.image（= (1,1,1,1)）。
    return transparentTexture();
  }
  // 编码图像优先：imageFormat 是 FreeImage 枚举（JPEG/PNG/WEBP）时数据为编码字节流
  const mime = info.imageFormat === FIF.JPEG ? 'image/jpeg'
    : info.imageFormat === FIF.PNG ? 'image/png'
    : info.imageFormat === FIF.WEBP ? 'image/webp' : '';
  if (mime) {
    if (typeof createImageBitmap !== 'function') return null;
    try {
      // 方向语义：three.js 的 texture.flipY 对 ImageBitmap 无效（翻转只能在 bitmap 创建时通过
      // imageOrientation 指定）。WE tex 编码图像是 top-down（第一行=顶部）。
      //   `rowOrder:'bottomUp'`（显示约定）→ 解码时 `imageOrientation:'flipY'` + flipY=false，
      //     使 v=0=图像底部（与 DataTexture 路径一致，画面正立）；
      //   `rowOrder:'topDown'`（WE 约定）→ 解码保持 'from-image'（首行=顶部落在 v=0）。
      const bitmap = await createImageBitmap(
        new Blob([mip.data], { type: mime }),
        { imageOrientation: topDown ? 'from-image' : 'flipY' },
      );
      const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
      tex.flipY = false;
      applyWrap(tex, info);
      applySampling(tex, info);
      // 上传尺寸 = 解码后的 bitmap 尺寸（three 按 bitmap 宽高上传，与 mip0 记录无关）。
      return withSprite(tex, bitmap.width, bitmap.height);
    } catch {
      return null;
    }
  }
  // imageFormat=-1 或 TEXB0001/0002（无该字段）→ mipmap 数据为原始像素/块数据
  if (info.format === TEX_FORMAT.RGBA8888 || info.format === TEX_FORMAT.RG88 || info.format === TEX_FORMAT.R8) {
    // 方向语义：DataTexture 的 flipY 对 TypedArray 上传无效（UNPACK_FLIP_Y_WEBGL 只对 DOM 元素源生效），
    // 数据第一行会落在纹理 v=0；WE tex 原始数据是 top-down（第一行=图像顶部）：
    //   `bottomUp`（显示约定）→ 手动翻转行序为 bottom-up（与 ImageBitmap 路径一致）；`topDown` → 不翻。
    // 顺序：**先按 map 尺寸裁掉 2 的幂填充**（cropToMap，此时仍是原始 bpp 数据）再 RG88/R8 展开、最后按
    // rowOrder 决定是否翻转 —— 翻转必须用裁剪后的宽高（否则行距错位）；RG88/R8 无分支直接 return null 会让
    // 这类纹理加载失败落白图兜底。
    const cropped = cropToMap(mip.data, mip.width, mip.height, info.width, info.height, info.format, info.flags);
    // 短数据在翻转前拒绝：flipRows 按 width*height*4 定行距，长度不足会越界抛错
    const bpp = info.format === TEX_FORMAT.RG88 ? 2 : info.format === TEX_FORMAT.R8 ? 1 : 4;
    if (cropped.data.length < cropped.width * cropped.height * bpp) return null;
    const src = info.format === TEX_FORMAT.RGBA8888 ? cropped.data : convertUnormToRgba(cropped.data, info.format, opts?.alphaPriority !== false);
    const rows = topDown ? src : flipRows(src, cropped.width, cropped.height, 4);
    const tex = new THREE.DataTexture(rows, cropped.width, cropped.height, THREE.RGBAFormat);
    applyWrap(tex, info);
    applySampling(tex, info);
    // 上传尺寸 = cropToMap 的返回（早返回为 mip0 记录，行裁剪为 floor(min(image,mip))）。
    return withSprite(tex, cropped.width, cropped.height);
  }
  const glFormat = FORMAT_TO_GL[info.format];
  if (glFormat) {
    // 方向语义（修复 DXT 背景上下颠倒）：WE .tex 压缩数据是 **top-down** 且 WebGL 的 `UNPACK_FLIP_Y_WEBGL`
    // 对压缩纹理上传**无效**（只能按块数据原样写入，v=0=图像顶部），而 three PlaneGeometry 的 v=0=quad 底部
    // ⇒ 图像顶部被渲染到底部 = **上下颠倒**（RGBA8888 靠 `flipRows` 规避、编码图像靠 `imageOrientation:'flipY'`
    // 规避，唯独 DXT 漏掉）。此处按**块行**（每 4 像素行一块）反转数据使 v=0=bottom-up，与另两条路径一致；
    // `rowOrder:'topDown'` 时不翻（第一块行=图像顶部 = v=0，见 TexRowOrder）。
    const blockSize = info.format === TEX_FORMAT.DXT1 ? 8 : 16;
    // ⚠️ 只用 mip[0]（全分辨率基础层），**不传内嵌 mip 链**：① WE 的 DXT 内嵌 mip 链往往**不完整**
    //（3 级以上的缺口），而 three 的压缩纹理上传用 `texStorage2D(levels = mipmaps.length)` 分配**不可变存储**
    //（`WebGLTextures` 25125-25232），之后无法补层级 ⇒ 该纹理在 ES 3.0 下**不是 mipmap complete**，
    // mipmap 过滤器的采样结果由实现定义（宽松驱动夹取到最深一层、严格驱动直接返回 (0,0,0,1)）——不可依赖；
    // ② 即使驱动宽松，`minFilter = LinearMipmapLinearFilter` 的三线性过滤会在常见视口取到 mip1/mip2 ⇒ 明显发糊；
    // ③ 故压缩纹理与另两条路径对齐：基础层 = mip0 全分辨率、`minFilter = LinearFilter`（非 mipmap 过滤器 ⇒
    // 纹理必然 complete）、`magFilter = LinearFilter`；④ **先按 map 尺寸裁掉 2 的幂填充**（DXT 按 4×4 块裁剪，
    // 见 cropToMap）再反转块行序 —— 裁剪在前，翻转的块行距才与裁剪后的宽度一致。
    const cropped = cropToMap(mip.data, mip.width, mip.height, info.width, info.height, info.format, info.flags);
    // 块数据不足时 flipCompressedRows 会按块行距写越界，先拒绝
    const blocksExpected = Math.ceil(cropped.width / 4) * Math.ceil(cropped.height / 4) * blockSize;
    if (cropped.data.length < blocksExpected) return null;
    const blocks = topDown ? cropped.data : flipCompressedRows(cropped.data, cropped.width, cropped.height, blockSize);
    const tex = new THREE.CompressedTexture(
      [{
        data: blocks,
        width: cropped.width,
        height: cropped.height,
      }],
      cropped.width,
      cropped.height,
      glFormat as THREE.CompressedPixelFormat,
    );
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    // 压缩纹理不能由 GPU 生成 mip（three 会跳过 generateMipmap），显式关闭避免误判「需要 mip」。
    tex.generateMipmaps = false;
    applyWrap(tex, info);
    tex.needsUpdate = true;
    // 上传尺寸 = cropCompressedToMap 的返回（块裁剪按 4 的倍数向上取整）。
    return withSprite(tex, cropped.width, cropped.height);
  }
  return null;
}

// 垂直翻转压缩纹理的**块行序**（top-down → bottom-up）。DXT（BC1/BC2/BC3）每 4×4 像素一块、每块固定
// `blockSize` 字节（DXT1=8、DXT3/5=16）；压缩纹理无法用 UNPACK_FLIP_Y 翻转，必须在数据层反转块行
//（块内像素顺序不变）。尺寸须为 4 的倍数，不满足时按 `ceil` 对齐（超出区冗余，无害）。纯函数（native 可测）。
export function flipCompressedRows(
  data: Uint8Array,
  width: number,
  height: number,
  blockSize: number,
): Uint8Array<ArrayBuffer> {
  const blockW = Math.max(1, Math.ceil(width / 4));
  const blockH = Math.max(1, Math.ceil(height / 4));
  const rowBytes = blockW * blockSize;
  const out = new Uint8Array(data.length);
  for (let by = 0; by < blockH; by++) {
    const src = by * rowBytes;
    const dst = (blockH - 1 - by) * rowBytes;
    // rowBytes 可能超出 data 尾部（不满足 4 倍时的冗余），用 subarray 截断安全拷贝。
    const end = Math.min(src + rowBytes, data.length);
    out.set(data.subarray(src, end), dst);
  }
  return out;
}

// RG88（format 8，2 字节/像素）与 R8（format 9，1 字节/像素）→ RGBA8888：WebGL 无便捷 2 通道/1 通道
// DataTexture 渲染路径（ShaderMaterial 直接按 vec4 采样），故展开为 RGBA8。
// `alphaPriority`（缺省 true）= WE **粒子纹理**语义（对齐 WE `ConvertTexture0Format` 与 wasm
// `r8_to_rgba_white_alpha`）：R8 → `vec4(1,1,1,r)`（rgb 恒白、alpha = R）、RG88 → `vec4(r,r,r,g)`
//（r=亮度复制到 rgb、g=alpha 覆盖）。即「形状/覆盖写在 R（R8）或 G（RG88）通道」，与
// `TextureFlags_AlphaChannelPriority` 位一致。
// 传 false = **效果纹理槽**语义：通道按原义映射（R8 → `vec4(r,r,r,1)`、RG88 → `vec4(r,g,0,1)`）——
// 效果 shader 直接读 `.r` / `.rg` 当遮罩数值，例如 pulse.frag 的 `mask = texSample2D(...).r`：
// 按粒子语义（rgb 恒白）则 `.r` 恒为 1 ⇒ mask 完全失效 ⇒ 本该只作用于遮罩区域的 pulse 变成**全图脉冲**。
// 同理 shake 的 flowmask（RG88）需要 `.rg` = (R, G) 两个方向分量。纯函数（native 可测）。
export function convertUnormToRgba(data: Uint8Array, format: number, alphaPriority = true): Uint8Array<ArrayBuffer> {
  if (format === TEX_FORMAT.RG88) {
    const out = new Uint8Array(data.length * 2);
    for (let i = 0, o = 0; i < data.length; i += 2, o += 4) {
      const r = data[i];
      const g = data[i + 1];
      if (alphaPriority) {
        out[o] = r; out[o + 1] = r; out[o + 2] = r; out[o + 3] = g;
      } else {
        out[o] = r; out[o + 1] = g; out[o + 2] = 0; out[o + 3] = 255;
      }
    }
    return out;
  }
  // R8：粒子语义 rgb 恒白、alpha = R 通道；效果语义 r=g=b=R。
  const out = new Uint8Array(data.length * 4);
  for (let i = 0, o = 0; i < data.length; i++, o += 4) {
    const v = data[i];
    if (alphaPriority) {
      out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; out[o + 3] = v;
    } else {
      out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255;
    }
  }
  return out;
}

// 垂直翻转像素行序（top-down → bottom-up）：DataTexture 上传 TypedArray 时 flipY 无效，必须在数据层面
// 翻转，使第一行对应图像底部（v=0 语义与 ImageBitmap 路径对齐）。
export function flipRows(data: Uint8Array, width: number, height: number, bytesPerPixel: number): Uint8Array<ArrayBuffer> {
  const rowBytes = width * bytesPerPixel;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    const src = y * rowBytes;
    const dst = (height - 1 - y) * rowBytes;
    out.set(data.subarray(src, src + rowBytes), dst);
  }
  return out;
}

// 拉取 .tex（带瞬时失败重试）→ parseTex → 构造纹理。解析失败/格式不支持返回 null。
// `opts.alphaPriority: false` = 效果纹理槽语义（R8/RG88 按原义映射通道，见 convertUnormToRgba）。
// `opts.rowOrder` = v 约定（缺省 'bottomUp' 显示约定，'topDown' = WE/对象 RT 约定，见 TexRowOrder）。
export async function loadTexTexture(url: string, opts?: TexLoadOptions): Promise<THREE.Texture | null> {
  const buf = await fetchWithRetry(url);
  if (!buf) return null;
  const info = parseTex(buf);
  if (!info) return null;
  return textureFromTex(info, opts);
}
