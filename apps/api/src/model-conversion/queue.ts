import { eq, inArray, notInArray, sql } from "drizzle-orm";
import db from "../database";
import { recordFileModelTable } from "../database/schema";
import { convertsFile } from "./settings";

// The conversion queue is the record_file_model table itself: a row per
// model file, written when the file is stored or first listed. The runner
// (runner.ts) registers itself here, so writers of files don't load it.

type Writer = Pick<typeof db, "insert" | "update" | "select">;

let wake: () => void = () => {};
let stop: (fileId: string) => void = () => {};

export function registerModelRunner(runner: {
  wake: () => void;
  stop: (fileId: string) => void;
}): void {
  wake = runner.wake;
  stop = runner.stop;
}

/**
 * Queues the files this server converts and that have no conversion yet.
 * Returns the ids it queued. Call it after the files' rows are committed.
 */
export async function queueModels(
  workspaceId: string,
  files: ReadonlyArray<{ id: string; fileName: string; kind: string }>,
  writer: Writer = db,
): Promise<string[]> {
  const ids = files.filter(convertsFile).map((file) => file.id);
  if (ids.length === 0) return [];
  const rows = await writer
    .insert(recordFileModelTable)
    .values(ids.map((fileId) => ({ fileId, workspaceId })))
    .onConflictDoNothing()
    .returning({ fileId: recordFileModelTable.fileId });
  if (rows.length > 0) wake();
  return rows.map((row) => row.fileId);
}

/**
 * Converts a file again: after a failure, or on request. What it already
 * has stays until the new one is ready. Does nothing while one is under way.
 */
export async function requeueModel(
  workspaceId: string,
  fileId: string,
): Promise<boolean> {
  const rows = await db
    .insert(recordFileModelTable)
    .values({ fileId, workspaceId })
    .onConflictDoUpdate({
      target: recordFileModelTable.fileId,
      set: {
        status: "queued",
        reason: null,
        attempts: 0,
        runId: null,
        lockedUntil: null,
        requestedAt: sql`now()`,
      },
      setWhere: notInArray(recordFileModelTable.status, ["queued", "running"]),
    })
    .returning({ fileId: recordFileModelTable.fileId });
  if (rows.length > 0) wake();
  return rows.length > 0;
}

/** The stored files made from these files, to delete along with them. */
export async function modelObjectKeys(
  reader: Pick<typeof db, "select">,
  scope: { fileIds: readonly string[] } | { workspaceId: string },
): Promise<string[]> {
  if ("fileIds" in scope && scope.fileIds.length === 0) return [];
  const rows = await reader
    .select({
      webKey: recordFileModelTable.webKey,
      posterKey: recordFileModelTable.posterKey,
    })
    .from(recordFileModelTable)
    .where(
      "fileIds" in scope
        ? inArray(recordFileModelTable.fileId, [...scope.fileIds])
        : eq(recordFileModelTable.workspaceId, scope.workspaceId),
    );
  return rows
    .flatMap((row) => [row.webKey, row.posterKey])
    .filter((key): key is string => key !== null);
}

/** Ends a conversion of a file that was just deleted. */
export function cancelModels(fileIds: readonly string[]): void {
  for (const fileId of fileIds) stop(fileId);
}

/** Of these keys, the ones a converted model uses (the upload sweep). */
export async function modelKeysInUse(
  keys: readonly string[],
): Promise<string[]> {
  if (keys.length === 0) return [];
  const list = [...keys];
  const [web, posters] = await Promise.all([
    db
      .select({ key: recordFileModelTable.webKey })
      .from(recordFileModelTable)
      .where(inArray(recordFileModelTable.webKey, list)),
    db
      .select({ key: recordFileModelTable.posterKey })
      .from(recordFileModelTable)
      .where(inArray(recordFileModelTable.posterKey, list)),
  ]);
  return [...web, ...posters]
    .map((row) => row.key)
    .filter((key): key is string => key !== null);
}
