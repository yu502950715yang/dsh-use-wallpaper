import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileLimited } from '../src/host/file-limits.js';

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
