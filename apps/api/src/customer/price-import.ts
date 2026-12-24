import {
  compareDecimal,
  decimalPlaces,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import db from "../database";
import { itemTable, priceListItemTable } from "../database/schema";
import {
  type CellProblem,
  cellProblem,
  type ImportColumn,
  type RecordImportDefinition,
  runRecordImport,
} from "../record-import";
import {
  type BreakInput,
  loadPriceList,
  setManyItemPrices,
} from "./price-lists";
import { MAX_PRICE_BREAKS } from "./types";

// Prices of a price list from CSV: one row per item and quantity break.
// The items in the file get exactly the breaks the file gives them; items
// the file leaves out keep their prices. The list's currency applies.

export const PRICE_COLUMNS = [
  { key: "item", aliases: ["number", "item_number", "part"], required: true },
  { key: "revision", aliases: ["rev"] },
  {
    key: "min_quantity",
    decimal: true,
    aliases: ["quantity", "from_quantity", "min_qty"],
  },
  { key: "price", decimal: true, aliases: ["unit_price"], required: true },
] as const satisfies readonly ImportColumn<string>[];
type Key = (typeof PRICE_COLUMNS)[number]["key"];

const MAX_ROWS = 5000;

type Row = { itemId: string; minQuantity: string; unitPrice: string };
type Context = {
  /** `number|revision` (lower case) → item id; "" revision for none. */
  items: Map<string, string[]>;
  priced: Set<string>;
};

const keyOf = (number: string, revision: string) =>
  `${number.trim().toLowerCase()}|${revision.trim().toLowerCase()}`;

/** A price or quantity as the list stores it, or null when it isn't one. */
function amount(value: string): string | null {
  const text = value.trim();
  if (
    !isDecimalString(text) ||
    decimalPlaces(text) > 6 ||
    compareDecimal(text, "0") < 0 ||
    compareDecimal(text, "1000000000") >= 0
  ) {
    return null;
  }
  return roundDecimal(text);
}

function definition(
  workspaceId: string,
  priceListId: string,
  userId: string,
): RecordImportDefinition<Key, Row, Context> {
  return {
    columns: PRICE_COLUMNS,
    maxRows: MAX_ROWS,
    rowKey: (cells) =>
      `${keyOf(cells.item, cells.revision ?? "")}|${amount(cells.min_quantity || "1") ?? cells.min_quantity}`,
    prepare: async () => {
      const [rows, priced] = await Promise.all([
        db
          .select({
            id: itemTable.id,
            number: itemTable.number,
            revision: itemTable.revision,
          })
          .from(itemTable)
          .where(eq(itemTable.workspaceId, workspaceId)),
        db
          .selectDistinct({ itemId: priceListItemTable.itemId })
          .from(priceListItemTable)
          .where(
            and(
              eq(priceListItemTable.workspaceId, workspaceId),
              eq(priceListItemTable.priceListId, priceListId),
            ),
          ),
      ]);
      const items = new Map<string, string[]>();
      for (const row of rows) {
        for (const key of [
          keyOf(row.number, row.revision ?? ""),
          // Without a revision column a number alone names the item, when
          // only one revision has it.
          keyOf(row.number, "*"),
        ]) {
          items.set(key, [...(items.get(key) ?? []), row.id]);
        }
      }
      return { items, priced: new Set(priced.map((row) => row.itemId)) };
    },
    check: (cells, context) => {
      const problems: CellProblem[] = [];
      const revision = cells.revision?.trim() ?? "";
      const found =
        context.items.get(keyOf(cells.item, revision)) ??
        (revision ? undefined : context.items.get(keyOf(cells.item, "*")));
      if (!cells.item.trim()) problems.push(cellProblem("item", "required"));
      else if (!found || found.length !== 1) {
        problems.push(
          found && found.length > 1
            ? {
                ...cellProblem("revision", "required"),
                message: "Several revisions have this number: add a revision",
              }
            : cellProblem("item", "not_found", { value: cells.item.trim() }),
        );
      }
      const minQuantity = amount(cells.min_quantity?.trim() || "1");
      if (!minQuantity || compareDecimal(minQuantity, "0") === 0) {
        problems.push(cellProblem("min_quantity", "positive_number"));
      }
      const unitPrice = amount(cells.price);
      if (!unitPrice) problems.push(cellProblem("price", "not_number"));
      const itemId = found?.length === 1 ? found[0] : undefined;
      if (problems.length > 0 || !itemId || !minQuantity || !unitPrice) {
        return { ok: false, problems };
      }
      return {
        ok: true,
        action: context.priced.has(itemId) ? "update" : "create",
        value: { itemId, minQuantity, unitPrice },
      };
    },
    commit: async (rows) => {
      const items = new Map<string, BreakInput[]>();
      for (const { value } of rows) {
        items.set(value.itemId, [
          ...(items.get(value.itemId) ?? []),
          { minQuantity: value.minQuantity, unitPrice: value.unitPrice },
        ]);
      }
      for (const breaks of items.values()) {
        if (breaks.length > MAX_PRICE_BREAKS) {
          throw new Error(`At most ${MAX_PRICE_BREAKS} breaks per item`);
        }
      }
      await setManyItemPrices({ workspaceId, priceListId, userId, items });
      const created = rows.filter((row) => row.action === "create").length;
      return { created, updated: rows.length - created };
    },
  };
}

/** Checks a price file against the list, or imports it (dryRun false). */
export async function importPrices(input: {
  workspaceId: string;
  priceListId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
}) {
  // 404 for a list of another workspace, before the file is read.
  await loadPriceList(db, input.workspaceId, input.priceListId);
  return runRecordImport(
    definition(input.workspaceId, input.priceListId, input.userId),
    input,
  );
}
