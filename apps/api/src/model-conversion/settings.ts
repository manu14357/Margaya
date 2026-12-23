import { parseBoolean, parsePositiveInt } from "../storage/s3";
import { cadFormatOf, kernelDirectory } from "./geometry/kernel";

// Server conversion of 3D and CAD files. On by default and limited; with it
// off, the web app reads the original file in the browser.

const MB = 1024 * 1024;

export type ModelConversionSettings = {
  enabled: boolean;
  /** Larger files are left to the browser. */
  maxBytes: number;
  timeoutMs: number;
  /** The converter's own heap; the API's is untouched. */
  memoryMb: number;
};

export function modelConversionSettings(): ModelConversionSettings {
  const env = process.env;
  return {
    enabled: parseBoolean(env.MODEL_CONVERSION_ENABLED, true),
    maxBytes: parsePositiveInt(env.MODEL_CONVERSION_MAX_BYTES, 100 * MB),
    timeoutMs:
      parsePositiveInt(env.MODEL_CONVERSION_TIMEOUT_SECONDS, 300) * 1000,
    memoryMb: Math.max(
      256,
      parsePositiveInt(env.MODEL_CONVERSION_MEMORY_MB, 1536),
    ),
  };
}

let kernelFound: boolean | null = null;

const MODEL_EXTENSIONS = new Set([
  "stl",
  "obj",
  "ply",
  "3mf",
  "glb",
  "gltf",
  "step",
  "stp",
  "iges",
  "igs",
  "brep",
  "brp",
]);

export function modelExtensionOf(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "";
}

/** Whether this server converts the file. CAD files need the kernel. */
export function convertsFile(file: { fileName: string; kind: string }) {
  if (file.kind !== "file") return false;
  const extension = modelExtensionOf(file.fileName);
  if (!MODEL_EXTENSIONS.has(extension)) return false;
  if (!modelConversionSettings().enabled) return false;
  if (!cadFormatOf(extension)) return true;
  kernelFound ??= kernelDirectory() !== null;
  return kernelFound;
}
