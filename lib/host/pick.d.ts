export type PickMode = 'dir' | 'file';
export type PickResult = {
    ok: true;
    path: string;
} | {
    ok: false;
    error: 'cancelled' | 'unsupported' | 'timeout' | 'failed';
};
export interface PickOutcome {
    /** 用户选中的路径；null = 取消。 */
    path: string | null;
    /** 超时被杀（与「取消」区分开：取消是用户的正常动作）。 */
    timedOut?: boolean;
}
/** 执行器：弹对话框并等待结果（生产走 PowerShell + WinForms）。 */
export type PickRunner = (mode: PickMode, timeoutMs: number) => Promise<PickOutcome>;
/** 默认超时：用户可能开着对话框去干别的，给足时间又不至于永久挂住。 */
export declare const PICK_TIMEOUT_MS = 180000;
/** 解 PowerShell 的 base64(UTF-8) 输出；空/无法解码 → null（= 取消）。 */
export declare function decodePickOutput(stdout: string): string | null;
export interface PickOptions {
    /** 测试注入；缺省 = PowerShell + WinForms。 */
    run?: PickRunner;
    /** 测试注入；缺省 = process.platform。 */
    platform?: NodeJS.Platform;
    timeoutMs?: number;
}
/** 弹系统对话框选路径；取消/超时/失败都返回结果而不抛。 */
export declare function pickPath(mode: PickMode, opts?: PickOptions): Promise<PickResult>;
