import { describe, expect, it } from "vitest";
import { cadFormatOf, isCadExtension } from "./cad-formats";
import { detectFileType } from "./detect";
import {
  CAD_PREVIEW_MAX_BYTES,
  PREVIEW_LIMITS,
  previewLimitFor,
} from "./limits";

const MB = 1024 * 1024;

describe("previewLimitFor", () => {
  it("caps CAD files at 80 MB", () => {
    expect(CAD_PREVIEW_MAX_BYTES).toBe(80 * MB);
    for (const name of [
      "a.step",
      "a.STP",
      "a.iges",
      "a.igs",
      "a.brep",
      "a.brp",
    ]) {
      expect(previewLimitFor(detectFileType({ name }))).toEqual({
        maxBytes: CAD_PREVIEW_MAX_BYTES,
      });
    }
  });

  it("leaves mesh models and every other kind at their own limit", () => {
    expect(previewLimitFor(detectFileType({ name: "a.stl" })).maxBytes).toBe(
      200 * MB,
    );
    expect(previewLimitFor(detectFileType({ name: "a.glb" }))).toBe(
      PREVIEW_LIMITS.model3d,
    );
    expect(previewLimitFor(detectFileType({ name: "a.csv" }))).toBe(
      PREVIEW_LIMITS.csv,
    );
  });
});

describe("cadFormatOf", () => {
  it("names the kernel's format for each extension", () => {
    expect(cadFormatOf("stp")).toBe("step");
    expect(cadFormatOf("STEP")).toBe("step");
    expect(cadFormatOf("igs")).toBe("iges");
    expect(cadFormatOf("brp")).toBe("brep");
    expect(cadFormatOf("stl")).toBeNull();
    expect(isCadExtension("obj")).toBe(false);
  });
});
