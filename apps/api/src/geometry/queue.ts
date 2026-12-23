import { inArray, notInArray, or, sql } from "drizzle-orm";
import db from "../database";
import { geometryModelTable } from "../database/schema";
import { geometryColumns } from "./files";
import { geometryReads } from "./settings";
import type { GeometryRow } from "./state";

// The queue of the geometry service is the geometry_model table itself: a
// row per source file, written when the file is stored or first listed. The
// runner (runner.ts) registers itself here, so writers don't load it.

type Writer = Pick<typeof db, "insert">;

let wake: () => void = () => {};
export function registerGeometryRunner(run: () => void): void {
  wake = run;
}

export type GeometrySource =
  | { fileId: string; assetId?: undefined }
  | { assetId: string; fileId?: undefined };

function valuesOf(workspaceId: string, source: GeometrySource) {
  return {
    workspaceId,
    fileId: source.fileId ?? null,
    assetId: source.assetId ?? null,
  };
}

/**
 * Queues the files the service reads and that were never queued. Returns
 * the new rows by source id. Call it after the files' rows are committed.
 */
export async function queueGeometry(
  workspaceId: string,
  files: ReadonlyArray<{ source: GeometrySource; fileName: string }>,
  writer: Writer = db,
): Promise<Map<string, GeometryRow>> {
  const wanted = files.filter((file) => geometryReads(file));
  if (wanted.length === 0) return new Map();
  const rows = await writer
    .insert(geometryModelTable)
    .values(wanted.map((file) => valuesOf(workspaceId, file.source)))
    .onConflictDoNothing()
    .returning({
      ...geometryColumns,
      fileId: geometryModelTable.fileId,
      assetId: geometryModelTable.assetId,
    });
  if (rows.length > 0) wake();
  return new Map(
    rows.map(({ fileId, assetId, ...row }) => [fileId ?? assetId ?? "", row]),
  );
}

/**
 * Makes a file's derived files again. What it has stays until the new ones
 * are ready. False while a run is queued or under way.
 */
export async function requeueGeometry(
  workspaceId: string,
  source: GeometrySource,
): Promise<boolean> {
  const rows = await db
    .insert(geometryModelTable)
    .values(valuesOf(workspaceId, source))
    .onConflictDoUpdate({
      target: source.fileId
        ? geometryModelTable.fileId
        : geometryModelTable.assetId,
      set: {
        status: "queued",
        reason: null,
        attempts: 0,
        runId: null,
        lockedUntil: null,
        availableAt: sql`now()`,
        requestedAt: sql`now()`,
      },
      setWhere: notInArray(geometryModelTable.status, ["queued", "running"]),
    })
    .returning({ id: geometryModelTable.id });
  if (rows.length > 0) wake();
  return rows.length > 0;
}

/** The rows of these sources, by source id. */
export async function geometryOf(ids: {
  fileIds?: readonly string[];
  assetIds?: readonly string[];
}): Promise<Map<string, typeof geometryModelTable.$inferSelect>> {
  const fileIds = [...(ids.fileIds ?? [])];
  const assetIds = [...(ids.assetIds ?? [])];
  if (fileIds.length + assetIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(geometryModelTable)
    .where(
      or(
        fileIds.length > 0
          ? inArray(geometryModelTable.fileId, fileIds)
          : undefined,
        assetIds.length > 0
          ? inArray(geometryModelTable.assetId, assetIds)
          : undefined,
      ),
    );
  return new Map(rows.map((row) => [row.fileId ?? row.assetId ?? "", row]));
}
