export declare const MAX_METADATA_BYTES: number;
export declare const MAX_WEB_ASSET_BYTES: number;
export declare const MAX_PREVIEW_BYTES: number;
/** 先查大小再读：超限/非文件/不可读一律 null（调用方按未命中处理）。 */
export declare function readFileLimited(path: string, maxBytes: number): Buffer | null;
