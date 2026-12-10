import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';

// 「打开所在目录」：在资源管理器里打开某个壁纸目录。
// 这是插件里唯一会启动系统进程的路径，所以：参数走数组（不经 shell）、路径只由调用方从已知来源给出、
// 执行器可注入（单测绝不真弹窗口）。

export type RevealResult =
  | { ok: true }
  | { ok: false; error: 'unsupported' | 'not-found' | 'failed' };

/** 执行器：只负责启动，不等结果（explorer 成功时也常返回非零退出码）。 */
export type RevealRunner = (dir: string) => void;

function defaultRun(dir: string): void {
  // windowsHide 防止控制台窗口闪一下；回调里回调错误一律吞掉（启动失败会在同步 try 里体现）。
  execFile('explorer.exe', [dir], { windowsHide: true }, () => {});
}

export interface RevealOptions {
  /** 测试注入；缺省 = explorer.exe。 */
  run?: RevealRunner;
  /** 测试注入；缺省 = process.platform。 */
  platform?: NodeJS.Platform;
}

/** 打开目录；平台不支持 / 目标不是已存在的目录 / 启动失败都返回结果而不抛。 */
export function revealInExplorer(dir: string, opts: RevealOptions = {}): RevealResult {
  const platform = opts.platform ?? process.platform;
  // 打包产物只声明 win32；其它平台给出明确结论，不做跨平台分支。
  if (platform !== 'win32') return { ok: false, error: 'unsupported' };
  const target = String(dir ?? '').trim();
  if (!target) return { ok: false, error: 'not-found' };
  try {
    if (!statSync(target).isDirectory()) return { ok: false, error: 'not-found' };
  } catch {
    return { ok: false, error: 'not-found' };
  }
  try {
    (opts.run ?? defaultRun)(target);
    return { ok: true };
  } catch {
    return { ok: false, error: 'failed' };
  }
}
