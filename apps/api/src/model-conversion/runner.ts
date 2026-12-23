import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { createId } from "@paralleldrive/cuid2";
import * as Sentry from "@sentry/node";
import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import db from "../database";
import {
  recordAttachmentTable,
  recordFileModelTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { stopGeometryRunner } from "../geometry/runner";
import { removeStoredObjects } from "../record-file/stored-objects";
import { getPrivateObject, putPrivateObjectFromFile } from "../storage/s3";
import { recordPendingUpload } from "../storage/upload-sweep";
import { type RunningConversion, startConversion } from "./process";
import { registerModelRunner } from "./queue";
import { modelConversionSettings, modelExtensionOf } from "./settings";
import {
  type ConvertAnswer,
  ModelConversionError,
  type ModelFailure,
} from "./types";

// Turns queued model files into web models, one at a time per instance.
// Claims use FOR UPDATE SKIP LOCKED under a lease a heartbeat extends, so
// any number of instances share the queue without Redis or a leader;
// maintainModels (every minute) requeues what a crash left behind.

const LEASE_MS = 5 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const MAX_ATTEMPTS = 3;

export const WEB_MODEL_TYPE = "model/gltf-binary";

type Claim = { fileId: string; runId: string };

let enabled = false;
let active: Promise<void> | null = null;
let rerun = false;
let running: { fileId: string; stop: () => void } | null = null;

/** Claims the oldest queued file, or null when there is none. */
export async function claimModel(
  now: Date = new Date(),
): Promise<Claim | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({
        fileId: recordFileModelTable.fileId,
        attempts: recordFileModelTable.attempts,
      })
      .from(recordFileModelTable)
      .where(eq(recordFileModelTable.status, "queued"))
      .orderBy(asc(recordFileModelTable.requestedAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!next) return null;
    const runId = createId();
    await tx
      .update(recordFileModelTable)
      .set({
        status: "running",
        runId,
        attempts: next.attempts + 1,
        lockedUntil: new Date(now.getTime() + LEASE_MS),
      })
      .where(eq(recordFileModelTable.fileId, next.fileId));
    return { fileId: next.fileId, runId };
  });
}

/** This run still owns the row: not deleted, requeued or claimed again. */
function ownedBy(claim: Claim) {
  return and(
    eq(recordFileModelTable.fileId, claim.fileId),
    eq(recordFileModelTable.status, "running"),
    eq(recordFileModelTable.runId, claim.runId),
  );
}

type SourceFile = {
  id: string;
  workspaceId: string;
  recordType: string;
  recordId: string;
  objectKey: string;
  fileName: string;
  size: number;
};

async function announce(file: SourceFile) {
  await publishEvent("record.file_model_changed", {
    workspaceId: file.workspaceId,
    recordType: file.recordType,
    recordId: file.recordId,
    fileId: file.id,
  });
}

/** Copies the stored file to disk, refusing more than `maxBytes`. */
async function download(key: string, path: string, maxBytes: number) {
  let size = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > maxBytes) done(new ModelConversionError("too_large"));
      else done(null, chunk);
    },
  });
  try {
    const { body } = await getPrivateObject(key);
    await pipeline(
      Readable.fromWeb(body as ReadableStream),
      cap,
      createWriteStream(path),
    );
  } catch (error) {
    if (error instanceof ModelConversionError) throw error;
    throw new ModelConversionError("storage");
  }
}

async function convert(
  claim: Claim,
  file: SourceFile,
  folder: string,
): Promise<{
  answer: ConvertAnswer & { ok: true };
  webKey: string | null;
  webSize: number | null;
  posterKey: string | null;
}> {
  const settings = modelConversionSettings();
  if (file.size > settings.maxBytes) {
    throw new ModelConversionError("too_large");
  }
  const job = {
    input: join(folder, "input"),
    extension: modelExtensionOf(file.fileName),
    webModel: join(folder, "model.glb"),
    poster: join(folder, "poster.png"),
  };
  let stopped = false;
  let child: RunningConversion | null = null;
  running = {
    fileId: file.id,
    stop: () => {
      stopped = true;
      child?.stop();
    },
  };
  await download(file.objectKey, job.input, settings.maxBytes);
  if (stopped) throw new ModelConversionError("interrupted");
  child = startConversion(job, settings);
  const answer = await child.answer;
  if (stopped) throw new ModelConversionError("interrupted");
  if (!answer.ok) throw new ModelConversionError(answer.reason);

  // Below the record's own folder, a level uploads can't name.
  const base = `${file.objectKey.slice(0, file.objectKey.lastIndexOf("/"))}/models/${file.id}-${claim.runId}`;
  const store = async (key: string, path: string, type: string) => {
    const { size } = await stat(path);
    // Noted first, so a crash here leaves nothing behind for good.
    await recordPendingUpload(key);
    try {
      await putPrivateObjectFromFile(key, path, size, type);
    } catch {
      throw new ModelConversionError("storage");
    }
    return size;
  };
  const webKey = answer.webModel ? `${base}.glb.gz` : null;
  const webSize = webKey
    ? await store(webKey, job.webModel, WEB_MODEL_TYPE)
    : null;
  const posterKey = answer.poster ? `${base}.png` : null;
  if (posterKey) await store(posterKey, job.poster, "image/png");
  return { answer, webKey, webSize, posterKey };
}

/** Converts a claimed file and stores the result, or says why it failed. */
export async function processModel(claim: Claim): Promise<void> {
  const [file] = await db
    .select({
      id: recordAttachmentTable.id,
      workspaceId: recordAttachmentTable.workspaceId,
      recordType: recordAttachmentTable.recordType,
      recordId: recordAttachmentTable.recordId,
      objectKey: recordAttachmentTable.objectKey,
      fileName: recordAttachmentTable.fileName,
      size: recordAttachmentTable.size,
      oldWebKey: recordFileModelTable.webKey,
      oldPosterKey: recordFileModelTable.posterKey,
    })
    .from(recordAttachmentTable)
    .innerJoin(
      recordFileModelTable,
      eq(recordFileModelTable.fileId, recordAttachmentTable.id),
    )
    .where(eq(recordAttachmentTable.id, claim.fileId))
    .limit(1);
  if (!file) return;
  await announce(file);

  const heartbeat = setInterval(() => {
    db.update(recordFileModelTable)
      .set({ lockedUntil: new Date(Date.now() + LEASE_MS) })
      .where(ownedBy(claim))
      .returning({ fileId: recordFileModelTable.fileId })
      .then(
        (rows) => {
          // Deleted through another instance: nobody waits for this.
          if (rows.length === 0 && running?.fileId === claim.fileId) {
            running.stop();
          }
        },
        (error) => {
          console.error("models: lease renewal failed", error);
        },
      );
  }, HEARTBEAT_MS);
  heartbeat.unref();

  let folder: string | null = null;
  try {
    folder = await mkdtemp(join(tmpdir(), "margaya-model-"));
    const made = await convert(claim, file, folder);
    const [done] = await db
      .update(recordFileModelTable)
      .set({
        status: "ready",
        reason: null,
        runId: null,
        lockedUntil: null,
        finishedAt: new Date(),
        webKey: made.webKey,
        webSize: made.webSize,
        posterKey: made.posterKey,
        facts: made.answer.facts,
      })
      .where(ownedBy(claim))
      .returning({ fileId: recordFileModelTable.fileId });
    // Replaced by this one (another revision may still show the old one),
    // or made for a file that is gone.
    const unused = done
      ? [file.oldWebKey, file.oldPosterKey]
      : [made.webKey, made.posterKey];
    await removeStoredObjects(unused);
    if (done) await announce(file);
  } catch (error) {
    let reason: ModelFailure = "interrupted";
    if (error instanceof ModelConversionError) reason = error.reason;
    else {
      // The id only: names and other workspace data never reach the logs.
      console.error(`models: converting ${file.id} failed`, error);
      Sentry.captureException(error, { tags: { area: "model-conversion" } });
    }
    const [failed] = await db
      .update(recordFileModelTable)
      .set({
        // Stopped with the server: the next start takes it up again.
        ...(enabled
          ? { status: "failed" as const, reason, finishedAt: new Date() }
          : {
              status: "queued" as const,
              attempts: sql`${recordFileModelTable.attempts} - 1`,
            }),
        runId: null,
        lockedUntil: null,
      })
      .where(ownedBy(claim))
      .returning({ fileId: recordFileModelTable.fileId });
    if (failed) await announce(file);
  } finally {
    clearInterval(heartbeat);
    running = null;
    if (folder) {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(
        () => undefined,
      );
    }
  }
}

/** Claims and converts one file; false when nothing was queued. */
export async function runNextModel(): Promise<boolean> {
  const claim = await claimModel();
  if (!claim) return false;
  await processModel(claim);
  return true;
}

/** Starts this instance's runner unless it is already running. */
export function kickModelRunner(): Promise<void> {
  if (!enabled || !modelConversionSettings().enabled) return Promise.resolve();
  if (active) {
    rerun = true;
    return active;
  }
  const run = (async () => {
    try {
      do {
        rerun = false;
        while (enabled && (await runNextModel())) {
          // Until the queue is empty.
        }
      } while (rerun && enabled);
    } catch (error) {
      console.error("models: the runner stopped", error);
      Sentry.captureException(error, { tags: { area: "model-conversion" } });
    } finally {
      active = null;
    }
  })();
  active = run;
  return run;
}

/** Files are converted from now on (the scheduler starts it). */
export function enableModelRunner(): void {
  enabled = true;
}

/**
 * Shutdown: ends the running conversion, here or at the geometry service,
 * and queues its file again.
 */
export async function stopModelRunner(): Promise<void> {
  enabled = false;
  running?.stop();
  await Promise.all([active, stopGeometryRunner()]);
}

/**
 * Requeues files whose lease ran out (a crashed instance), gives up after
 * three runs, then nudges the runner.
 */
export async function maintainModels(now: Date = new Date()) {
  const expired = and(
    eq(recordFileModelTable.status, "running"),
    lt(recordFileModelTable.lockedUntil, now),
  );
  const failed = await db
    .update(recordFileModelTable)
    .set({
      status: "failed",
      reason: "interrupted",
      runId: null,
      lockedUntil: null,
      finishedAt: now,
    })
    .where(and(expired, gte(recordFileModelTable.attempts, MAX_ATTEMPTS)))
    .returning({ fileId: recordFileModelTable.fileId });
  const requeued = await db
    .update(recordFileModelTable)
    .set({ status: "queued", runId: null, lockedUntil: null })
    .where(expired)
    .returning({ fileId: recordFileModelTable.fileId });
  void kickModelRunner();
  return {
    degraded: false,
    requeued: requeued.length,
    failed: failed.length,
  };
}

registerModelRunner({
  wake: () => void kickModelRunner(),
  stop: (fileId) => {
    if (running?.fileId === fileId) running.stop();
  },
});
