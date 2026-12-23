import type { RecordModelFacts } from "../model-conversion/types";

// What the geometry service makes of a model file. Lengths are millimetres,
// angles degrees, along the file's own axes.

export const GEOMETRY_STATUSES = [
  "queued",
  "running",
  "ready",
  "failed",
] as const;
export type GeometryStatus = (typeof GEOMETRY_STATUSES)[number];

/**
 * Why there are no derived files. Codes only: no address, token or server
 * text ever reaches the browser.
 */
export const GEOMETRY_FAILURES = [
  "too_large",
  "unsupported",
  "unreadable",
  "timeout",
  "storage",
  "unavailable",
  "refused",
  "interrupted",
] as const;
export type GeometryFailure = (typeof GEOMETRY_FAILURES)[number];

export type Vec3 = [number, number, number];
export type Box = { min: Vec3; max: Vec3 };

/** One place a part or sub-assembly takes in the model. */
export type PartNode = {
  /** Stays the same when the file is converted again. */
  id: string;
  /** Equal for equal shapes; null when the service gives none. */
  shape: string | null;
  name: string;
  /** "#rrggbb". */
  color: string | null;
  /** How many times the model holds this part. */
  count: number;
  /** Column-major 4x4 in the model's own space. */
  transform: number[] | null;
  bounds: Box | null;
  volumeMm3: number | null;
  children: PartNode[];
};

export const DIMENSION_KINDS = [
  "dimension",
  "tolerance",
  "datum",
  "note",
] as const;
export type DimensionKind = (typeof DIMENSION_KINDS)[number];

/** A dimension, tolerance, datum or note written in the model (PMI). */
export type ModelDimension = {
  id: string;
  kind: DimensionKind;
  /** "diameter", "flatness" and so on, as the service names it. */
  type: string;
  /** As a drawing would print it. */
  text: string;
  nominal: number | null;
  /** Signed deviations from the nominal; a tolerance zone is `upper`. */
  upper: number | null;
  lower: number | null;
  unit: "mm" | "deg" | null;
  datums: string[];
  modifiers: string[];
  partIds: string[];
  position: Vec3 | null;
};

/** Kept on the row, so lists need no stored file. */
export type GeometrySummary = RecordModelFacts & {
  /** Centre of gravity of the whole model, as if of one material. */
  centre: Vec3 | null;
  /** Dimensions, tolerances, datums and notes in the model. */
  dimensions: number;
  format: string | null;
  /** Codes of what the service could not do. */
  warnings: string[];
};

/** A failure with a reason worth showing. */
export class GeometryError extends Error {
  constructor(
    readonly reason: GeometryFailure,
    /** The same file may work later: the service is down, busy or slow. */
    readonly retry = false,
    readonly retryAfterMs: number | null = null,
  ) {
    super(reason);
    this.name = "GeometryError";
  }
}
