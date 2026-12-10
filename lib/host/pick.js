import { execFile } from 'node:child_process';
/** 默认超时：用户可能开着对话框去干别的，给足时间又不至于永久挂住。 */
export const PICK_TIMEOUT_MS = 180_000;
const FILE_FILTER = '*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm;*.mov;*.m4v;*.ogv';
function scriptFor(mode) {
    const head = 'Add-Type -AssemblyName System.Windows.Forms | Out-Null;';
    // -STA 是 WinForms 对话框的前提（PowerShell 7 默认 MTA）；输出走 stdout，取消时不输出。
    if (mode === 'dir') {
        return `${head} $d = New-Object System.Windows.Forms.FolderBrowserDialog; `
            + `$d.Description = '选择自定义壁纸文件夹'; `
            + `if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`;
    }
    return `${head} $d = New-Object System.Windows.Forms.OpenFileDialog; `
        + `$d.Filter = '图片与视频|${FILE_FILTER}'; `
        + `if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.FileName) }`;
}
const defaultRun = (mode, timeoutMs) => new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', scriptFor(mode)], { windowsHide: true, timeout: timeoutMs }, (error, stdout) => {
        if (error) {
            // execFile 的超时会 kill 子进程并带 killed=true；其余失败（powershell 缺失等）算 failed。
            resolve({ path: null, timedOut: error.killed === true });
            return;
        }
        const picked = String(stdout ?? '').trim();
        resolve({ path: picked ? picked : null });
    });
});
/** 弹系统对话框选路径；取消/超时/失败都返回结果而不抛。 */
export async function pickPath(mode, opts = {}) {
    const platform = opts.platform ?? process.platform;
    if (platform !== 'win32')
        return { ok: false, error: 'unsupported' };
    const timeoutMs = opts.timeoutMs ?? PICK_TIMEOUT_MS;
    try {
        const outcome = await (opts.run ?? defaultRun)(mode, timeoutMs);
        if (outcome.timedOut)
            return { ok: false, error: 'timeout' };
        const picked = String(outcome.path ?? '').trim();
        if (!picked)
            return { ok: false, error: 'cancelled' };
        return { ok: true, path: picked };
    }
    catch {
        return { ok: false, error: 'failed' };
    }
}
