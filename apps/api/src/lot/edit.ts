import { and, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type LotPropertyValues, lotTable } from "../database/schema";
import { loadStockItems } from "../inventory/catalog";
import { diffFields, recordEvent } from "../record-event";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { publishLotsChange } from "./platform";
import { LOT_NOT_FOUND } from "./queries";
import {
  cleanProperties,
  isCalendarDay,
  type LotProperty,
  loadLotProperties,
  newLotProblems,
} from "./rules";
import type { LotRow } from "./service";
import { LOT_RECORD_TYPE } from "./types";

// Changing what is written on a lot: its number, dates, where it came from,
// properties and notes. A new expiry date needs a reason, kept in the lot's
// history. Status belongs to holds.ts, quantity to the stock ledger.

export type LotPatch = {
  number?: string;
  expiresOn?: string | null;
  manufacturedOn?: string | null;
  supplierLot?: string | null;
  supplierName?: string | null;
  notes?: string | null;
  /** Only these properties change; null clears one. */
  properties?: Record<string, string | number | boolean | null>;
  /** Why the expiry date changes. */
  reason?: string | null;
};

export type LotCall = { workspaceId: string; userId: string; lotId: string };

export const lockLot =
  (workspaceId: string, lotId: string) =>
  async (tx: Transaction): Promise<LotRow | undefined> => {
    const [row] = await tx
      .select()
      .from(lotTable)
      .where(and(eq(lotTable.workspaceId, workspaceId), eq(lotTable.id, lotId)))
      .for("update");
    return row;
  };

/** One safe posting on a lot, locked. */
export async function onLot<Result>(
  call: LotCall & { idempotencyKey?: string | null },
  scope: string,
  run: (lot: LotRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope,
      recordType: LOT_RECORD_TYPE,
      recordId: call.lotId,
      idempotencyKey: call.idempotencyKey,
      lock: lockLot(call.workspaceId, call.lotId),
      notFoundMessage: LOT_NOT_FOUND,
    },
    run,
  );
  return result;
}

const bad = (message: string) => new HTTPException(400, { message });
const text = (value: string | null) => value?.trim() || null;

function mergedProperties(
  definitions: readonly LotProperty[],
  before: LotPropertyValues,
  patch: NonNullable<LotPatch["properties"]>,
): LotPropertyValues {
  const known = new Set(definitions.map((property) => property.id));
  const merged: LotPropertyValues = { ...before };
  for (const [id, value] of Object.entries(patch)) {
    if (!known.has(id)) throw bad("properties: not a property of this item");
    if (value === null || value === "") delete merged[id];
    else merged[id] = value;
  }
  return cleanProperties(definitions, merged);
}

/** What the history shows: the properties by their labels. */
const labelled = (
  definitions: readonly LotProperty[],
  values: LotPropertyValues,
) =>
  Object.fromEntries(
    definitions.map((property) => [
      property.label,
      values[property.id] ?? null,
    ]),
  );

export function updateLot(call: LotCall, patch: LotPatch): Promise<void> {
  return onLot(call, "lots.lot_update", async (lot, context) => {
    const { tx, afterCommit } = context;
    const item = (await loadStockItems(tx, call.workspaceId, [lot.itemId])).get(
      lot.itemId,
    );
    if (!item) throw new HTTPException(404, { message: LOT_NOT_FOUND });
    const definitions =
      (await loadLotProperties(tx, [lot.itemId])).get(lot.itemId) ?? [];
    const values = {
      number: patch.number?.trim() || lot.number,
      expiresOn:
        patch.expiresOn === undefined ? lot.expiresOn : patch.expiresOn,
      manufacturedOn:
        patch.manufacturedOn === undefined
          ? lot.manufacturedOn
          : patch.manufacturedOn,
      supplierLot:
        patch.supplierLot === undefined
          ? lot.supplierLot
          : text(patch.supplierLot),
      supplierName:
        patch.supplierName === undefined
          ? lot.supplierName
          : text(patch.supplierName),
      notes: patch.notes === undefined ? lot.notes : text(patch.notes),
      properties: patch.properties
        ? mergedProperties(definitions, lot.properties, patch.properties)
        : lot.properties,
    };
    for (const day of [patch.expiresOn, patch.manufacturedOn]) {
      if (day && !isCalendarDay(day)) throw bad(`${day} is not a day`);
    }
    const reason = text(patch.reason ?? null);
    if (values.expiresOn !== lot.expiresOn && !reason) {
      throw bad("reason: say why the expiry date changes");
    }
    // Only what was sent is checked: an older lot may lack a property that
    // became required since.
    const sent = Object.keys(patch.properties ?? {});
    const problem = newLotProblems(
      item,
      { shelfLifeMode: "none" },
      definitions.filter((property) => sent.includes(property.id)),
      values,
    )[0];
    if (problem) throw bad(problem.message);
    if (values.number !== lot.number) {
      const [taken] = await tx
        .select({ id: lotTable.id })
        .from(lotTable)
        .where(
          and(
            eq(lotTable.itemId, lot.itemId),
            ne(lotTable.id, lot.id),
            sql`lower(${lotTable.number}) = lower(${values.number})`,
          ),
        )
        .limit(1);
      if (taken) throw numberTaken(values.number);
    }
    const changes = {
      ...diffFields(lot, values, [
        "number",
        "expiresOn",
        "manufacturedOn",
        "supplierLot",
        "supplierName",
        "notes",
      ]),
      ...diffFields(
        labelled(definitions, lot.properties),
        labelled(definitions, values.properties),
      ),
    };
    if (Object.keys(changes).length === 0) return;
    await tx
      .update(lotTable)
      .set({
        ...values,
        updatedAt: new Date(),
        // Another date is another thing to tell people about.
        ...(values.expiresOn === lot.expiresOn ? {} : { expiryNoticeOn: null }),
      })
      .where(eq(lotTable.id, lot.id))
      .catch((error: unknown) => {
        // Somebody took the number between the check and the write.
        const raised = error as { code?: string; cause?: { code?: string } };
        if ((raised.cause?.code ?? raised.code) === "23505") {
          throw numberTaken(values.number);
        }
        throw error;
      });
    await recordEvent(tx, {
      workspaceId: call.workspaceId,
      recordType: LOT_RECORD_TYPE,
      recordId: lot.id,
      // Its own entry: the history then says why the date changed.
      ...(values.expiresOn === lot.expiresOn
        ? { action: "updated", changes }
        : { action: "expiry_changed", changes: { ...changes, reason } }),
      actorId: call.userId,
    });
    afterCommit(() =>
      publishLotsChange({ workspaceId: call.workspaceId, lotIds: [lot.id] }),
    );
  });
}

const numberTaken = (number: string) =>
  new HTTPException(409, {
    message: `This item already has a lot ${number}`,
  });
