import { and, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemTable } from "../database/schema";
import { z } from "../openapi";
import {
  assertChangesNotFrozen,
  familyCondition,
  ITEM_NOT_FOUND,
  type ItemRow,
  NUMBER_TAKEN,
  publishItemEvent,
} from "./items";
import { writeItemHistory } from "./platform";
import { MAX_NUMBER } from "./types";

// A new part number for an item: every revision of it takes the number in one
// step, because revisions are one family by number. Records point at items by
// id, so they follow; papers already printed keep the old number.

export const renumberItemBody = z
  .object({
    number: z.string().trim().min(1).max(MAX_NUMBER).openapi({
      description: "The new part number, for every revision of the item.",
    }),
  })
  .openapi("RenumberItemRequest");

const pgCode = (error: unknown) => {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
};

/** Renames the item's whole family; returns the item's own row. */
export async function renumberItem(input: {
  item: ItemRow;
  userId: string;
  number: string;
}): Promise<ItemRow> {
  const number = input.number.trim();
  const { item } = input;
  let renamed: ItemRow[];
  try {
    renamed = await db.transaction(async (tx) => {
      const family = await tx
        .select()
        .from(itemTable)
        .where(familyCondition(item))
        .for("update");
      if (!family.some((row) => row.id === item.id)) {
        throw new HTTPException(404, { message: ITEM_NOT_FOUND });
      }
      await assertChangesNotFrozen(
        tx,
        family.map((row) => row.createdByChangeId),
      );
      const from = family.find((row) => row.id === item.id)?.number ?? "";
      if (from === number) return [];
      // Another family of the same kind with the number; the family itself
      // may change only the letters' case.
      const [taken] = await tx
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(
          and(
            eq(itemTable.workspaceId, item.workspaceId),
            eq(itemTable.kind, item.kind),
            sql`lower(${itemTable.number}) = lower(${number})`,
            sql`lower(${itemTable.number}) <> lower(${from})`,
          ),
        )
        .limit(1);
      if (taken) throw new HTTPException(409, { message: NUMBER_TAKEN });
      const rows = await tx
        .update(itemTable)
        .set({ number, updatedBy: input.userId, updatedAt: new Date() })
        .where(
          and(
            familyCondition(item),
            // Every row of the family, the item's own included.
            ne(itemTable.number, number),
          ),
        )
        .returning();
      for (const row of rows) {
        await writeItemHistory(tx, {
          workspaceId: row.workspaceId,
          itemId: row.id,
          action: "renumbered",
          actorId: input.userId,
          changes: { number: { from, to: number } },
        });
      }
      return rows;
    });
  } catch (error) {
    if (pgCode(error) === "23505") {
      throw new HTTPException(409, { message: NUMBER_TAKEN });
    }
    throw error;
  }
  for (const row of renamed) {
    await publishItemEvent("item.updated", row, input.userId, {
      changed: ["number"],
    });
  }
  const [own] = await db
    .select()
    .from(itemTable)
    .where(eq(itemTable.id, item.id))
    .limit(1);
  if (!own) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  return own;
}
