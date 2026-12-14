export declare const SETTINGS_SPEC: {
    readonly selectedWallpaperId: {
        readonly default: "";
    };
    readonly wallpaperDir: {
        readonly default: "";
    };
    readonly weAssetsDir: {
        readonly default: "";
    };
    readonly customMediaPath: {
        readonly default: "";
    };
    readonly overlayOpacity: {
        readonly default: 0.35;
        readonly min: 0;
        readonly max: 1;
    };
    readonly blurEnabled: {
        readonly default: false;
    };
    readonly blurRadius: {
        readonly default: 12;
        readonly min: 0;
        readonly max: 64;
    };
    readonly chatGlassEnabled: {
        readonly default: true;
    };
    readonly chatGlassStrength: {
        readonly default: 20;
        readonly min: 0;
        readonly max: 100;
    };
    readonly kenBurns: {
        readonly default: true;
    };
    readonly glowEnabled: {
        readonly default: true;
    };
    readonly glowThreshold: {
        readonly default: 0.65;
        readonly min: 0;
        readonly max: 0.99;
    };
    readonly glowStrength: {
        readonly default: 0.35;
        readonly min: 0;
        readonly max: 4;
    };
    readonly paused: {
        readonly default: false;
    };
    readonly pauseOnHidden: {
        readonly default: true;
    };
    readonly qualityScale: {
        readonly default: 1;
        readonly min: 0.5;
        readonly max: 1;
    };
    readonly soundEnabled: {
        readonly default: true;
    };
    readonly soundVolume: {
        readonly default: 1;
        readonly min: 0;
        readonly max: 1;
    };
    readonly mediaIntegrationEnabled: {
        readonly default: true;
    };
    readonly textColorMode: {
        readonly default: "auto";
    };
    readonly textColor: {
        readonly default: "#ffffff";
    };
    readonly textOutline: {
        readonly default: 0;
        readonly min: 0;
        readonly max: 3;
    };
    readonly fitMode: {
        readonly default: "cover";
    };
    readonly rotationEnabled: {
        readonly default: false;
    };
    readonly rotationIntervalMs: {
        readonly default: 300000;
        readonly min: 60000;
        readonly max: 1800000;
    };
    readonly rotationOrder: {
        readonly default: "sequential";
    };
    readonly frameCacheEnabled: {
        readonly default: true;
    };
    readonly bootAnimationEnabled: {
        readonly default: false;
    };
    readonly bootAnimationSource: {
        readonly default: "we";
    };
    readonly bootAnimationWallpaperId: {
        readonly default: "";
    };
    readonly bootAnimationWallpaperKind: {
        readonly default: "";
    };
    readonly bootAnimationLocalPath: {
        readonly default: "";
    };
    readonly bootAnimationFitMode: {
        readonly default: "cover";
    };
    readonly bootAnimationMaxDurationMs: {
        readonly default: 6000;
        readonly min: 0;
        readonly max: 30000;
    };
    readonly bootAnimationSoundEnabled: {
        readonly default: true;
    };
    readonly bootAnimationVolume: {
        readonly default: 1;
        readonly min: 0;
        readonly max: 1;
    };
    readonly texMaxMipBytes: {
        readonly default: number;
        readonly min: 1;
        readonly max: number;
    };
    readonly texMaxTextureBytes: {
        readonly default: number;
        readonly min: 1;
        readonly max: number;
    };
    readonly texMaxMipCount: {
        readonly default: 4096;
        readonly min: 1;
        readonly max: number;
    };
    readonly texMaxDimension: {
        readonly default: 16384;
        readonly min: 1;
        readonly max: number;
    };
};
/** 各设置项默认值（派生自 SETTINGS_SPEC，保留字面量类型）。 */
export declare const SETTINGS_DEFAULTS: { readonly [K in keyof typeof SETTINGS_SPEC]: (typeof SETTINGS_SPEC)[K]["default"]; };
