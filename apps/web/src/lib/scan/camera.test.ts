import { afterEach, describe, expect, it, vi } from "vitest";
import { canScanWithCamera, createCodeReader } from "./camera";

const scope = globalThis as { BarcodeDetector?: unknown };

function browser(options: { formats?: string[]; codes?: string[] }) {
  scope.BarcodeDetector = class {
    static getSupportedFormats = async () => options.formats ?? ["qr_code"];
    detect = async () =>
      (options.codes ?? []).map((rawValue) => ({ rawValue }));
  };
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => null },
  });
}

afterEach(() => {
  scope.BarcodeDetector = undefined;
  vi.unstubAllGlobals();
});

describe("reading codes with the camera", () => {
  it("is offered only where the browser can read codes and open a camera", () => {
    expect(canScanWithCamera()).toBe(false);
    browser({});
    expect(canScanWithCamera()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(canScanWithCamera()).toBe(false);
  });

  it("reads the first code, trimmed, and nothing from an empty frame", async () => {
    browser({ codes: [" BIN-A1 ", "P-1"] });
    const read = await createCodeReader();
    expect(await read?.({} as CanvasImageSource)).toBe("BIN-A1");
    browser({ codes: [] });
    const empty = await createCodeReader();
    expect(await empty?.({} as CanvasImageSource)).toBeNull();
  });

  it("has no reader when the browser knows no code type", async () => {
    browser({ formats: [] });
    expect(await createCodeReader()).toBeNull();
  });
});
