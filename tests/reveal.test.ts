import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { revealInExplorer } from '../src/host/reveal.js';

// 「打开所在目录」：只执行 explorer.exe，参数走数组不经 shell。
// 执行器可注入 —— 单测绝不真弹窗口（跑一次测试弹一次窗口是不可接受的）。

let roots: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wp-reveal-'));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('revealInExplorer', () => {
  it('Windows 下用注入的执行器打开该目录（参数是目录本身）', () => {
    const dir = makeDir();
    const calls: string[] = [];
    const result = revealInExplorer(dir, { platform: 'win32', run: (p) => { calls.push(p); } });
    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([dir]);
  });

  it('非 Windows → unsupported，且不执行任何命令', () => {
    const calls: string[] = [];
    const result = revealInExplorer(makeDir(), { platform: 'linux', run: (p) => { calls.push(p); } });
    expect(result).toEqual({ ok: false, error: 'unsupported' });
    expect(calls).toEqual([]);
  });

  it('目录不存在 → not-found，且不执行命令', () => {
    const calls: string[] = [];
    const result = revealInExplorer(join(makeDir(), 'nope'), { platform: 'win32', run: (p) => { calls.push(p); } });
    expect(result).toEqual({ ok: false, error: 'not-found' });
    expect(calls).toEqual([]);
  });

  it('目标是文件而不是目录 → not-found（本功能只打开目录）', () => {
    const dir = makeDir();
    const file = join(dir, 'a.png');
    writeFileSync(file, 'x');
    const calls: string[] = [];
    const result = revealInExplorer(file, { platform: 'win32', run: (p) => { calls.push(p); } });
    expect(result).toEqual({ ok: false, error: 'not-found' });
    expect(calls).toEqual([]);
  });

  it('执行器抛错 → failed（异常不得抛给路由）', () => {
    const result = revealInExplorer(makeDir(), {
      platform: 'win32',
      run: () => { throw new Error('boom'); },
    });
    expect(result).toEqual({ ok: false, error: 'failed' });
  });

  it('空路径 → not-found', () => {
    expect(revealInExplorer('', { platform: 'win32', run: () => {} })).toEqual({ ok: false, error: 'not-found' });
  });
});
