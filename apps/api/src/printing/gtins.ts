import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemGtinTable, itemTable } from "../database/schema";
import { publishEvent } from "../events";
import { normalizeGtin } from "../scan/gs1";

// The GTINs an item goes by (one per pack level: each, case, pallet), so a
// scanned GS1 code finds the item. Stored as 14 digits; a GTIN belongs to
// one item of the workspace.

export const MAX_ITEM_GTINS = 20;
export const ITEM_GTINS_EVENT = "item.gtins_changed";

function refusal(status: 409 | 422, code: string, message: string) {
  return new HTTPException(status, {
    res: new Response(JSON.stringify({ code, message }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  });
}

export async function listItemGtins(workspaceId: string, itemId: string) {
  const rows = await db
    .select({ gtin: itemGtinTable.gtin })
    .from(itemGtinTable)
    .where(
      and(
        eq(itemGtinTable.workspaceId, workspaceId),
        eq(itemGtinTable.itemId, itemId),
      ),
    )
    .orderBy(asc(itemGtinTable.createdAt), asc(itemGtinTable.gtin));
  return rows.map((row) => row.gtin);
}

/** Replaces the item's GTINs; each must be valid and no other item's. */
export async function saveItemGtins(input: {
  workspaceId: string;
  itemId: string;
  userId: string;
  gtins: readonly string[];
}): Promise<string[]> {
  const gtins: string[] = [];
  for (const value of input.gtins) {
    const gtin = normalizeGtin(value);
    if (!gtin) {
      throw refusal(
        422,
        "INVALID_GTIN",
        `"${value.slice(0, 20)}" is not a GTIN: 8, 12, 13 or 14 digits with the right check digit.`,
      );
    }
    if (!gtins.includes(gtin)) gtins.push(gtin);
  }
  if (gtins.length > MAX_ITEM_GTINS) {
    throw refusal(422, "TOO_MANY_GTINS", `At most ${MAX_ITEM_GTINS} GTINs.`);
  }
  await db.transaction(async (tx) => {
    if (gtins.length > 0) {
      const [taken] = await tx
        .select({ gtin: itemGtinTable.gtin, number: itemTable.number })
        .from(itemGtinTable)
        .innerJoin(itemTable, eq(itemTable.id, itemGtinTable.itemId))
        .where(
          and(
            eq(itemGtinTable.workspaceId, input.workspaceId),
            inArray(itemGtinTable.gtin, gtins),
            ne(itemGtinTable.itemId, input.itemId),
          ),
        )
        .limit(1);
      if (taken) {
        throw refusal(
          409,
          "GTIN_TAKEN",
          `${taken.gtin} belongs to ${taken.number} already.`,
        );
      }
    }
    await tx
      .delete(itemGtinTable)
      .where(
        and(
          eq(itemGtinTable.workspaceId, input.workspaceId),
          eq(itemGtinTable.itemId, input.itemId),
        ),
      );
    if (gtins.length > 0) {
      await tx.insert(itemGtinTable).values(
        gtins.map((gtin) => ({
          workspaceId: input.workspaceId,
          itemId: input.itemId,
          gtin,
          createdBy: input.userId,
        })),
      );
    }
  });
  void publishEvent(ITEM_GTINS_EVENT, {
    workspaceId: input.workspaceId,
    itemId: input.itemId,
    userId: input.userId,
  });
  return gtins;
}
