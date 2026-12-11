// Bar code and QR reading with the device's own detector. Not every browser
// has one, and a camera needs a secure page (HTTPS or localhost), so callers
// ask first and always offer a field to type the code in.

type Detected = { rawValue: string };
type Detector = { detect: (source: CanvasImageSource) => Promise<Detected[]> };
type DetectorClass = {
  new (options?: { formats: string[] }): Detector;
  getSupportedFormats?: () => Promise<string[]>;
};

function detectorClass(): DetectorClass | null {
  const found = (globalThis as { BarcodeDetector?: DetectorClass })
    .BarcodeDetector;
  return typeof found === "function" ? found : null;
}

export function canScanWithCamera(): boolean {
  return (
    detectorClass() !== null &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

/** A reader of every code type this device knows, or null without one. */
export async function createCodeReader(): Promise<
  ((source: CanvasImageSource) => Promise<string | null>) | null
> {
  const Detector = detectorClass();
  if (!Detector) return null;
  const formats =
    (await Detector.getSupportedFormats?.().catch(() => [])) ?? [];
  // A browser can have the class and no decoder behind it.
  if (Detector.getSupportedFormats && formats.length === 0) return null;
  const detector = new Detector(formats.length > 0 ? { formats } : undefined);
  return async (source) => {
    const [first] = await detector.detect(source);
    return first?.rawValue.trim() || null;
  };
}
