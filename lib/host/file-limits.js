import { readFileSync, statSync } from 'node:fs';
export const MAX_METADATA_BYTES = 1 << 20; // 1 MiB
export const MAX_WEB_ASSET_BYTES = 128 << 20; // 128 MiB（本机最大 web 视频 63.7 MB）
export const MAX_PREVIEW_BYTES = 128 << 20;
/** 先查大小再读：超限/非文件/不可读一律 null（调用方按未命中处理）。 */
export function readFileLimited(path, maxBytes) {
    try {
        const st = statSync(path);
        if (!st.isFile() || st.size > maxBytes)
            return null;
        return readFileSync(path);
    }
    catch {
        return null;
    }
}
