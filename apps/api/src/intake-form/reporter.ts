import {
  type IntakeReporterState,
  intakeReporterSubject,
  isSmtpConfigured,
  sendIntakeReporterEmail,
} from "@margaya/email";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { columnTable, intakeItemTable, taskTable } from "../database/schema";
import { effectiveStatusSql } from "../intake/queries";
import { generateLinkToken, isLinkTokenFormat } from "../publication/token";
import { taskColumnJoin, taskGroupSql } from "../task/scope";

// "Your report is done": a request-form reporter gets a private status link
// and, when they asked for it, an email when their report is accepted,
// declined, a duplicate, done or closed. The link shows the status and the
// team's public note only: no title, task, project, people or workspace.
// Nobody confirms the email address, so the emails carry the status and the
// link but never the note: whoever holds the link reads it there.

export const STATUS_NOT_FOUND = "This status link doesn't work anymore";
export const MAX_REPORTER_NOTE = 1_000;

export type ReporterState = "received" | IntakeReporterState;

export function newStatusToken() {
  return generateLinkToken();
}

export function reporterStatusPath(token: string) {
  return `/request-status/${token}`;
}

function clientUrl() {
  return (process.env.MARGAYA_CLIENT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
}

/** What the reporter sees for an intake status and its task's group. */
export function reporterState({
  status,
  group,
  taskDeleted,
}: {
  status: string;
  group: string | null;
  taskDeleted: boolean;
}): ReporterState {
  if (status === "declined") return "declined";
  if (status === "duplicate") return "duplicate";
  if (status !== "accepted") return "received";
  if (taskDeleted || group === "cancelled") return "closed";
  if (group === "completed") return "done";
  return "accepted";
}

/** The note the reporter sees: the team's note, else a decline reason. */
export function reporterNoteOf(row: {
  reporterNote: string | null;
  resolutionNote: string | null;
  state: ReporterState;
}): string | null {
  if (row.reporterNote) return row.reporterNote;
  if (row.state === "declined" || row.state === "duplicate") {
    return row.resolutionNote || null;
  }
  return null;
}

const FINAL_STATES: ReadonlySet<string> = new Set([
  "done",
  "closed",
  "declined",
  "duplicate",
]);

/**
 * Whether a change to `state` deserves an email after `lastNotified`: never
 * for "received", never twice for one state, and no "accepted" after a
 * final state (a task reopened and closed again sends nothing new).
 */
export function shouldEmailReporter(
  state: ReporterState,
  lastNotified: string | null,
): boolean {
  if (state === "received" || state === lastNotified) return false;
  if (state === "accepted" && lastNotified && FINAL_STATES.has(lastNotified)) {
    return false;
  }
  return true;
}

async function loadReporterRow(where: ReturnType<typeof eq>) {
  const [row] = await db
    .select({
      id: intakeItemTable.id,
      status: effectiveStatusSql,
      statusToken: intakeItemTable.statusToken,
      reporterEmail: intakeItemTable.reporterEmail,
      reporterLocale: intakeItemTable.reporterLocale,
      reporterNote: intakeItemTable.reporterNote,
      reporterNotified: intakeItemTable.reporterNotified,
      resolutionNote: intakeItemTable.resolutionNote,
      createdAt: intakeItemTable.createdAt,
      updatedAt: intakeItemTable.updatedAt,
      taskUpdatedAt: taskTable.updatedAt,
      taskDeletedAt: taskTable.deletedAt,
      group: taskGroupSql,
    })
    .from(intakeItemTable)
    .innerJoin(taskTable, eq(taskTable.id, intakeItemTable.taskId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(where)
    .limit(1);
  return row ?? null;
}

/** The public status behind a status link; 404 for anything unknown. */
export async function readReporterStatus(token: string) {
  if (!isLinkTokenFormat(token)) {
    throw new HTTPException(404, { message: STATUS_NOT_FOUND });
  }
  const row = await loadReporterRow(eq(intakeItemTable.statusToken, token));
  if (!row) throw new HTTPException(404, { message: STATUS_NOT_FOUND });
  const state = reporterState({
    status: row.status,
    group: row.group,
    taskDeleted: row.taskDeletedAt !== null,
  });
  const updatedAt =
    row.taskUpdatedAt > row.updatedAt ? row.taskUpdatedAt : row.updatedAt;
  return {
    state,
    note: reporterNoteOf({ ...row, state }),
    submittedAt: row.createdAt,
    updatedAt: state === "received" ? row.createdAt : updatedAt,
  };
}

/** Sends the reporter an email when their report reached a new state. */
export async function notifyReporter(intakeItemId: string): Promise<boolean> {
  if (!isSmtpConfigured()) return false;
  const row = await loadReporterRow(eq(intakeItemTable.id, intakeItemId));
  if (!row?.reporterEmail || !row.statusToken) return false;
  const state = reporterState({
    status: row.status,
    group: row.group,
    taskDeleted: row.taskDeletedAt !== null,
  });
  if (state === "received") return false;
  if (!shouldEmailReporter(state, row.reporterNotified)) return false;

  // Claim the state first, so two events for one change send one email.
  const previous = row.reporterNotified;
  const [claimed] = await db
    .update(intakeItemTable)
    .set({ reporterNotified: state })
    .where(
      and(
        eq(intakeItemTable.id, row.id),
        previous === null
          ? sql`${intakeItemTable.reporterNotified} is null`
          : eq(intakeItemTable.reporterNotified, previous),
      ),
    )
    .returning({ id: intakeItemTable.id });
  if (!claimed) return false;

  try {
    const result = await sendIntakeReporterEmail(
      row.reporterEmail,
      intakeReporterSubject(row.reporterLocale, state),
      {
        state,
        submittedAt: row.createdAt,
        note: null,
        statusUrl: `${clientUrl()}${reporterStatusPath(row.statusToken)}`,
        locale: row.reporterLocale,
      },
    );
    if (result.success) return true;
  } catch (error) {
    // Never the address in logs.
    console.error("Couldn't send a reporter status email", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
  // Not sent: give the state back so a later change can try again.
  await db
    .update(intakeItemTable)
    .set({ reporterNotified: previous })
    .where(
      and(
        eq(intakeItemTable.id, row.id),
        eq(intakeItemTable.reporterNotified, state),
      ),
    );
  return false;
}

/** Reporter emails for requests whose tasks changed status. */
export async function notifyReportersOfTasks(taskIds: string[]) {
  if (taskIds.length === 0 || !isSmtpConfigured()) return;
  const items = await db
    .select({ id: intakeItemTable.id })
    .from(intakeItemTable)
    .where(
      and(
        inArray(intakeItemTable.taskId, taskIds.slice(0, 500)),
        isNotNull(intakeItemTable.reporterEmail),
      ),
    );
  for (const item of items) {
    await notifyReporter(item.id);
  }
}

/** A triager's public note for the reporter; blank clears it. */
export async function setReporterNote(intakeItemId: string, note: string) {
  const cleaned = note.trim().slice(0, MAX_REPORTER_NOTE);
  await db
    .update(intakeItemTable)
    .set({ reporterNote: cleaned === "" ? null : cleaned })
    .where(eq(intakeItemTable.id, intakeItemId));
}
