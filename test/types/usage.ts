// Compile-only check of the published type definitions (npm run typecheck).
// Every call here must type-check; the @ts-expect-error lines must not.
import QrCameraScanner, {
    cameraErrorKind,
    centerRegion,
    DarkWatch,
    DEFAULT_OPTIONS,
    frameRegion,
    ReadStats,
    RepeatFilter,
    ImageScanner,
    scanImage,
    SCAN_IMAGE_DEFAULTS,
    SlowWatch,
    type CameraErrorKind,
    type ScanImageOptions,
    type DecoderInfo,
    type Region,
    type ScannerStats,
    type ScanResult,
} from 'qr-camera-scanner';

declare const video: HTMLVideoElement;
declare const frame: HTMLElement;
declare const file: File;

const scanner = new QrCameraScanner(video, (result: ScanResult) => {
    const text: string = result.data;
    const format: string = result.format;
    if (text.length === 0 || format !== 'qr_code') return false;
}, {
    camera: 'environment',
    formats: ['qr_code', 'ean_13'],
    region: frame,
    maxScansPerSecond: 8,
    videoConstraints: { frameRate: { ideal: 30 } },
    centerRegionShare: 0.5,
    repeatQuietMs: 5000,
    onDarkChange: (dark: boolean) => void dark,
    darkCheckIntervalMs: 500,
    collectStats: true,
    statsWindowMs: 3000,
    onSlowChange: (slow: boolean) => void slow,
    slowFps: 6,
    slowForMs: 3000,
    onError: (error: unknown) => void error,
});
new QrCameraScanner(video, () => {}, { centerRegionShare: null });

async function exercise(): Promise<void> {
    await scanner.start();
    const info: DecoderInfo = await scanner.decoderReady();
    const engine: 'native' | 'zxing' = info.engine;
    const stats: ScannerStats | null = scanner.stats();
    const torchOn: boolean = await scanner.setTorch(true);
    const zoom: number | null = await scanner.setZoom(2);
    const region: Region | null = scanner.scanRegion();
    const cameras = await QrCameraScanner.listCameras();
    const label: string = cameras[0].label;
    const kind: CameraErrorKind = cameraErrorKind(new Error('x'));
    await scanner.setCamera('user');
    scanner.forgetLastCode();
    scanner.restartQuiet();
    scanner.pause();
    scanner.resume();
    const slow: boolean = scanner.isSlow;
    const cameraFps: number | null = stats ? stats.cameraFps : null;
    scanner.destroy();

    const options: ScanImageOptions = { formats: ['qr_code'], maxSide: Infinity, timeoutMs: 60_000 };
    const fromFile: ScanResult[] = await scanImage(file, options);
    const viaClass: ScanResult[] = await QrCameraScanner.scanImage(new ImageData(1, 1));
    const defaultSide: number = SCAN_IMAGE_DEFAULTS.maxSide;
    const images = new ImageScanner({ maxSide: 4000 });
    const batch: ScanResult[][] = await Promise.all([images.scan(file), images.scan(file)]);
    images.close();
    void [engine, stats, torchOn, zoom, region, label, kind, slow, cameraFps, fromFile, viaClass, defaultSide, batch];
}

const center: Region = centerRegion(1280, 720, 0.5);
const mapped: Region | null = frameRegion({ width: 1280, height: 720 }, { left: 0, top: 0, width: 360, height: 640 }, { left: 80, top: 220, width: 200, height: 200 }, false, 'contain');
const repeat = new RepeatFilter(5000);
const dark = new DarkWatch(50, 2000);
const readStats = new ReadStats(2000);
const defaultRate: number = DEFAULT_OPTIONS.maxScansPerSecond;

const slowWatch = new SlowWatch(8, 4000);
// @ts-expect-error scanImage needs a picture, not a URL string
scanImage('https://example.com/code.png');
// @ts-expect-error the camera must be a string
new QrCameraScanner(video, () => {}, { camera: 3 });
// @ts-expect-error onDecode is required
new QrCameraScanner(video);
// @ts-expect-error fit must be a CSS object-fit value
frameRegion({ width: 1, height: 1 }, { left: 0, top: 0, width: 1, height: 1 }, { left: 0, top: 0, width: 1, height: 1 }, false, 'stretch');

void [exercise, slowWatch.update(0, 0), center, mapped, repeat.offer('a'), dark.update(10, 0), readStats.snapshot(), defaultRate];
