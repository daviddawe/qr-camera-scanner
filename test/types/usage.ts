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
    type CameraErrorKind,
    type DecoderInfo,
    type Region,
    type ScannerStats,
    type ScanResult,
} from 'qr-camera-scanner';

declare const video: HTMLVideoElement;
declare const frame: HTMLElement;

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
    onError: (error: unknown) => void error,
});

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
    scanner.destroy();
    void [engine, stats, torchOn, zoom, region, label, kind];
}

const center: Region = centerRegion(1280, 720, 0.5);
const mapped: Region | null = frameRegion({ width: 1280, height: 720 }, { left: 0, top: 0, width: 360, height: 640 }, { left: 80, top: 220, width: 200, height: 200 }, false, 'contain');
const repeat = new RepeatFilter(5000);
const dark = new DarkWatch(50, 2000);
const readStats = new ReadStats(2000);
const defaultRate: number = DEFAULT_OPTIONS.maxScansPerSecond;

// @ts-expect-error the camera must be a string
new QrCameraScanner(video, () => {}, { camera: 3 });
// @ts-expect-error onDecode is required
new QrCameraScanner(video);
// @ts-expect-error fit must be a CSS object-fit value
frameRegion({ width: 1, height: 1 }, { left: 0, top: 0, width: 1, height: 1 }, { left: 0, top: 0, width: 1, height: 1 }, false, 'stretch');

void [exercise, center, mapped, repeat.offer('a'), dark.update(10, 0), readStats.snapshot(), defaultRate];
