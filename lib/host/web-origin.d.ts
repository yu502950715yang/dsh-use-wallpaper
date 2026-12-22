export interface WebOriginDescriptor {
    version: 1;
    baseUrl: string;
}
export interface WebOriginServer {
    ensureStarted(): Promise<WebOriginDescriptor>;
    dispose(): Promise<void>;
}
export interface WebOriginOptions {
    getWallpaperDir: () => string;
    maxBytes?: number;
}
export type ParsedWebRange = {
    kind: 'none';
} | {
    kind: 'range';
    start: number;
    end: number;
} | {
    kind: 'unsatisfiable';
} | {
    kind: 'ignore';
};
export declare function parseWebRange(value: string | string[] | undefined, size: number): ParsedWebRange;
export declare function createWebOriginServer(options: WebOriginOptions): WebOriginServer;
