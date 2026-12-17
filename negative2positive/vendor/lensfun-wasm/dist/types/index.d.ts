export declare const LF_SEARCH_LOOSE = 1;
export declare const LF_SEARCH_SORT_AND_UNIQUIFY = 2;
export declare const LF_MODIFY_TCA = 1;
export declare const LF_MODIFY_VIGNETTING = 2;
export declare const LF_MODIFY_DISTORTION = 8;
export declare const LF_MODIFY_GEOMETRY = 16;
export declare const LF_MODIFY_SCALE = 32;
export declare const LF_MODIFY_PERSPECTIVE = 64;
export interface LensfunModule {
    cwrap: (ident: string, returnType: string | null, argTypes: string[]) => (...args: unknown[]) => unknown;
    UTF8ToString: (ptr: number) => string;
    _malloc: (size: number) => number;
    _free: (ptr: number) => void;
    /**
     * The core's float view of its memory, which the map builders copy from.
     * Cores built before 0.1.4 do not export it (newer Emscripten releases put
     * no HEAP views on Module unless asked), and their maps cannot be read.
     */
    HEAPF32?: Float32Array;
    /**
     * The grid flags the core's map builders understand (1: `coverFrame`).
     * Cores before 0.1.4 do not export it and build the default grid only.
     */
    _lfw_grid_flags?: () => number;
}
export interface LensfunInitOptions {
    moduleFactory?: (options?: Record<string, unknown>) => Promise<LensfunModule>;
    moduleJsUrl?: string;
    wasmUrl?: string;
    dataUrl?: string;
    locateFile?: (path: string, prefix: string) => string;
    dbPath?: string;
    autoInitDb?: boolean;
}
export interface LensMatch {
    handle: number;
    maker: string;
    model: string;
    score: number;
    minFocal: number;
    maxFocal: number;
    minAperture: number;
    maxAperture: number;
    cropFactor: number;
}
export interface CameraMatch {
    maker: string;
    model: string;
    variant: string;
    mount: string;
    cropFactor: number;
    score: number;
}
export interface SearchLensesInput {
    lensMaker?: string;
    lensModel: string;
    cameraMaker?: string;
    cameraModel?: string;
    searchFlags?: number;
}
export interface SearchCamerasInput {
    maker?: string;
    model?: string;
    searchFlags?: number;
}
export interface MapGridInput {
    lensHandle: number;
    width: number;
    height: number;
    focal: number;
    crop: number;
    step?: number;
    reverse?: boolean;
    /**
     * Whether the grid covers the frame. Nodes sit every `step` pixels from 0
     * (node i at pixel i * step). By default the grid ends on the last node at
     * or before the last pixel, `floor((size - 1) / step) + 1` nodes per axis,
     * so the last `(size - 1) % step` columns and rows lie past it with no
     * node to interpolate towards. With `coverFrame` it has
     * `ceil((size - 1) / step) + 1`: one more node per axis where `step` does
     * not divide `size - 1`, up to `step - 1` pixels past the last pixel and
     * computed by Lensfun like the others, so every pixel lies between nodes
     * and interpolation at `x / step` needs no clamping. Default `false`.
     */
    coverFrame?: boolean;
}
export interface CorrectionInput extends MapGridInput {
    includeTca?: boolean;
    includeVignetting?: boolean;
    aperture?: number;
    distance?: number;
}
export interface CorrectionMaps {
    gridWidth: number;
    gridHeight: number;
    step: number;
    geometry: Float32Array;
    tca?: Float32Array;
    vignetting?: Float32Array;
}
export interface SubpixelGeometryMap {
    gridWidth: number;
    gridHeight: number;
    step: number;
    /**
     * Per grid node, the source x, y of red, green and blue with distortion and
     * TCA corrected together: [rx, ry, gx, gy, bx, by, ...].
     */
    coords: Float32Array;
    /** The corrections applied: LF_MODIFY_DISTORTION and/or LF_MODIFY_TCA. */
    modifications: number;
}
export interface VignettingMapInput extends MapGridInput {
    aperture: number;
    distance?: number;
}
export interface VignettingMap {
    gridWidth: number;
    gridHeight: number;
    step: number;
    /** Per grid node, the gains of red, green and blue: [rGain, gGain, bGain, ...]. */
    gains: Float32Array;
}
type CFn = (...args: unknown[]) => unknown;
interface NativeFns {
    init: CFn;
    dispose: CFn;
    findLensesJson: CFn;
    findCamerasJson: CFn;
    availableMods: CFn;
    buildGeometryMap: CFn;
    buildTcaMap: CFn;
    buildSubpixelGeometryMap: CFn;
    buildVignettingMap: CFn;
    freePtr: CFn;
}
export declare class LensfunClient {
    private readonly module;
    private readonly fns;
    private readonly gridFlagsSupported;
    private disposed;
    constructor(module: LensfunModule, fns: NativeFns);
    dispose(): void;
    searchLenses(input: SearchLensesInput): LensMatch[];
    searchCameras(input: SearchCamerasInput): CameraMatch[];
    getAvailableModifications(lensHandle: number, crop: number): number;
    buildCorrectionMaps(input: CorrectionInput): CorrectionMaps;
    /**
     * Distortion and TCA corrected together, in one map: Lensfun's
     * ApplySubpixelGeometryDistortion, which moves every channel by the
     * distortion correction and then red and blue by the TCA correction at
     * that distorted position. Use it instead of combining `geometry` and
     * `tca` from buildCorrectionMaps: `tca` is built with TCA correction alone,
     * so its coordinates carry no distortion.
     *
     * A lens without TCA calibration gets its distortion correction for all
     * three channels (`modifications` then lacks LF_MODIFY_TCA); one with
     * neither calibration throws (code -4).
     */
    buildSubpixelGeometryMap(input: MapGridInput): SubpixelGeometryMap;
    /**
     * Vignetting gains alone, without a geometry map: the `vignetting` map of
     * buildCorrectionMaps with includeVignetting, for the same grid. Use it
     * for a lens without distortion calibration too: buildCorrectionMaps
     * builds the geometry map first, which such a lens fails (code -4).
     * Throws (code -4) when the lens has no vignetting calibration for this
     * crop factor.
     */
    buildVignettingMap(input: VignettingMapInput): VignettingMap;
    private runFloatMap;
    private callFloatMap;
    private ensureAlive;
}
export declare function createLensfun(options?: LensfunInitOptions): Promise<LensfunClient>;
export {};
//# sourceMappingURL=index.d.ts.map