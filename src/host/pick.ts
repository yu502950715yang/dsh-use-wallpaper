import { execFile } from 'node:child_process';

// 「选择路径」：浏览器拿不到文件夹/文件的绝对路径（<input type=file> 只给文件名，
// webkitdirectory 同样），所以由 host 弹 Windows 系统对话框再回传路径。
// 执行器可注入 —— 单测绝不弹真对话框；超时必杀子进程，避免挂死的 PowerShell 留在宿主里。

export type PickMode = 'dir' | 'file';

export type PickResult =
  | { ok: true; path: string }
  | { ok: false; error: 'cancelled' | 'unsupported' | 'timeout' | 'failed' };

export interface PickOutcome {
  /** 用户选中的路径；null = 取消。 */
  path: string | null;
  /** 超时被杀（与「取消」区分开：取消是用户的正常动作）。 */
  timedOut?: boolean;
}

/** 执行器：弹对话框并等待结果（生产走 PowerShell + WinForms）。 */
export type PickRunner = (mode: PickMode, timeoutMs: number) => Promise<PickOutcome>;

/** 默认超时：用户可能开着对话框去干别的，给足时间又不至于永久挂住。 */
export const PICK_TIMEOUT_MS = 180_000;

const FILE_FILTER = '*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm;*.mov;*.m4v;*.ogv';

function scriptFor(mode: PickMode): string {
  const head = 'Add-Type -AssemblyName System.Windows.Forms | Out-Null;';
  // 路径用 base64(UTF-8) 回传：中文 Windows 控制台是 GBK，直接输出中文到 stdout 会被 Node
  // 按 UTF-8 解码成乱码（实测「我的壁纸」→ ?????）。base64 是纯 ASCII，与控制台代码页无关。
  const emit = (expr: string): string =>
    `if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(${expr}))) }`;
  // -STA 是 WinForms 对话框的前提（PowerShell 7 默认 MTA）；取消时不输出任何内容。
  if (mode === 'dir') {
    return `${head} $d = New-Object System.Windows.Forms.FolderBrowserDialog; `
      + `$d.Description = '选择自定义壁纸文件夹'; `
      + emit('$d.SelectedPath');
  }
  return `${head} $d = New-Object System.Windows.Forms.OpenFileDialog; `
    + `$d.Filter = '图片与视频|${FILE_FILTER}'; `
    + emit('$d.FileName');
}

/** 解 PowerShell 的 base64(UTF-8) 输出；空/无法解码 → null（= 取消）。 */
export function decodePickOutput(stdout: string): string | null {
  const raw = String(stdout ?? '').trim();
  if (!raw) return null;
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
    return decoded ? decoded : null;
  } catch {
    return null;
  }
}

const defaultRun: PickRunner = (mode, timeoutMs) => new Promise<PickOutcome>((resolve) => {
  execFile(
    'powershell.exe',
    ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', scriptFor(mode)],
    { windowsHide: true, timeout: timeoutMs },
    (error, stdout) => {
      if (error) {
        // execFile 的超时会 kill 子进程并带 killed=true；其余失败（powershell 缺失等）算 failed。
        resolve({ path: null, timedOut: (error as { killed?: boolean }).killed === true });
        return;
      }
      resolve({ path: decodePickOutput(stdout) });
    },
  );
});

export interface PickOptions {
  /** 测试注入；缺省 = PowerShell + WinForms。 */
  run?: PickRunner;
  /** 测试注入；缺省 = process.platform。 */
  platform?: NodeJS.Platform;
  timeoutMs?: number;
}

/** 弹系统对话框选路径；取消/超时/失败都返回结果而不抛。 */
export async function pickPath(mode: PickMode, opts: PickOptions = {}): Promise<PickResult> {
  const platform = opts.platform ?? process.platform;
  if (platform !== 'win32') return { ok: false, error: 'unsupported' };
  const timeoutMs = opts.timeoutMs ?? PICK_TIMEOUT_MS;
  try {
    const outcome = await (opts.run ?? defaultRun)(mode, timeoutMs);
    if (outcome.timedOut) return { ok: false, error: 'timeout' };
    const picked = String(outcome.path ?? '').trim();
    if (!picked) return { ok: false, error: 'cancelled' };
    return { ok: true, path: picked };
  } catch {
    return { ok: false, error: 'failed' };
  }
}
