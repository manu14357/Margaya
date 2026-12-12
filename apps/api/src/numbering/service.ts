import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { isTypeInApps } from "../app-record/registry";
import db from "../database";
import { numberSequenceTable, workspaceTable } from "../database/schema";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import {
  type SequenceDefinition,
  sequenceDefinition,
  sequenceDefinitions,
} from "./definitions";
import {
  counterOfNumber,
  type FormatContext,
  formatSequenceNumber,
  MAX_PADDING,
  MIN_PADDING,
  type SequenceFormat,
  templateProblem,
} from "./format";

// The numbering service. Rules (G-161 to G-164, made stricter):
// - A number is taken inside the caller's transaction with one atomic
//   UPDATE ... RETURNING, which holds the row lock until commit, so two
//   callers never get the same number and a rolled-back insert rolls its
//   number back too.
// - Numbers are never given back and never reused: `next` only moves up.
//   Gaps are allowed (a deleted record leaves one); gapless is not promised.
// - No reset by period. Date tokens change the text, the counter climbs.
// - A number longer than the padding is kept whole, never cut.
// - Forms show a preview and take the number on save; there is no
//   "reserve" or "roll back" route.

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<Transaction, "select">;

export type SequenceRow = typeof numberSequenceTable.$inferSelect;

function definitionOrThrow(sequenceKey: string): SequenceDefinition {
  const definition = sequenceDefinition(sequenceKey);
  if (!definition) throw new Error(`Unknown number sequence: ${sequenceKey}`);
  return definition;
}

async function workspaceTimeZone(
  reader: Reader,
  workspaceId: string,
): Promise<string> {
  const [row] = await reader
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  return row?.timezone ?? "UTC";
}

/** Inserts the sequence with its declared defaults unless it exists. */
async function ensureSequenceRow(
  tx: Transaction,
  workspaceId: string,
  definition: SequenceDefinition,
) {
  await tx
    .insert(numberSequenceTable)
    .values({
      workspaceId,
      key: definition.key,
      prefix: definition.prefix,
      suffix: definition.suffix,
      padding: definition.padding,
    })
    .onConflictDoNothing();
}

function sequenceCondition(workspaceId: string, sequenceKey: string) {
  return and(
    eq(numberSequenceTable.workspaceId, workspaceId),
    eq(numberSequenceTable.key, sequenceKey),
  );
}

/**
 * Takes the next number of the workspace's sequence, inside `tx`. Call it in
 * the same transaction as the insert that uses the number.
 */
export async function takeNextNumber(
  tx: Transaction,
  input: {
    workspaceId: string;
    sequenceKey: string;
    siteCode?: string | null;
    at?: Date;
  },
): Promise<string> {
  const [number] = await takeNextNumbers(tx, { ...input, count: 1 });
  if (number === undefined) throw new Error("No number was taken");
  return number;
}

/** `count` numbers in a row, taken at once (serial numbers of a receipt). */
export async function takeNextNumbers(
  tx: Transaction,
  input: {
    workspaceId: string;
    sequenceKey: string;
    count: number;
    siteCode?: string | null;
    at?: Date;
  },
): Promise<string[]> {
  const { count } = input;
  if (count < 1) return [];
  const definition = definitionOrThrow(input.sequenceKey);
  await ensureSequenceRow(tx, input.workspaceId, definition);
  const [row] = await tx
    .update(numberSequenceTable)
    .set({ next: sql`${numberSequenceTable.next} + ${count}::int` })
    .where(sequenceCondition(input.workspaceId, input.sequenceKey))
    .returning({
      next: numberSequenceTable.next,
      prefix: numberSequenceTable.prefix,
      suffix: numberSequenceTable.suffix,
      padding: numberSequenceTable.padding,
    });
  if (!row) throw new Error("The number sequence could not be advanced");
  const timeZone = await workspaceTimeZone(tx, input.workspaceId);
  const first = Number(row.next) - count;
  return Array.from({ length: count }, (_, index) =>
    formatSequenceNumber(row, first + index, {
      at: input.at,
      timeZone,
      siteCode: input.siteCode,
    }),
  );
}

/**
 * After a record is saved with a number the user typed (or an import or API
 * call sent), moves the counter past it when it has the sequence's shape,
 * so that number is never issued. Never lowers the counter.
 */
export async function raiseSequencePastNumber(
  tx: Transaction,
  input: { workspaceId: string; sequenceKey: string; number: string },
): Promise<void> {
  const definition = definitionOrThrow(input.sequenceKey);
  await ensureSequenceRow(tx, input.workspaceId, definition);
  const [row] = await tx
    .select()
    .from(numberSequenceTable)
    .where(sequenceCondition(input.workspaceId, input.sequenceKey))
    .for("update");
  if (!row) return;
  const counter = counterOfNumber(row, input.number);
  if (counter === null || counter < Number(row.next)) return;
  await tx
    .update(numberSequenceTable)
    .set({ next: counter + 1 })
    .where(sequenceCondition(input.workspaceId, input.sequenceKey));
}

/** The stored row, or the declared defaults when none was written yet. */
async function readSequence(
  reader: Reader,
  workspaceId: string,
  definition: SequenceDefinition,
) {
  const [row] = await reader
    .select()
    .from(numberSequenceTable)
    .where(sequenceCondition(workspaceId, definition.key))
    .limit(1);
  return {
    key: definition.key,
    appKey: definition.appKey,
    prefix: row?.prefix ?? definition.prefix,
    suffix: row?.suffix ?? definition.suffix,
    padding: row?.padding ?? definition.padding,
    next: row ? Number(row.next) : 1,
    updatedAt: row?.updatedAt ?? null,
  };
}

export type SequenceView = Awaited<ReturnType<typeof readSequence>> & {
  preview: string;
};

function withPreview(
  sequence: Awaited<ReturnType<typeof readSequence>>,
  context: FormatContext,
): SequenceView {
  return {
    ...sequence,
    preview: formatSequenceNumber(sequence, sequence.next, context),
  };
}

/** The next number as it would read now, without taking it. */
export async function previewNextNumber(input: {
  workspaceId: string;
  sequenceKey: string;
  siteCode?: string | null;
}): Promise<SequenceView> {
  const definition = sequenceDefinition(input.sequenceKey);
  if (!definition) {
    throw new HTTPException(404, { message: "Unknown number sequence" });
  }
  const [sequence, timeZone] = await Promise.all([
    readSequence(db, input.workspaceId, definition),
    workspaceTimeZone(db, input.workspaceId),
  ]);
  return withPreview(sequence, { timeZone, siteCode: input.siteCode });
}

/** The sequences of the workspace's enabled apps, each with a preview. */
export async function listSequences(
  workspaceId: string,
): Promise<SequenceView[]> {
  const [enabled, timeZone] = await Promise.all([
    enabledWorkspaceApps(workspaceId),
    workspaceTimeZone(db, workspaceId),
  ]);
  const definitions = sequenceDefinitions().filter((definition) =>
    isTypeInApps(definition, enabled),
  );
  const sequences = await Promise.all(
    definitions.map((definition) => readSequence(db, workspaceId, definition)),
  );
  return sequences.map((sequence) => withPreview(sequence, { timeZone }));
}

export type SequenceUpdate = Partial<SequenceFormat> & { next?: number };

/** Throws 400 for a template, padding or counter the service refuses. */
export function assertSequenceUpdate(update: SequenceUpdate) {
  for (const field of ["prefix", "suffix"] as const) {
    const value = update[field];
    if (value === undefined) continue;
    const problem = templateProblem(value);
    if (problem) {
      throw new HTTPException(400, { message: `${field}: ${problem}` });
    }
  }
  if (
    update.padding !== undefined &&
    (!Number.isInteger(update.padding) ||
      update.padding < MIN_PADDING ||
      update.padding > MAX_PADDING)
  ) {
    throw new HTTPException(400, {
      message: `padding: between ${MIN_PADDING} and ${MAX_PADDING}`,
    });
  }
}

/**
 * Saves a sequence's format and, optionally, a higher next number. The next
 * number can only move up: lowering it would issue numbers again.
 */
export async function updateSequence(input: {
  workspaceId: string;
  sequenceKey: string;
  userId: string;
  update: SequenceUpdate;
}): Promise<{ before: SequenceRow; after: SequenceRow }> {
  const definition = sequenceDefinition(input.sequenceKey);
  if (!definition) {
    throw new HTTPException(404, { message: "Unknown number sequence" });
  }
  assertSequenceUpdate(input.update);
  return db.transaction(async (tx) => {
    await ensureSequenceRow(tx, input.workspaceId, definition);
    const [before] = await tx
      .select()
      .from(numberSequenceTable)
      .where(sequenceCondition(input.workspaceId, input.sequenceKey))
      .for("update");
    if (!before) throw new Error("The number sequence row is missing");
    const { next, ...format } = input.update;
    if (next !== undefined && next < Number(before.next)) {
      throw new HTTPException(409, {
        message: `The next number can only move up (it is ${before.next}); numbers are never given back.`,
      });
    }
    const [after] = await tx
      .update(numberSequenceTable)
      .set({
        ...format,
        ...(next !== undefined ? { next } : {}),
        updatedBy: input.userId,
        updatedAt: new Date(),
      })
      .where(sequenceCondition(input.workspaceId, input.sequenceKey))
      .returning();
    if (!after) throw new Error("The number sequence row is missing");
    return { before, after };
  });
}
