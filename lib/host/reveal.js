import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
function defaultRun(dir) {
    // windowsHide 防止控制台窗口闪一下；回调里回调错误一律吞掉（启动失败会在同步 try 里体现）。
    execFile('explorer.exe', [dir], { windowsHide: true }, () => { });
}
/** 打开目录；平台不支持 / 目标不是已存在的目录 / 启动失败都返回结果而不抛。 */
export function revealInExplorer(dir, opts = {}) {
    const platform = opts.platform ?? process.platform;
    // 打包产物只声明 win32；其它平台给出明确结论，不做跨平台分支。
    if (platform !== 'win32')
        return { ok: false, error: 'unsupported' };
    const target = String(dir ?? '').trim();
    if (!target)
        return { ok: false, error: 'not-found' };
    try {
        if (!statSync(target).isDirectory())
            return { ok: false, error: 'not-found' };
    }
    catch {
        return { ok: false, error: 'not-found' };
    }
    try {
        (opts.run ?? defaultRun)(target);
        return { ok: true };
    }
    catch {
        return { ok: false, error: 'failed' };
    }
}
