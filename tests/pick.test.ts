import { describe, expect, it } from 'vitest';
import { pickPath } from '../src/host/pick.js';

// 「选择路径」：host 侧弹 Windows 系统对话框拿绝对路径（浏览器拿不到）。
// 执行器可注入 —— 单测绝不弹真对话框（弹一次测试卡一次）。

const ok = (path: string | null) => async () => ({ path });

describe('pickPath', () => {
  it('dir 模式：返回用户选中的绝对路径', async () => {
    const modes: string[] = [];
    const result = await pickPath('dir', {
      platform: 'win32',
      run: async (mode) => { modes.push(mode); return { path: 'E:/Pictures/Wallpapers' }; },
    });
    expect(result).toEqual({ ok: true, path: 'E:/Pictures/Wallpapers' });
    expect(modes).toEqual(['dir']);
  });

  it('file 模式：返回用户选中的文件路径', async () => {
    const result = await pickPath('file', {
      platform: 'win32',
      run: ok('E:/clips/boot.mp4'),
    });
    expect(result).toEqual({ ok: true, path: 'E:/clips/boot.mp4' });
  });

  it('用户取消（无输出）→ cancelled', async () => {
    expect(await pickPath('dir', { platform: 'win32', run: ok(null) }))
      .toEqual({ ok: false, error: 'cancelled' });
  });

  it('超时 → timeout（不把挂死的对话框当成取消）', async () => {
    expect(await pickPath('dir', {
      platform: 'win32',
      run: async () => ({ path: null, timedOut: true }),
    })).toEqual({ ok: false, error: 'timeout' });
  });

  it('非 Windows → unsupported，且不启动任何进程', async () => {
    const modes: string[] = [];
    const result = await pickPath('dir', {
      platform: 'linux',
      run: async (mode) => { modes.push(mode); return { path: '/tmp' }; },
    });
    expect(result).toEqual({ ok: false, error: 'unsupported' });
    expect(modes).toEqual([]);
  });

  it('执行器抛错 → failed（异常不抛给路由）', async () => {
    expect(await pickPath('dir', {
      platform: 'win32',
      run: async () => { throw new Error('boom'); },
    })).toEqual({ ok: false, error: 'failed' });
  });

  it('路径两侧空白被裁掉；纯空白视为取消', async () => {
    expect(await pickPath('dir', { platform: 'win32', run: ok('  E:/a  ') }))
      .toEqual({ ok: true, path: 'E:/a' });
    expect(await pickPath('dir', { platform: 'win32', run: ok('   ') }))
      .toEqual({ ok: false, error: 'cancelled' });
  });
});
