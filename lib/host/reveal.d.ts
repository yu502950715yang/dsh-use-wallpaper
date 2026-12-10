export type RevealResult = {
    ok: true;
} | {
    ok: false;
    error: 'unsupported' | 'not-found' | 'failed';
};
/** 执行器：只负责启动，不等结果（explorer 成功时也常返回非零退出码）。 */
export type RevealRunner = (dir: string) => void;
export interface RevealOptions {
    /** 测试注入；缺省 = explorer.exe。 */
    run?: RevealRunner;
    /** 测试注入；缺省 = process.platform。 */
    platform?: NodeJS.Platform;
}
/** 打开目录；平台不支持 / 目标不是已存在的目录 / 启动失败都返回结果而不抛。 */
export declare function revealInExplorer(dir: string, opts?: RevealOptions): RevealResult;
