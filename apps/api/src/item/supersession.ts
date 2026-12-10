import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemSupersessionTable, itemTable } from "../database/schema";
import type { PostingProblem } from "../utils/posting";
import {
  cleanText,
  familyCondition,
  ITEM_NOT_FOUND,
  type ItemRow,
  publishItemEvent,
} from "./items";
import { type Transaction, writeItemHistory } from "./platform";
import {
  ITEM_RECORD_TYPE,
  type ItemSupersessionMode,
  MAX_NOTE,
  MAX_SUPERSESSION_HOPS,
} from "./types";

// Supersession: an item gives way to a successor. It covers the item's
// number and kind (every revision), so a new revision can't slip past it.
// Until Inventory and Production exist it only warns on new use (task
// links here, BOM lines through `supersessionProblems`). Rules, stricter
// than the reference (20 A-75 to A-83):
// - Every mode but consume_first needs a discontinuation date; every mode
//   but no_stock needs a successor; never the item's own number.
// - The successor takes effect on or after the discontinuation date.
// - Chains are walked at most MAX_SUPERSESSION_HOPS steps; a loop or a
//   longer chain is refused.
// - Saving never clears it: clearing is its own call (A-76).

export type SupersessionInput = {
  mode: ItemSupersessionMode;
  successorItemId?: string | null;
  discontinuedOn?: string | null;
  effectiveFrom?: string | null;
  factor?: string | number | null;
  note?: string | null;
};

const successorItem = alias(itemTable, "supersession_successor");
const predecessorItem = alias(itemTable, "supersession_predecessor");

/** The supersession covering the item's number and kind, if any. */
export async function supersessionOf(
  item: Pick<ItemRow, "workspaceId" | "number" | "kind">,
  reader: Pick<typeof db, "select"> = db,
) {
  const [row] = await reader
    .select({
      id: itemSupersessionTable.id,
      predecessorItemId: itemSupersessionTable.predecessorItemId,
      mode: itemSupersessionTable.mode,
      discontinuedOn: itemSupersessionTable.discontinuedOn,
      effectiveFrom: itemSupersessionTable.effectiveFrom,
      factor: itemSupersessionTable.factor,
      note: itemSupersessionTable.note,
      updatedAt: itemSupersessionTable.updatedAt,
      successorId: successorItem.id,
      successorNumber: successorItem.number,
      successorKind: successorItem.kind,
      successorRevision: successorItem.revision,
      successorName: successorItem.name,
    })
    .from(itemSupersessionTable)
    .innerJoin(
      itemTable,
      eq(itemTable.id, itemSupersessionTable.predecessorItemId),
    )
    .leftJoin(
      successorItem,
      eq(successorItem.id, itemSupersessionTable.successorItemId),
    )
    .where(familyCondition(item))
    .orderBy(desc(itemSupersessionTable.updatedAt))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    predecessorItemId: row.predecessorItemId,
    mode: row.mode,
    discontinuedOn: row.discontinuedOn,
    effectiveFrom: row.effectiveFrom,
    factor: row.factor,
    note: row.note,
    successor: row.successorId
      ? {
          id: row.successorId,
          number: row.successorNumber ?? "",
          kind: row.successorKind ?? item.kind,
          revision: row.successorRevision ?? "",
          name: row.successorName ?? "",
        }
      : null,
  };
}

/** Items (any revision) that this item's number supersedes. */
export async function predecessorsOf(
  item: Pick<ItemRow, "workspaceId" | "number" | "kind">,
) {
  const family = db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(familyCondition(item));
  const rows = await db
    .select({
      id: predecessorItem.id,
      number: predecessorItem.number,
      revision: predecessorItem.revision,
      name: predecessorItem.name,
      mode: itemSupersessionTable.mode,
    })
    .from(itemSupersessionTable)
    .innerJoin(
      predecessorItem,
      eq(predecessorItem.id, itemSupersessionTable.predecessorItemId),
    )
    .where(inArray(itemSupersessionTable.successorItemId, family))
    .limit(50);
  return rows;
}

function cleanDay(value: string | null | undefined, field: string) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new HTTPException(400, { message: `${field}: a date, YYYY-MM-DD` });
  }
  return value;
}

function cleanFactor(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "1";
  const text = String(value).trim();
  if (!/^\d{1,12}(\.\d{1,12})?$/.test(text) || Number(text) <= 0) {
    throw new HTTPException(400, {
      message: "factor: a number above zero (successor units per unit)",
    });
  }
  return text;
}

/** Checks the rules above; returns the cleaned values. */
export async function validateSupersession(
  tx: Pick<typeof db, "select">,
  predecessor: ItemRow,
  input: SupersessionInput,
) {
  const discontinuedOn = cleanDay(input.discontinuedOn, "discontinuedOn");
  const effectiveFrom = cleanDay(input.effectiveFrom, "effectiveFrom");
  if (input.mode !== "consume_first" && !discontinuedOn) {
    throw new HTTPException(400, {
      message: "discontinuedOn: required unless the mode is consume_first",
    });
  }
  const successorId = input.successorItemId?.trim() || null;
  if (input.mode !== "no_stock" && !successorId) {
    throw new HTTPException(400, {
      message: "successorItemId: required unless the mode is no_stock",
    });
  }
  if (discontinuedOn && effectiveFrom && effectiveFrom < discontinuedOn) {
    throw new HTTPException(400, {
      message: "effectiveFrom: on or after the discontinuation date",
    });
  }
  let successor: ItemRow | null = null;
  if (successorId) {
    const [row] = await tx
      .select()
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, successorId),
          eq(itemTable.workspaceId, predecessor.workspaceId),
        ),
      )
      .limit(1);
    if (!row) {
      throw new HTTPException(400, {
        message: "successorItemId: no such item in this workspace",
      });
    }
    if (
      row.number.toLowerCase() === predecessor.number.toLowerCase() &&
      row.kind === predecessor.kind
    ) {
      throw new HTTPException(400, {
        message: "successorItemId: an item can't supersede itself",
      });
    }
    // Walk the successor's own chain: it must never come back here.
    let cursor: Pick<ItemRow, "workspaceId" | "number" | "kind"> = row;
    for (let hop = 1; ; hop++) {
      const next = await supersessionOf(cursor, tx);
      if (!next?.successor) break;
      if (
        next.successor.kind === predecessor.kind &&
        next.successor.number.toLowerCase() === predecessor.number.toLowerCase()
      ) {
        throw new HTTPException(400, {
          message: "successorItemId: this would make a supersession loop",
        });
      }
      if (hop >= MAX_SUPERSESSION_HOPS) {
        throw new HTTPException(400, {
          message: `successorItemId: chains are limited to ${MAX_SUPERSESSION_HOPS} steps`,
        });
      }
      cursor = {
        workspaceId: predecessor.workspaceId,
        number: next.successor.number,
        kind: next.successor.kind,
      };
    }
    successor = row;
  }
  return {
    mode: input.mode,
    successorItemId: successor?.id ?? null,
    discontinuedOn,
    effectiveFrom,
    factor: cleanFactor(input.factor),
    note: cleanText(input.note, "note", MAX_NOTE),
  };
}

/**
 * Sets the supersession of the item's number inside `tx` (replacing one set
 * on any revision of it). Contract used by change requests on release.
 */
export async function setSupersessionInTx(
  tx: Transaction,
  input: { item: ItemRow; actorId: string | null; values: SupersessionInput },
) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`item_supersession:${input.item.workspaceId}`}))`,
  );
  const values = await validateSupersession(tx, input.item, input.values);
  const family = tx
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(familyCondition(input.item));
  await tx
    .delete(itemSupersessionTable)
    .where(inArray(itemSupersessionTable.predecessorItemId, family));
  const [row] = await tx
    .insert(itemSupersessionTable)
    .values({
      workspaceId: input.item.workspaceId,
      predecessorItemId: input.item.id,
      ...values,
      createdBy: input.actorId,
    })
    .returning();
  await writeItemHistory(tx, {
    workspaceId: input.item.workspaceId,
    itemId: input.item.id,
    action: "supersession_set",
    actorId: input.actorId,
    changes: {
      mode: values.mode,
      successorItemId: values.successorItemId,
      discontinuedOn: values.discontinuedOn,
      effectiveFrom: values.effectiveFrom,
      factor: values.factor,
    },
  });
  return row;
}

export async function setSupersession(input: {
  item: ItemRow;
  userId: string;
  values: SupersessionInput;
}) {
  await db.transaction((tx) =>
    setSupersessionInTx(tx, {
      item: input.item,
      actorId: input.userId,
      values: input.values,
    }),
  );
  await publishItemEvent("item.updated", input.item, input.userId, {
    changed: ["supersession"],
  });
  return supersessionOf(input.item);
}

export async function clearSupersession(input: {
  item: ItemRow;
  userId: string;
}) {
  const removed = await db.transaction(async (tx) => {
    const family = tx
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(familyCondition(input.item));
    const rows = await tx
      .delete(itemSupersessionTable)
      .where(inArray(itemSupersessionTable.predecessorItemId, family))
      .returning({ id: itemSupersessionTable.id });
    if (rows.length === 0) {
      throw new HTTPException(404, {
        message: "This item has no supersession",
      });
    }
    await writeItemHistory(tx, {
      workspaceId: input.item.workspaceId,
      itemId: input.item.id,
      action: "supersession_cleared",
      actorId: input.userId,
      changes: null,
    });
    return rows.length;
  });
  await publishItemEvent("item.updated", input.item, input.userId, {
    changed: ["supersession"],
  });
  return { cleared: removed > 0 };
}

/**
 * Warnings for new use of the given items (task links, BOM lines): each
 * superseded item, with its successor when it has one. Exported for the
 * method editor's line writes.
 */
export async function supersessionProblems(
  workspaceId: string,
  itemIds: readonly string[],
): Promise<PostingProblem[]> {
  if (itemIds.length === 0) return [];
  const items = await db
    .select()
    .from(itemTable)
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        inArray(itemTable.id, [...itemIds]),
      ),
    );
  const problems: PostingProblem[] = [];
  for (const item of items) {
    const record = await supersessionOf(item);
    if (!record) continue;
    problems.push({
      code: "item_superseded",
      severity: "warn",
      message: record.successor
        ? `${item.number} is superseded by ${record.successor.number}.`
        : `${item.number} is discontinued.`,
      values: {
        number: item.number,
        successor: record.successor?.number ?? null,
        mode: record.mode,
        effectiveFrom: record.effectiveFrom,
      },
      target: { type: ITEM_RECORD_TYPE, id: item.id },
    });
  }
  return problems;
}

export { ITEM_NOT_FOUND };
