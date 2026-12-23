import { and, desc, eq, lt, or, type SQL, sql } from "drizzle-orm";
import db from "../database";
import { recordEventTable, userTable } from "../database/schema";

// Record history: one append-only table for every app record. Apps call
// recordEvent() inside the transaction of the write it describes, so the
// history never claims a change that rolled back. Task activity stays
// task-only; this table never joins the task or board path.
//
// - Writes that touch only "updated at/by" are skipped.
// - `changes` saves display values (names, numbers), not only ids, so a
//   later rename does not rewrite history.
// - Never pass cost amounts, secrets or fields the record's read permission
//   does not cover: anyone who can read the record reads its history.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Writer = Pick<Transaction, "insert">;

export type FieldChange = { from: unknown; to: unknown };
export type RecordEventChanges = Record<string, unknown>;

/** Bookkeeping fields that never make a history entry on their own. */
export const SKIPPED_FIELDS: ReadonlySet<string> = new Set([
  "updatedAt",
  "updatedBy",
  "updated_at",
  "updated_by",
]);

/** Most entries a history page returns. */
export const MAX_HISTORY_PAGE = 100;

export type RecordEventInput = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** What happened: created, updated, status_changed, task_linked, ... */
  action: string;
  actorId: string | null;
  changes?: RecordEventChanges | null;
};

function comparable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object") return JSON.stringify(value);
  return value ?? null;
}

function jsonSafe(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value === undefined ? null : value;
}

/**
 * The fields of `after` whose value differs from `before`, as
 * { field: { from, to } }. Only `fields` are compared when given; bookkeeping
 * fields are always skipped.
 */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields?: readonly string[],
): Record<string, FieldChange> {
  const keys = fields ?? [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ];
  const changes: Record<string, FieldChange> = {};
  for (const key of keys) {
    if (SKIPPED_FIELDS.has(key)) continue;
    if (comparable(before[key]) === comparable(after[key])) continue;
    changes[key] = { from: jsonSafe(before[key]), to: jsonSafe(after[key]) };
  }
  return changes;
}

/** `changes` without bookkeeping fields. */
export function meaningfulChanges(
  changes: RecordEventChanges | null = {},
): RecordEventChanges {
  return Object.fromEntries(
    Object.entries(changes ?? {}).filter(([key]) => !SKIPPED_FIELDS.has(key)),
  );
}

/**
 * Appends one history entry, inside the caller's transaction. An "updated"
 * entry with no meaningful change is skipped. Returns whether it was written.
 */
export async function recordEvent(
  tx: Writer,
  input: RecordEventInput,
): Promise<boolean> {
  const changes = meaningfulChanges(input.changes);
  if (input.action === "updated" && Object.keys(changes).length === 0) {
    return false;
  }
  await tx.insert(recordEventTable).values({
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    recordId: input.recordId,
    action: input.action,
    actorId: input.actorId,
    changes,
    createdAt: insertedAt(),
  });
  return true;
}

/**
 * The column default is now(), the transaction's start, so every entry one
 * transaction writes would share a time, and the random ids would order them
 * by chance. The wall clock at the insert keeps them in the order they
 * happened; history reads by created_at, then id.
 */
const insertedAt = () => sql`clock_timestamp()`;

const EVENTS_PER_INSERT = 1_000;

/** recordEvent for many records at once, in the caller's transaction. */
export async function recordEvents(
  tx: Writer,
  inputs: readonly RecordEventInput[],
): Promise<void> {
  for (let start = 0; start < inputs.length; start += EVENTS_PER_INSERT) {
    await tx.insert(recordEventTable).values(
      inputs.slice(start, start + EVENTS_PER_INSERT).map((input) => ({
        workspaceId: input.workspaceId,
        recordType: input.recordType,
        recordId: input.recordId,
        action: input.action,
        actorId: input.actorId,
        changes: meaningfulChanges(input.changes),
        createdAt: insertedAt(),
      })),
    );
  }
}

export type HistoryCursor = { createdAt: Date; id: string };

export function encodeHistoryCursor(cursor: HistoryCursor): string {
  return Buffer.from(
    JSON.stringify([cursor.createdAt.toISOString(), cursor.id]),
  ).toString("base64url");
}

export function decodeHistoryCursor(value: string): HistoryCursor | null {
  try {
    const [createdAt, id] = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as [string, string];
    const date = new Date(createdAt);
    if (typeof id !== "string" || Number.isNaN(date.getTime())) return null;
    return { createdAt: date, id };
  } catch {
    return null;
  }
}

/** A record's history, newest first, a page at a time. */
export async function listRecordHistory(input: {
  workspaceId: string;
  recordType: string;
  recordId: string;
  limit: number;
  cursor?: HistoryCursor | null;
}) {
  const limit = Math.min(Math.max(input.limit, 1), MAX_HISTORY_PAGE);
  const after: SQL | undefined = input.cursor
    ? or(
        lt(recordEventTable.createdAt, input.cursor.createdAt),
        and(
          eq(recordEventTable.createdAt, input.cursor.createdAt),
          lt(recordEventTable.id, input.cursor.id),
        ),
      )
    : undefined;
  const rows = await db
    .select({
      id: recordEventTable.id,
      action: recordEventTable.action,
      changes: recordEventTable.changes,
      createdAt: recordEventTable.createdAt,
      actorId: recordEventTable.actorId,
      actorName: userTable.name,
      actorImage: userTable.image,
    })
    .from(recordEventTable)
    .leftJoin(userTable, eq(userTable.id, recordEventTable.actorId))
    .where(
      and(
        eq(recordEventTable.workspaceId, input.workspaceId),
        eq(recordEventTable.recordType, input.recordType),
        eq(recordEventTable.recordId, input.recordId),
        after,
      ),
    )
    .orderBy(desc(recordEventTable.createdAt), desc(recordEventTable.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    events: page.map((row) => ({
      id: row.id,
      action: row.action,
      changes: row.changes,
      createdAt: row.createdAt,
      actor: row.actorId
        ? {
            id: row.actorId,
            name: row.actorName ?? null,
            image: row.actorImage ?? null,
          }
        : null,
    })),
    nextCursor:
      rows.length > limit && last
        ? encodeHistoryCursor({ createdAt: last.createdAt, id: last.id })
        : null,
  };
}
