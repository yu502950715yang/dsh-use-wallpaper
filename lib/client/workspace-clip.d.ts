export declare const WORKSPACE_CLIP_VAR = "--wp-workspace-clip-top";
/**
 * 安装滚动同步与 DOM 变更同步（HMR、切换 tab 后工作区重新挂载也能立即对齐）。
 * 返回清理函数：只移除本实例的监听，不清变量（可能已被新 HMR 实例写入）。
 */
export declare function installWorkspaceClip(doc?: Document): () => void;
