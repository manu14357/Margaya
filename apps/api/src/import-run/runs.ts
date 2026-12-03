import { AsyncResource } from "node:async_hooks";
import * as Sentry from "@sentry/node";
import { and, eq, lt } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { importRunTable } from "../database/schema";
import { publishImportStatus } from "./events";
import { ImportFailure } from "./failure";
import {
  IMPORT_RUN_HISTORY_DAYS,
  IMPORT_RUN_STALE_MS,
  type ImportReport,
  type ImportRunKind,
} from "./types";

// An import runs in the process that received it, after the request has
// answered: the uploaded file and any access token never leave that process
// and are never stored. The row carries progress and the final report, so
// any instance can answer for it; a run whose process died is failed by
// `sweepImportRuns` once its heartbeat is stale.

export type ImportRunRow = typeof importRunTable.$inferSelect;

export { ImportFailure };

export const IMPORT_FAILED = "Something went wrong while importing. Try again.";
export const IMPORT_INTERRUPTED =
  "The import stopped before it finished. Check what was imported, then run it again.";
export const IMPORTS_BUSY =
  "Too many imports are running. Try again in a moment.";
export const IMPORT_ALREADY_RUNNING =
  "You already have an import running. Start the next one when it is finished.";
export const IMPORT_ACCESS_LOST =
  "You can no longer import into this project, so the import stopped.";

/** Runs in flight per API instance; each holds one parsed file at most. */
export const MAX_ACTIVE_IMPORT_RUNS = 2;
const PROGRESS_INTERVAL_MS = 1500;
const HEARTBEAT_MS = 30_000;
const ACCESS_CHECK_INTERVAL_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const active = new Set<Promise<void>>();
/** One run per person at a time: nobody holds every slot of an instance. */
const activeUsers = new Set<string>();
// Created outside any request: a run goes on in this context, not in the
// one of the request that started it, so nothing of that request (its
// body, its headers) is attached to what the run reports or logs.
const background = new AsyncResource("import-run");

export type ImportRunHandle = {
  id: string;
  dryRun: boolean;
  /** Reports progress; stored and broadcast at most every 1.5 seconds. */
  progress(done: number, total?: number | null): void;
  /**
   * Names how to read the report so far: a run that stops half way still
   * says what it did up to then.
   */
  keepReport(build: () => ImportReport): void;
  /**
   * Stops the run (with a failure the requester can read) once they may no
   * longer import into the project. Asks at most every 15 seconds; call it
   * between items.
   */
  checkAccess(): Promise<void>;
};

/** Throws when the requester may no longer do what the run does. */
export type ImportAccessGuard = () => Promise<void>;

export type ImportRunInput = {
  workspaceId: string;
  projectId: string;
  userId: string;
  kind: ImportRunKind;
  dryRun: boolean;
  /** The file name or repository, shown in the import history. */
  source: string;
};

function busy(message = IMPORTS_BUSY) {
  return new HTTPException(429, {
    res: new Response(message, {
      status: 429,
      headers: { "Retry-After": "5" },
    }),
  });
}

/** A failure message the requester may read, whatever was thrown. */
function safeMessage(error: unknown): string {
  if (error instanceof ImportFailure) return error.message;
  if (error instanceof HTTPException && error.status < 500) {
    return error.message || IMPORT_FAILED;
  }
  return IMPORT_FAILED;
}

async function execute(
  row: ImportRunRow,
  work: (run: ImportRunHandle) => Promise<ImportReport>,
  dispose: () => Promise<void>,
  guard: ImportAccessGuard | undefined,
) {
  let accessCheckedAt = Date.now();
  let latest = { done: 0, total: null as number | null };
  let writtenAt = 0;
  let writing = false;
  let reportSoFar: (() => ImportReport) | null = null;
  const write = () => {
    if (writing) return;
    writing = true;
    writtenAt = Date.now();
    db.update(importRunTable)
      .set({ ...latest, heartbeatAt: new Date() })
      .where(
        and(
          eq(importRunTable.id, row.id),
          eq(importRunTable.status, "running"),
        ),
      )
      .then(() => publishImportStatus(row, "running"))
      .catch((error) => {
        console.error(`imports: progress of ${row.id} was not saved`, error);
      })
      .finally(() => {
        writing = false;
      });
  };
  const heartbeat = setInterval(write, HEARTBEAT_MS);
  heartbeat.unref();

  try {
    const report = await work({
      id: row.id,
      dryRun: row.dryRun,
      progress(done, total) {
        latest = { done, total: total === undefined ? latest.total : total };
        if (Date.now() - writtenAt >= PROGRESS_INTERVAL_MS) write();
      },
      keepReport(build) {
        reportSoFar = build;
      },
      async checkAccess() {
        if (!guard) return;
        if (Date.now() - accessCheckedAt < ACCESS_CHECK_INTERVAL_MS) return;
        accessCheckedAt = Date.now();
        try {
          await guard();
        } catch (error) {
          if (error instanceof HTTPException && error.status < 500) {
            throw new ImportFailure(IMPORT_ACCESS_LOST);
          }
          throw error;
        }
      },
    });
    clearInterval(heartbeat);
    await db
      .update(importRunTable)
      .set({
        status: "completed",
        report,
        error: null,
        done: report.total,
        total: report.total,
        completedAt: new Date(),
        heartbeatAt: new Date(),
      })
      .where(eq(importRunTable.id, row.id));
    await publishImportStatus(row, "completed");
  } catch (error) {
    clearInterval(heartbeat);
    if (
      !(error instanceof ImportFailure) &&
      !(error instanceof HTTPException && error.status < 500)
    ) {
      // The id only: titles and file contents never reach the logs.
      console.error(`imports: run ${row.id} failed`, error);
      Sentry.captureException(error, {
        tags: { area: "import-run", importRunId: row.id },
      });
    }
    let partial: ImportReport | null = null;
    try {
      partial = (reportSoFar as (() => ImportReport) | null)?.() ?? null;
    } catch {
      // The failure itself is what matters.
    }
    try {
      await db
        .update(importRunTable)
        .set({
          status: "failed",
          error: safeMessage(error),
          report: partial,
          completedAt: new Date(),
          heartbeatAt: new Date(),
        })
        .where(eq(importRunTable.id, row.id));
      await publishImportStatus(row, "failed");
    } catch (saveError) {
      console.error(`imports: failure of ${row.id} was not saved`, saveError);
    }
  } finally {
    await dispose().catch(() => undefined);
  }
}

/**
 * Records a run and starts it in this process without waiting for it.
 * `dispose` (temp files) runs exactly once: after the work ends, or at once
 * when the run can't start. 429 while this instance is at its limit, or
 * while the person has another run going. `guard` is asked again while the
 * run goes on: rights taken away mid-run stop it.
 */
export async function startImportRun(
  input: ImportRunInput,
  work: (run: ImportRunHandle) => Promise<ImportReport>,
  dispose: () => Promise<void> = async () => {},
  guard?: ImportAccessGuard,
): Promise<ImportRunRow> {
  let row: ImportRunRow | undefined;
  let reserved = false;
  try {
    if (activeUsers.has(input.userId)) throw busy(IMPORT_ALREADY_RUNNING);
    if (active.size >= MAX_ACTIVE_IMPORT_RUNS) throw busy();
    // Taken before the first await: two requests at once can't both pass.
    activeUsers.add(input.userId);
    reserved = true;
    [row] = await db
      .insert(importRunTable)
      .values({
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        requestedBy: input.userId,
        kind: input.kind,
        dryRun: input.dryRun,
        source: input.source.slice(0, 255),
      })
      .returning();
    if (!row) throw new Error("Failed to record the import");
  } catch (error) {
    if (reserved) activeUsers.delete(input.userId);
    await dispose().catch(() => undefined);
    throw error;
  }
  const started = row;
  const task = background.runInAsyncScope(() =>
    execute(started, work, dispose, guard),
  );
  active.add(task);
  void task.finally(() => {
    active.delete(task);
    activeUsers.delete(input.userId);
  });
  return row;
}

/** Resolves once no run is in flight in this process (tests, shutdown). */
export async function importRunsIdle(): Promise<void> {
  while (active.size > 0) await Promise.allSettled([...active]);
}

/**
 * Fails runs whose process stopped reporting, and deletes history older than
 * 90 days. Safe on every instance: both statements only match finished work.
 */
export async function sweepImportRuns(now: Date = new Date()) {
  const stale = await db
    .update(importRunTable)
    .set({ status: "failed", error: IMPORT_INTERRUPTED, completedAt: now })
    .where(
      and(
        eq(importRunTable.status, "running"),
        lt(
          importRunTable.heartbeatAt,
          new Date(now.getTime() - IMPORT_RUN_STALE_MS),
        ),
      ),
    )
    .returning();
  for (const row of stale) await publishImportStatus(row, "failed");
  const removed = await db
    .delete(importRunTable)
    .where(
      lt(
        importRunTable.createdAt,
        new Date(now.getTime() - IMPORT_RUN_HISTORY_DAYS * DAY_MS),
      ),
    )
    .returning({ id: importRunTable.id });
  return { degraded: false, failed: stale.length, deleted: removed.length };
}
