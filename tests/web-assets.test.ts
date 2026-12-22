import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveWebAsset } from '../src/host/web-assets.js';

let root = '';
let outside = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  if (outside) rmSync(outside, { recursive: true, force: true });
  root = ''; outside = '';
});

function makeFixture() {
  root = mkdtempSync(join(tmpdir(), 'wp-web-assets-'));
  mkdirSync(join(root, 'w1'), { recursive: true });
  writeFileSync(join(root, 'w1', 'index.html'), '<html></html>');
  writeFileSync(join(root, 'w1', 'clip.webm'), '01234567');
  return root;
}

describe('resolveWebAsset', () => {
  it('解析默认入口与嵌套素材，并保留真实大小', () => {
    makeFixture();
    const index = resolveWebAsset(root, 'w1', [], 1024);
    expect(index).toMatchObject({ ok: true, rel: 'index.html', size: 13 });
    const clip = resolveWebAsset(root, 'w1', ['clip.webm'], 1024);
    expect(clip).toMatchObject({ ok: true, rel: 'clip.webm', size: 8 });
  });

  it('越界路径、非法 id、缺失文件与超限返回对应错误', () => {
    makeFixture();
    expect(resolveWebAsset(root, 'w1', ['..', 'secret.txt'], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset(root, 'w1', ['a..b'], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset(root, '..', [], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset(root, 'w1', ['missing.html'], 1024)).toMatchObject({ ok: false, status: 404 });
    expect(resolveWebAsset(root, 'w1', ['clip.webm'], 7)).toMatchObject({ ok: false, status: 413 });
    expect(resolveWebAsset('', 'w1', [], 1024)).toMatchObject({ ok: false, status: 404 });
    expect(resolveWebAsset('', '..', [], 1024)).toMatchObject({ ok: false, status: 400 });
    expect(resolveWebAsset('', 'w1', ['..', 'x'], 1024)).toMatchObject({ ok: false, status: 400 });
  });

  it('拒绝软链接逃出壁纸目录', () => {
    makeFixture();
    outside = mkdtempSync(join(tmpdir(), 'wp-web-outside-'));
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    try {
      symlinkSync(outside, join(root, 'w1', 'link'), 'junction');
    } catch {
      return; // 无权限创建链接的环境不以此条判红
    }
    expect(resolveWebAsset(root, 'w1', ['link', 'secret.txt'], 1024)).toMatchObject({ ok: false, status: 404 });
  });
});
