import { AsyncResource } from "node:async_hooks";
import * as Sentry from "@sentry/node";
import { and, desc, eq, lt } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { workspaceRestoreTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { ImportFailure } from "../../import-run/failure";
import type { ReceivedUpload } from "../../import-run/upload";
import { broadcastToWorkspace } from "../../ws/workspace-hints";
import { backupShapes } from "../structure";
import { openBackup } from "./archive";
import { type RestoreReport, runRestore } from "./restore";

// A restore runs in the process that received the upload, after the request
// has answered, like the imports (import-run/runs.ts): the archive never
// leaves that process and is removed when the run ends. The row carries the
// progress and the report, so any instance can answer for it; a run whose
// process died is failed by sweepWorkspaceRestores once its heartbeat is
// stale. Its transaction died with it, so nothing half-made stays behind.

export type WorkspaceRestoreRow = typeof workspaceRestoreTable.$inferSelect;

export const RESTORE_FAILED =
  "Something went wrong while restoring. Nothing was changed. Try again.";
export const RESTORE_INTERRUPTED =
  "The restore stopped before it finished. Nothing was changed. Try again.";
export const RESTORES_BUSY =
  "A restore is already running on this server. Try again in a few minutes.";
export const RESTORE_ALREADY_RUNNING =
  "You already have a restore running. Wait for it to finish.";

/** Restores in flight per API instance: each reads a whole archive. */
export const MAX_ACTIVE_RESTORES = 1;
const PROGRESS_INTERVAL_MS = 1500;
const HEARTBEAT_MS = 30_000;
const STALE_MS = 5 * 60 * 1000;
const HISTORY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const active = new Set<Promise<void>>();
const activeUsers = new Set<string>();
const background = new AsyncResource("workspace-restore");

function busy(message: string) {
  return new HTTPException(429, {
    res: new Response(message, {
      status: 429,
      headers: { "Retry-After": "30" },
    }),
  });
}

function safeMessage(error: unknown): string {
  if (error instanceof ImportFailure) return error.message;
  return RESTORE_FAILED;
}

export type RestoreRunInput = {
  userId: string;
  dryRun: boolean;
  source: string;
  workspaceName: string | null;
  instanceAdmin: boolean;
  upload: ReceivedUpload;
};

async function execute(row: WorkspaceRestoreRow, input: RestoreRunInput) {
  let latest = { done: 0, total: null as number | null, phase: "reading" };
  let writtenAt = 0;
  let writing = false;
  const write = () => {
    if (writing) return;
    writing = true;
    writtenAt = Date.now();
    db.update(workspaceRestoreTable)
      .set({ ...latest, heartbeatAt: new Date() })
      .where(
        and(
          eq(workspaceRestoreTable.id, row.id),
          eq(workspaceRestoreTable.status, "running"),
        ),
      )
      .catch((error) => {
        console.error(`restores: progress of ${row.id} was not saved`, error);
      })
      .finally(() => {
        writing = false;
      });
  };
  const heartbeat = setInterval(write, HEARTBEAT_MS);
  heartbeat.unref();
  let archive: Awaited<ReturnType<typeof openBackup>> | null = null;
  try {
    archive = await openBackup(
      input.upload.path,
      input.upload.size,
      new Set(backupShapes().map((shape) => shape.name)),
    );
    latest = {
      ...latest,
      phase: input.dryRun ? "checking" : "restoring",
    };
    write();
    const workspaceName =
      input.workspaceName ?? `${archive.manifest.workspace.name}`;
    const report: RestoreReport = await runRestore(archive, {
      restorerId: input.userId,
      instanceAdmin: input.instanceAdmin,
      dryRun: input.dryRun,
      workspaceName,
      progress(done, total) {
        latest = { ...latest, done, total };
        if (Date.now() - writtenAt >= PROGRESS_INTERVAL_MS) write();
      },
    });
    clearInterval(heartbeat);
    await db
      .update(workspaceRestoreTable)
      .set({
        status: "completed",
        phase: "finished",
        report: report as unknown as Record<string, unknown>,
        error: null,
        done: report.rows.total,
        total: report.rows.total,
        workspaceId: report.workspaceId,
        completedAt: new Date(),
        heartbeatAt: new Date(),
      })
      .where(eq(workspaceRestoreTable.id, row.id));
    if (report.workspaceId) {
      // The usual welcome notification and audit entry of a new workspace.
      await publishEvent("workspace.created", {
        workspaceId: report.workspaceId,
        workspaceName,
        ownerId: input.userId,
        restored: true,
      });
      // It appears in the workspace list of everyone who joined it.
      await broadcastToWorkspace(report.workspaceId, {
        type: "WORKSPACE_UPDATED",
        workspaceId: report.workspaceId,
      });
    }
  } catch (error) {
    clearInterval(heartbeat);
    if (!(error instanceof ImportFailure)) {
      // The id only: archive content never reaches the logs.
      console.error(`restores: run ${row.id} failed`, error);
      Sentry.captureException(error, {
        tags: { area: "workspace-restore", restoreId: row.id },
      });
    }
    await db
      .update(workspaceRestoreTable)
      .set({
        status: "failed",
        error: safeMessage(error),
        completedAt: new Date(),
        heartbeatAt: new Date(),
      })
      .where(eq(workspaceRestoreTable.id, row.id))
      .catch((saveError) => {
        console.error(`restores: failure of ${row.id} not saved`, saveError);
      });
  } finally {
    await archive?.close().catch(() => undefined);
    await input.upload.dispose().catch(() => undefined);
  }
}

/**
 * Records a run and starts it in this process without waiting for it. The
 * upload is disposed exactly once, also when the run can't start (429).
 */
export async function startRestoreRun(
  input: RestoreRunInput,
): Promise<WorkspaceRestoreRow> {
  let row: WorkspaceRestoreRow | undefined;
  let reserved = false;
  try {
    if (activeUsers.has(input.userId)) throw busy(RESTORE_ALREADY_RUNNING);
    if (active.size >= MAX_ACTIVE_RESTORES) throw busy(RESTORES_BUSY);
    activeUsers.add(input.userId);
    reserved = true;
    [row] = await db
      .insert(workspaceRestoreTable)
      .values({
        requestedBy: input.userId,
        dryRun: input.dryRun,
        source: input.source.slice(0, 255),
        workspaceName: input.workspaceName,
      })
      .returning();
    if (!row) throw new Error("Failed to record the restore");
  } catch (error) {
    if (reserved) activeUsers.delete(input.userId);
    await input.upload.dispose().catch(() => undefined);
    throw error;
  }
  const started = row;
  const task = background.runInAsyncScope(() => execute(started, input));
  active.add(task);
  void task.finally(() => {
    active.delete(task);
    activeUsers.delete(input.userId);
  });
  return row;
}

/** Waits for runs in flight (tests and shutdown). */
export async function settleWorkspaceRestores() {
  while (active.size > 0) await Promise.allSettled([...active]);
}

/** The requester's recent runs, newest first. */
export function listWorkspaceRestores(userId: string) {
  return db
    .select()
    .from(workspaceRestoreTable)
    .where(eq(workspaceRestoreTable.requestedBy, userId))
    .orderBy(desc(workspaceRestoreTable.createdAt))
    .limit(20);
}

/** The requester's run, or null for anyone else's. */
export async function getWorkspaceRestore(
  userId: string,
  id: string,
): Promise<WorkspaceRestoreRow | null> {
  const [row] = await db
    .select()
    .from(workspaceRestoreTable)
    .where(eq(workspaceRestoreTable.id, id))
    .limit(1);
  return row && row.requestedBy === userId ? row : null;
}

/** Removes a finished run from the history; the workspace it made stays. */
export async function deleteWorkspaceRestore(row: WorkspaceRestoreRow) {
  if (row.status === "running") {
    throw new HTTPException(409, {
      message: "The restore is still running",
    });
  }
  await db
    .delete(workspaceRestoreTable)
    .where(eq(workspaceRestoreTable.id, row.id));
}

/** Fails runs whose process stopped, and forgets old ones. */
export async function sweepWorkspaceRestores(now = new Date()) {
  const failed = await db
    .update(workspaceRestoreTable)
    .set({
      status: "failed",
      error: RESTORE_INTERRUPTED,
      completedAt: now,
    })
    .where(
      and(
        eq(workspaceRestoreTable.status, "running"),
        lt(
          workspaceRestoreTable.heartbeatAt,
          new Date(now.getTime() - STALE_MS),
        ),
      ),
    )
    .returning({ id: workspaceRestoreTable.id });
  await db
    .delete(workspaceRestoreTable)
    .where(
      lt(
        workspaceRestoreTable.createdAt,
        new Date(now.getTime() - HISTORY_DAYS * DAY_MS),
      ),
    );
  return { failed: failed.length };
}
