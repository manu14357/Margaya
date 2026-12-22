import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { createId } from "@paralleldrive/cuid2";
import * as Sentry from "@sentry/node";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  assetTable,
  geometryModelTable,
  recordAttachmentTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { queueConversions } from "../model-conversion/queue";
import { createObjectSourceUrl, putPrivateObject } from "../storage/s3";
import { recordPendingUpload } from "../storage/upload-sweep";
import { convertGeometry, type GeometryAnswer } from "./client";
import {
  GEOMETRY_FILES,
  geometryFolderKey,
  removeGeometryFolders,
} from "./files";
import { registerGeometryRunner } from "./queue";
import { geometrySettings, geometrySourceBase } from "./settings";
import { GeometryError, type GeometryFailure } from "./types";

// Sends queued files to the geometry service, one at a time per instance,
// and stores what it made. Claims use FOR UPDATE SKIP LOCKED under a lease a
// heartbeat extends, like the built-in converter's queue, so any number of
// instances share it without Redis. A service that is down or busy is tried
// again, later each time; meanwhile the built-in converter makes the web
// model.

const LEASE_MS = 5 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
export const MAX_ATTEMPTS = 6;
/** The service fetches the file as soon as it takes the job. */
const SOURCE_TTL_SECONDS = 5 * 60;
const ORPHAN_BATCH = 100;

const gzipAsync = promisify(gzip);

type Claim = { id: string; runId: string; attempts: number };

let enabled = false;
/** Set while this server shuts down. */
let stopping = false;
let active: Promise<void> | null = null;
let rerun = false;
let running: AbortController | null = null;

/** A source that still exists; a deleted one has nothing to convert. */
const hasSource = sql`num_nonnulls(${geometryModelTable.fileId}, ${geometryModelTable.assetId}) = 1`;

/** Waits 30 s after the first failure, then 2, 8, 32 and 60 minutes. */
export function retryDelayMs(attempts: number): number {
  return Math.min(30_000 * 4 ** Math.max(0, attempts - 1), 60 * 60 * 1000);
}

/**
 * Claims the file that is due the longest, or null when none is. Without
 * `now`, "due" is by the database's clock, which wrote `availableAt`.
 */
export async function claimGeometry(now?: Date): Promise<Claim | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({
        id: geometryModelTable.id,
        attempts: geometryModelTable.attempts,
      })
      .from(geometryModelTable)
      .where(
        and(
          eq(geometryModelTable.status, "queued"),
          lte(geometryModelTable.availableAt, now ?? sql`now()`),
          hasSource,
        ),
      )
      .orderBy(asc(geometryModelTable.availableAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!next) return null;
    const runId = createId();
    const attempts = next.attempts + 1;
    await tx
      .update(geometryModelTable)
      .set({
        status: "running",
        runId,
        attempts,
        lockedUntil: new Date((now ?? new Date()).getTime() + LEASE_MS),
      })
      .where(eq(geometryModelTable.id, next.id));
    return { id: next.id, runId, attempts };
  });
}

/** This run still owns the row: not deleted, requeued or claimed again. */
function ownedBy(claim: Claim): SQL | undefined {
  return and(
    eq(geometryModelTable.id, claim.id),
    eq(geometryModelTable.status, "running"),
    eq(geometryModelTable.runId, claim.runId),
  );
}

async function loadSource(id: string) {
  const [row] = await db
    .select({
      workspaceId: geometryModelTable.workspaceId,
      folderKey: geometryModelTable.folderKey,
      fileId: recordAttachmentTable.id,
      fileKey: recordAttachmentTable.objectKey,
      fileName: recordAttachmentTable.fileName,
      fileKind: recordAttachmentTable.kind,
      recordType: recordAttachmentTable.recordType,
      recordId: recordAttachmentTable.recordId,
      assetId: assetTable.id,
      assetKey: assetTable.objectKey,
      assetName: assetTable.filename,
      projectId: assetTable.projectId,
      taskId: assetTable.taskId,
    })
    .from(geometryModelTable)
    .leftJoin(
      recordAttachmentTable,
      eq(recordAttachmentTable.id, geometryModelTable.fileId),
    )
    .leftJoin(assetTable, eq(assetTable.id, geometryModelTable.assetId))
    .where(eq(geometryModelTable.id, id))
    .limit(1);
  return row ?? null;
}
type Source = NonNullable<Awaited<ReturnType<typeof loadSource>>>;

/** Tells open pages that the file's 3D files changed (ids only). */
export async function announceGeometry(
  source: Pick<
    Source,
    | "workspaceId"
    | "fileId"
    | "recordType"
    | "recordId"
    | "assetId"
    | "projectId"
    | "taskId"
  >,
) {
  if (source.fileId && source.recordType && source.recordId) {
    await publishEvent("record.file_model_changed", {
      workspaceId: source.workspaceId,
      recordType: source.recordType,
      recordId: source.recordId,
      fileId: source.fileId,
    });
  } else if (source.assetId && source.taskId && source.projectId) {
    await publishEvent("task.attachment_model_changed", {
      taskId: source.taskId,
      projectId: source.projectId,
      attachmentId: source.assetId,
    });
  }
}

/** The built-in converter's turn, for a record file without a web model. */
async function fallBack(source: Source) {
  if (!source.fileId || !source.fileName || !source.fileKind) return;
  await queueConversions(source.workspaceId, [
    { id: source.fileId, fileName: source.fileName, kind: source.fileKind },
  ]);
}

async function store(folder: string, answer: GeometryAnswer) {
  const json = (value: unknown) => gzipAsync(JSON.stringify(value));
  const files = {
    web: answer.webModel ? await gzipAsync(answer.webModel) : null,
    poster: answer.thumbnail,
    tree: answer.tree ? await json(answer.tree) : null,
    pmi: answer.dimensions.length > 0 ? await json(answer.dimensions) : null,
  };
  const types = {
    web: "model/gltf-binary",
    poster: "image/png",
    tree: "application/json",
    pmi: "application/json",
  };
  for (const name of ["web", "poster", "tree", "pmi"] as const) {
    const bytes = files[name];
    if (!bytes) continue;
    const key = `${folder}/${GEOMETRY_FILES[name]}`;
    // Noted first, so a crash here leaves nothing behind for good.
    await recordPendingUpload(key);
    try {
      await putPrivateObject(key, bytes, types[name]);
    } catch {
      throw new GeometryError("storage", true);
    }
  }
  return {
    webBytes: files.web?.byteLength ?? null,
    posterBytes: files.poster?.byteLength ?? null,
    treeBytes: files.tree?.byteLength ?? null,
    pmiBytes: files.pmi?.byteLength ?? null,
  };
}

/** Sends a claimed file to the service and stores the result. */
export async function processGeometry(claim: Claim): Promise<void> {
  const source = await loadSource(claim.id);
  const sourceKey = source?.fileKey ?? source?.assetKey;
  const fileName = source?.fileName ?? source?.assetName;
  // Deleted meanwhile: maintainGeometry clears the row.
  if (!source || !sourceKey || !fileName) return;
  await announceGeometry(source);

  const controller = new AbortController();
  running = controller;
  const heartbeat = setInterval(() => {
    db.update(geometryModelTable)
      .set({ lockedUntil: new Date(Date.now() + LEASE_MS) })
      .where(and(ownedBy(claim), hasSource))
      .returning({ id: geometryModelTable.id })
      .then(
        // The file was deleted or queued again: nobody waits for this.
        (rows) => {
          if (rows.length === 0) controller.abort();
        },
        (error) => console.error("geometry: lease renewal failed", error),
      );
  }, HEARTBEAT_MS);
  heartbeat.unref();

  const folder = geometryFolderKey(sourceKey, `${claim.id}-${claim.runId}`);
  let stored = false;
  try {
    const sourceUrl = await createObjectSourceUrl(
      sourceKey,
      geometrySourceBase(),
      SOURCE_TTL_SECONDS,
    ).catch(() => {
      throw new GeometryError("storage", true);
    });
    const answer = await convertGeometry(
      { sourceUrl, fileName: fileName.slice(-200) },
      controller.signal,
    );
    stored = true;
    const sizes = await store(folder, answer);
    const [done] = await db
      .update(geometryModelTable)
      .set({
        status: "ready",
        reason: null,
        runId: null,
        lockedUntil: null,
        finishedAt: new Date(),
        folderKey: folder,
        ...sizes,
        summary: answer.summary,
      })
      .where(ownedBy(claim))
      .returning({ id: geometryModelTable.id });
    // Replaced by this one (another revision may still show the old one),
    // or made for a file that is gone.
    await removeGeometryFolders([done ? source.folderKey : folder]);
    if (!done) return;
    if (sizes.webBytes === null) await fallBack(source);
  } catch (error) {
    const known = error instanceof GeometryError ? error : null;
    if (!known) {
      // The id only: names and other workspace data never reach the logs.
      console.error(`geometry: converting ${claim.id} failed`, error);
      Sentry.captureException(error, { tags: { area: "geometry" } });
    }
    await settleFailure(claim, known);
    if (stored) await removeGeometryFolders([folder]);
    // Nobody waits for a picture until the service comes back.
    if (!controller.signal.aborted) await fallBack(source);
  } finally {
    clearInterval(heartbeat);
    running = null;
  }
  await announceGeometry(source);
}

async function settleFailure(claim: Claim, error: GeometryError | null) {
  const reason: GeometryFailure = error?.reason ?? "interrupted";
  const cleared = { runId: null, lockedUntil: null };
  // Stopped with this server, or the service was full: neither is a try.
  const free = stopping || error?.retryAfterMs != null;
  // A service that is down or set up wrong is the administrator's to fix:
  // its files keep their place, at an hourly try.
  const waits = reason === "unavailable" || reason === "refused";
  if (free || (error?.retry && (waits || claim.attempts < MAX_ATTEMPTS))) {
    const delay = stopping
      ? 0
      : (error?.retryAfterMs ?? retryDelayMs(claim.attempts));
    await db
      .update(geometryModelTable)
      .set({
        ...cleared,
        status: "queued",
        reason,
        availableAt: new Date(Date.now() + delay),
        attempts: free ? claim.attempts - 1 : claim.attempts,
      })
      .where(ownedBy(claim));
    return;
  }
  await db
    .update(geometryModelTable)
    .set({ ...cleared, status: "failed", reason, finishedAt: new Date() })
    .where(ownedBy(claim));
}

/** Claims and converts one file; false when none was due. */
export async function runNextGeometry(): Promise<boolean> {
  const claim = await claimGeometry();
  if (!claim) return false;
  await processGeometry(claim);
  return true;
}

/** Starts this instance's runner unless it is already running. */
export function kickGeometryRunner(): Promise<void> {
  if (!enabled || !geometrySettings()) return Promise.resolve();
  if (active) {
    rerun = true;
    return active;
  }
  const run = (async () => {
    try {
      do {
        rerun = false;
        while (enabled && geometrySettings() && (await runNextGeometry())) {
          // Until nothing is due.
        }
      } while (rerun && enabled);
    } catch (error) {
      console.error("geometry: the runner stopped", error);
      Sentry.captureException(error, { tags: { area: "geometry" } });
    } finally {
      active = null;
    }
  })();
  active = run;
  return run;
}

/** Files are sent from now on (the scheduler starts it). */
export function enableGeometryRunner(): void {
  enabled = true;
  stopping = false;
}

/** Shutdown: ends the running call and queues its file again. */
export async function stopGeometryRunner(): Promise<void> {
  enabled = false;
  stopping = true;
  running?.abort();
  await active;
}

/**
 * Every minute: queues again what a crash left behind, gives up after the
 * last attempt, clears what deleted files left in storage, then nudges the
 * runner. Without a service, waiting files go to the built-in converter
 * when they are next listed.
 */
export async function maintainGeometry(now: Date = new Date()) {
  const expired = and(
    eq(geometryModelTable.status, "running"),
    lt(geometryModelTable.lockedUntil, now),
  );
  const cleared = { runId: null, lockedUntil: null };
  const failed = await db
    .update(geometryModelTable)
    .set({
      ...cleared,
      status: "failed",
      reason: "interrupted",
      finishedAt: now,
    })
    .where(and(expired, gte(geometryModelTable.attempts, MAX_ATTEMPTS)))
    .returning({ id: geometryModelTable.id });
  for (const row of failed) {
    const source = await loadSource(row.id);
    if (source) await fallBack(source);
  }
  const requeued = await db
    .update(geometryModelTable)
    .set({ ...cleared, status: "queued", availableAt: now })
    .where(expired)
    .returning({ id: geometryModelTable.id });

  const removed = await db
    .delete(geometryModelTable)
    .where(
      inArray(
        geometryModelTable.id,
        db
          .select({ id: geometryModelTable.id })
          .from(geometryModelTable)
          .where(
            and(
              isNull(geometryModelTable.fileId),
              isNull(geometryModelTable.assetId),
            ),
          )
          .orderBy(asc(geometryModelTable.requestedAt))
          .limit(ORPHAN_BATCH),
      ),
    )
    .returning({ folderKey: geometryModelTable.folderKey });
  await removeGeometryFolders(removed.map((row) => row.folderKey));

  void kickGeometryRunner();
  return {
    degraded: false,
    requeued: requeued.length,
    failed: failed.length,
    removed: removed.length,
  };
}

registerGeometryRunner(() => void kickGeometryRunner());
