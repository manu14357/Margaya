import type { GeometryFiles } from "./files";
import { geometryReads } from "./settings";
import type { GeometryFailure, GeometryStatus, GeometrySummary } from "./types";

// What a file's own answer says about its derived files.

export type GeometryRow = GeometryFiles & {
  id: string;
  status: GeometryStatus;
  reason: GeometryFailure | null;
  finishedAt: Date | null;
  summary: GeometrySummary | null;
};

/** `on`: the service is set up and reads this file, so waiting makes sense. */
export function geometryState(row: GeometryRow | null, on: boolean) {
  if (!row || (!on && !row.summary)) return null;
  return {
    id: row.id,
    status: on ? row.status : ("ready" as const),
    reason: on ? row.reason : null,
    hasParts: row.treeBytes !== null,
    dimensions: row.summary?.dimensions ?? 0,
  };
}

/** The 3D files of a task attachment, served by the geometry routes. */
export function toGeometryModel(
  row: GeometryRow | null,
  fileName: string,
  apiBaseUrl: string,
) {
  const state = geometryState(row, geometryReads({ fileName }));
  if (!row || !state) return null;
  const url = `${apiBaseUrl}/geometry/models/${row.id}`;
  // Versioned, so a model made again is fetched again.
  const version = row.finishedAt?.getTime() ?? 0;
  return {
    ...state,
    webUrl: row.webBytes === null ? null : `${url}/web?v=${version}`,
    webSize: row.webBytes,
    posterUrl: row.posterBytes === null ? null : `${url}/poster?v=${version}`,
    size: row.summary?.size ?? null,
    area: row.summary?.area ?? null,
    volume: row.summary?.volume ?? null,
  };
}
