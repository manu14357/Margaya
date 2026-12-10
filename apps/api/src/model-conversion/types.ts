// Shared by the API process and the converter's own process (worker.ts), so
// it imports nothing.

export const MODEL_STATUSES = ["queued", "running", "ready", "failed"] as const;
export type ModelStatus = (typeof MODEL_STATUSES)[number];

/**
 * Why a model has no web version. Codes only: the web app says them in the
 * reader's language, and no file system or kernel text ever leaves the
 * server.
 */
export const MODEL_FAILURES = [
  "too_large",
  "unreadable",
  "empty",
  "missing_parts",
  "too_complex",
  "timeout",
  "storage",
  "interrupted",
] as const;
export type ModelFailure = (typeof MODEL_FAILURES)[number];

/** What the converter measured. Lengths in millimetres. */
export type RecordModelFacts = {
  /** Size along the file's own X, Y and Z. */
  size: [number, number, number] | null;
  area: number | null;
  /** Null when the surface isn't closed, so there is nothing to measure. */
  volume: number | null;
  triangles: number;
  parts: number;
};

/** What the API hands the converter. */
export type ConvertJob = {
  input: string;
  /** The file's extension, lower case. */
  extension: string;
  /** Where to write; the converter leaves out what it can't make. */
  webModel: string;
  poster: string;
};

export type ConvertAnswer =
  | {
      ok: true;
      /** False when the file is a web model already (glTF). */
      webModel: boolean;
      poster: boolean;
      facts: RecordModelFacts;
    }
  | { ok: false; reason: ModelFailure };

/** A failure with a reason worth showing. */
export class ModelConversionError extends Error {
  constructor(readonly reason: ModelFailure) {
    super(reason);
    this.name = "ModelConversionError";
  }
}
