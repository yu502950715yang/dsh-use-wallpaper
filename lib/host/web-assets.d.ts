export declare const MIME: Record<string, string>;
export declare function isSafeToken(s: string): boolean;
export type WebAsset = {
    ok: true;
    filePath: string;
    rel: string;
    size: number;
};
export type WebAssetResolution = WebAsset | {
    ok: false;
    status: 400 | 404 | 413;
    error: string;
};
export declare function resolveWebAsset(rootDir: string, id: string, rest: string[], maxBytes?: number): WebAssetResolution;
export declare function isWebHtmlPath(name: string): boolean;
export declare function webAssetContentType(name: string): string;
export declare function renderWebAssetBody(asset: WebAsset): Buffer;
