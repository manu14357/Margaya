import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemTable } from "../database/schema";
import { createItem, ITEM_NOT_FOUND } from "../item/items";
import type { ItemSupply } from "../item/types";
import { addLine, reorderLines } from "../item-method/lines";
import { createMethod, deleteMethod } from "../item-method/methods";
import { COMPONENT_KINDS } from "../item-method/types";
import type { PartGroup } from "./parts";

// From a parts tree to a draft bill of materials. The model only proposes:
// a person picks the item behind every line, and what they keep is saved by
// the same functions the item page uses.

/** More lines than this are no longer read one by one. */
export const MAX_BOM_LINES = 500;

const EXTENSION = /\.(?:step|stp|iges|igs|brep|prt|sldprt|sldasm|ipt|iam)$/i;

/** What an item may be called for a part of this name. */
function candidates(name: string): string[] {
  const plain = name.replace(EXTENSION, "").trim().toLowerCase();
  // Many files write "1001 Bracket" or "1001_Bracket".
  const first = plain.split(/[\s_]+/)[0] ?? "";
  return [...new Set([plain, /\d/.test(first) ? first : ""])].filter(Boolean);
}

const matchColumns = {
  id: itemTable.id,
  number: itemTable.number,
  revision: itemTable.revision,
  name: itemTable.name,
  supply: itemTable.supply,
  externalRef: itemTable.externalRef,
};

export type ProposedItem = {
  id: string;
  number: string;
  revision: string;
  name: string;
  supply: ItemSupply;
};

/**
 * The groups with the item each most likely is, matched by number, then
 * reference, then name. A name several items share proposes none.
 */
export async function proposeItems(
  workspaceId: string,
  groups: readonly PartGroup[],
  parentItemId: string | null,
): Promise<Array<PartGroup & { item: ProposedItem | null }>> {
  const names = [...new Set(groups.flatMap((group) => candidates(group.name)))];
  if (names.length === 0) return groups.map((g) => ({ ...g, item: null }));
  const rows = await db
    .select(matchColumns)
    .from(itemTable)
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        eq(itemTable.isCurrentRevision, true),
        eq(itemTable.active, true),
        inArray(itemTable.kind, [...COMPONENT_KINDS]),
        parentItemId ? ne(itemTable.id, parentItemId) : undefined,
        or(
          inArray(sql`lower(${itemTable.number})`, names),
          inArray(sql`lower(${itemTable.externalRef})`, names),
          inArray(sql`lower(${itemTable.name})`, names),
        ),
      ),
    )
    .limit(5000);
  const by = (read: (row: (typeof rows)[number]) => string | null) => {
    const index = new Map<string, (typeof rows)[number] | null>();
    for (const row of rows) {
      const key = read(row)?.trim().toLowerCase();
      if (key) index.set(key, index.has(key) ? null : row);
    }
    return index;
  };
  const indexes = [
    by((row) => row.number),
    by((row) => row.externalRef),
    by((row) => row.name),
  ];
  return groups.map((group) => {
    for (const index of indexes) {
      for (const name of candidates(group.name)) {
        const row = index.get(name);
        if (!row) continue;
        const { externalRef: _, ...item } = row;
        return { ...group, item };
      }
    }
    return { ...group, item: null };
  });
}

export type DraftBomLine = {
  quantity: number;
  itemId?: string;
  newItem?: {
    name: string;
    number?: string | null;
    supply: ItemSupply;
    weightKg?: number | null;
  };
};

/**
 * Saves the accepted lines as a new draft method of the item. Lines of known
 * items go first, as only they can be refused; the draft goes again when one
 * is, so a second try starts clean.
 */
export async function createDraftBom(input: {
  workspaceId: string;
  itemId: string;
  actorId: string;
  lines: readonly DraftBomLine[];
  acknowledgedWarnings?: string[];
}) {
  const [parent] = await db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, input.itemId),
        eq(itemTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!parent) throw new HTTPException(404, { message: ITEM_NOT_FOUND });

  const { actorId, acknowledgedWarnings } = input;
  const method = await createMethod({ itemId: parent.id, actorId });
  const lineIds: string[] = new Array(input.lines.length).fill("");
  let createdItems = 0;
  const add = async (at: number, componentItemId: string) => {
    const { id } = await addLine({
      methodId: method.id,
      actorId,
      line: {
        componentItemId,
        quantity: String(input.lines[at]?.quantity ?? 1),
      },
      acknowledgedWarnings,
    });
    lineIds[at] = id;
  };
  try {
    for (const [at, line] of input.lines.entries()) {
      if (line.itemId) await add(at, line.itemId);
    }
    for (const [at, line] of input.lines.entries()) {
      if (line.itemId || !line.newItem) continue;
      const item = await createItem({
        workspaceId: input.workspaceId,
        userId: actorId,
        kind: "part",
        ...line.newItem,
      });
      createdItems += 1;
      await add(at, item.id);
    }
    if (lineIds.length > 1) {
      await reorderLines({ methodId: method.id, actorId, ids: lineIds });
    }
  } catch (error) {
    await deleteMethod({ methodId: method.id, actorId }).catch((failure) =>
      console.error("geometry: removing a draft method failed", failure),
    );
    throw error;
  }
  return { methodId: method.id, version: method.version, createdItems };
}
