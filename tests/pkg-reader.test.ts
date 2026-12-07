import { describe, expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePkg, PkgReader } from '../src/host/pkg-reader.js';
import { createPkgReaderCache } from '../src/host/routes.js';
import { makePkg } from './fixtures/make-pkg.js';

const pkg = makePkg([
  { name: 'scene.json', data: Buffer.from('{"objects":[]}', 'utf8') },
  { name: 'materials/a.tex', data: new Uint8Array([0x44, 0x44, 0x53, 0x20]) },
]);

describe('parsePkg', () => {
  it('parses entry table with offsets relative to data segment', () => {
    const { entries, dataStart } = parsePkg(pkg);
    expect(entries).toHaveLength(2);
    // 偏差修正（brief 原文为 size:15 / offset:15）：'{"objects":[]}' 为 14 字节，
    // 故 scene.json size=14、第二条目 offset=14（运行时验证：Buffer.byteLength 为 14）
    expect(entries[0]).toEqual({ name: 'scene.json', offset: 0, size: 14 });
    expect(entries[1]).toEqual({ name: 'materials/a.tex', offset: 14, size: 4 });
    expect(dataStart).toBe(16 + (4 + 10 + 8) + (4 + 15 + 8)); // header + 两条目
  });
  it('rejects truncated buffer', () => {
    // Fix round 1（reviewer Important 1）：条目不完整必须抛错
    // - <16B：头部截断 → 'PKG too small'
    // - 20B：头部完整但条目表截断（条目需 4+10+8=22B，name 不全）
    // - 24B / 26B：name / off / size 不完整 → 'PKG truncated'
    expect(() => parsePkg(pkg.subarray(0, 10))).toThrow();
    expect(() => parsePkg(pkg.subarray(0, 20))).toThrow();
    expect(() => parsePkg(pkg.subarray(0, 24))).toThrow();
    expect(() => parsePkg(pkg.subarray(0, 26))).toThrow();
  });
  it('rejects entry whose declared size exceeds buffer', () => {
    // Fix round 1（reviewer Minor 1）：off 相对 dataStart，dataStart+off+size 越界须抛错
    const hdr = Buffer.alloc(16);
    hdr.writeUInt32LE(8, 0);
    hdr.write('PKGV0001', 4, 'ascii');
    hdr.writeUInt32LE(1, 12);
    const name = Buffer.from('x.bin', 'utf8');
    const row = Buffer.alloc(4 + name.length + 8);
    row.writeUInt32LE(name.length, 0);
    name.copy(row, 4);
    row.writeUInt32LE(0, 4 + name.length); // off = 0
    row.writeUInt32LE(999, 4 + name.length + 4); // size = 999，远超实际数据 3B
    const bad = Buffer.concat([hdr, row, Buffer.from([1, 2, 3])]);
    expect(() => parsePkg(bad)).toThrow();
  });
});

describe('PkgReader', () => {
  it('reads entry bytes by name', () => {
    const r = new PkgReader(pkg);
    const scene = r.readEntry('scene.json')!;
    expect(scene.toString('utf8')).toBe('{"objects":[]}');
    const tex = r.readEntry('materials/a.tex')!;
    expect([...tex]).toEqual([0x44, 0x44, 0x53, 0x20]);
  });
  it('returns null for unknown entry and rejects traversal names', () => {
    const r = new PkgReader(pkg);
    expect(r.readEntry('../secret')).toBeNull();
    expect(r.readEntry('nope.json')).toBeNull();
  });

  // 路由流式读取需要的只读元数据：entryInfo 相对 dataStart，entryAbsRange 绝对区间（end 不含）
  it('exposes entryInfo / entryAbsRange / pkgPath without changing readEntry', () => {
    const { dataStart } = parsePkg(pkg);
    const r = new PkgReader(pkg);
    expect(r.pkgPath).toBe(''); // 内存包没有文件路径
    expect(r.entryInfo('scene.json')).toEqual({ offset: 0, size: 14 });
    expect(r.entryInfo('../secret')).toBeNull();
    expect(r.entryAbsRange('scene.json')).toEqual({ start: dataStart, end: dataStart + 14 });
    expect(r.entryAbsRange('materials/a.tex')).toEqual({ start: dataStart + 14, end: dataStart + 18 });
    expect(r.entryAbsRange('nope')).toBeNull();
  });

  it('exposes byteLength and enforces per-package maxBytes', () => {
    const r = new PkgReader(pkg);
    expect(r.byteLength).toBe(pkg.length);
    expect(() => new PkgReader(pkg, { maxBytes: 8 })).toThrow(/too large/);
    // 恰好等于上限允许通过
    expect(new PkgReader(pkg, { maxBytes: pkg.length }).byteLength).toBe(pkg.length);
  });

  it('路径入参超限在 stat 预检阶段拒绝', () => {
    const d = mkdtempSync(join(tmpdir(), 'wp-max-'));
    const p = join(d, 'big.pkg');
    try {
      const buf = makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]);
      writeFileSync(p, buf);
      expect(() => new PkgReader(p, { maxBytes: buf.length - 1 })).toThrow(/too large/);
      expect(new PkgReader(p, { maxBytes: buf.length }).byteLength).toBe(buf.length);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('字节预算正向淘汰：记账精确、淘汰最旧、存活后插入者', () => {
    const d = mkdtempSync(join(tmpdir(), 'wp-cache-bytes-'));
    const a = join(d, 'a.pkg');
    const b = join(d, 'b.pkg');
    try {
      const aBuf = makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]);
      const bBuf = makePkg([{ name: 'scene.json', data: Buffer.alloc(20, 0x20) }]);
      writeFileSync(a, aBuf);
      writeFileSync(b, bBuf);
      const cache = createPkgReaderCache({ maxBytes: 100 }); // 52 + 58 > 100，单包均 ≤ 100
      const ra = cache.get(a);
      expect(cache.stats()).toEqual({ entries: 1, bytes: aBuf.length });
      const rb = cache.get(b);
      expect(cache.stats()).toEqual({ entries: 1, bytes: bBuf.length });
      expect(cache.get(b)).toBe(rb); // B 存活且命中同实例，未重读
      expect(cache.get(a)).not.toBe(ra); // A 已被淘汰 → 重建
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('单包超过缓存字节预算时不入缓存，也不挤掉已有条目', () => {
    const d = mkdtempSync(join(tmpdir(), 'wp-cache-huge-'));
    const a = join(d, 'a.pkg');
    const b = join(d, 'huge.pkg');
    try {
      const aBuf = makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]);
      const bBuf = makePkg([{ name: 'scene.json', data: Buffer.alloc(64, 0x20) }]);
      writeFileSync(a, aBuf);
      writeFileSync(b, bBuf);
      const cache = createPkgReaderCache({ maxBytes: 60 }); // a 52 ≤ 60 < b 102
      const ra = cache.get(a);
      const rb = cache.get(b);
      expect(rb.readEntry('scene.json')!.length).toBe(64);
      expect(cache.stats()).toEqual({ entries: 1, bytes: aBuf.length });
      expect(cache.get(a)).toBe(ra); // 已有缓存未受影响
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('缓存按条目数与字节预算淘汰', () => {
    const d = mkdtempSync(join(tmpdir(), 'wp-cache-'));
    const a = join(d, 'a.pkg');
    const b = join(d, 'b.pkg');
    try {
      writeFileSync(a, makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]));
      writeFileSync(b, makePkg([{ name: 'scene.json', data: Buffer.from('{"objects":[]}') }]));
      const cache = createPkgReaderCache({ maxEntries: 1 });
      cache.get(a);
      cache.get(b);
      expect(cache.stats()).toEqual({ entries: 1, bytes: expect.any(Number) });
      expect(cache.stats().bytes).toBeLessThanOrEqual(256 * 1024 * 1024);
      // 字节预算为 0 时不保留任何条目
      const zero = createPkgReaderCache({ maxBytes: 0 });
      zero.get(a);
      expect(zero.stats()).toEqual({ entries: 0, bytes: 0 });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('keeps the file path for createReadStream when constructed from a path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wp-pkg-'));
    const pkgPath = join(dir, 'scene.pkg');
    try {
      writeFileSync(pkgPath, pkg);
      const r = new PkgReader(pkgPath);
      expect(r.pkgPath).toBe(pkgPath);
      expect(r.entryInfo('scene.json')).toEqual({ offset: 0, size: 14 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
