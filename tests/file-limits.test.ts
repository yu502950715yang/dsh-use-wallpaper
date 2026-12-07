import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readFileLimited, MAX_METADATA_BYTES, MAX_PREVIEW_BYTES, MAX_WEB_ASSET_BYTES,
} from '../src/host/file-limits.js';

describe('file-limits 常量', () => {
  it('元数据 1 MiB、web 资产与 preview 128 MiB', () => {
    expect(MAX_METADATA_BYTES).toBe(1 << 20);
    expect(MAX_WEB_ASSET_BYTES).toBe(128 << 20);
    expect(MAX_PREVIEW_BYTES).toBe(128 << 20);
  });
});

describe('readFileLimited', () => {
  it('超过上限返回 null，不读取', () => {
    const d = mkdtempSync(join(tmpdir(), 'wp-limit-'));
    const p = join(d, 'big.json');
    writeFileSync(p, 'x'.repeat(32));
    try {
      expect(readFileLimited(p, 16)).toBeNull();
      // 恰等于上限放行；不存在/非文件同样按不可读处理
      expect(readFileLimited(p, 32)?.length).toBe(32);
      expect(readFileLimited(p, 64)?.length).toBe(32);
      expect(readFileLimited(join(d, 'missing.json'), 64)).toBeNull();
      expect(readFileLimited(d, 64)).toBeNull();
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
