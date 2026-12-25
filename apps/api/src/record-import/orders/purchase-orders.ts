import { and, eq, inArray } from "drizzle-orm";
import { loadCompanyProfile } from "../../company-profile/service";
import db from "../../database";
import { purchaseOrderTable, supplierTable } from "../../database/schema";
import { createPurchaseOrder } from "../../purchase-order/create";
import type { OrderLineInput } from "../../purchase-order/lines";
import { PURCHASE_ORDER_RECORD_TYPE } from "../../purchasing/types";
import { announceSupplier, insertSupplier } from "../../supplier/suppliers";
import { type MissingLookups, missingLookups } from "../missing";
import {
  type ImportColumn,
  parseImportTable,
  type RecordImportDefinition,
} from "../service";
import {
  checkOrderRow,
  findNamed,
  findOrMissing,
  finishOrderImport,
  groupsToWrite,
  type ItemFinder,
  loadExisting,
  loadItemIndex,
  loadSiteIndex,
  loadUnitIndex,
  lookupIndex,
  MAX_ORDER_IMPORT_ROWS,
  type OrderContext,
  type OrderRowValue,
  readAmount,
  readCurrency,
  readDate,
  readQuantity,
  readText,
  sourceKeys,
  token,
  writeOrders,
} from "./common";

// Open purchase orders from another system: a row per line, still to
// receive. Each order becomes a draft through the purchase order's own
// create function, with the supplier's currency, terms, contact, part
// numbers and prices where the file leaves them out.

export const PURCHASE_ORDER_IMPORT_COLUMNS = [
  {
    key: "order",
    required: true,
    aliases: ["order_number", "order_no", "purchase_order", "po_number"],
  },
  {
    key: "supplier_number",
    aliases: ["supplier_id", "supplier_no", "vendor_number"],
  },
  { key: "supplier", aliases: ["supplier_name", "vendor", "vendor_name"] },
  { key: "supplier_reference", aliases: ["supplier_ref", "confirmation"] },
  { key: "order_date" },
  { key: "site", aliases: ["ship_to_site"] },
  { key: "currency" },
  { key: "notes", aliases: ["internal_notes"] },
  { key: "item", aliases: ["item_number", "part_number", "sku"] },
  { key: "description", aliases: ["line_description"] },
  { key: "supplier_part_number", aliases: ["their_part_number"] },
  {
    key: "quantity",
    decimal: true,
    required: true,
    aliases: ["qty", "open_quantity", "quantity_open"],
  },
  { key: "unit", aliases: ["purchase_unit", "uom"] },
  { key: "unit_price", decimal: true, aliases: ["price"] },
  { key: "required_date", aliases: ["due_date", "need_date"] },
  { key: "promised_date", aliases: ["supplier_promised_date"] },
  { key: "note", aliases: ["line_note"] },
] as const satisfies readonly ImportColumn<string>[];
type Column = (typeof PURCHASE_ORDER_IMPORT_COLUMNS)[number]["key"];

const HEADER_COLUMNS = [
  "supplier_number",
  "supplier",
  "supplier_reference",
  "order_date",
  "site",
  "currency",
  "notes",
] as const satisfies readonly Column[];

type Header = {
  supplierId: string;
  /** A supplier the import makes first, by its missing-name key. */
  newSupplier: string | null;
  supplierReference: string | null;
  orderDate: string | null;
  shipToSiteId: string | undefined;
  currency: string | undefined;
  internalNotes: string | null;
};
type Lookups = {
  suppliers: ReturnType<typeof lookupIndex<string>>;
  supplierNames: ReturnType<typeof lookupIndex<string>>;
  item: ItemFinder;
  sites: Awaited<ReturnType<typeof loadSiteIndex>>;
  units: Map<string, string>;
};
type Context = OrderContext<Header, OrderLineInput, Lookups>;

function aliveOrders(workspaceId: string) {
  return async (ids: string[]) => {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await db
      .select({ id: purchaseOrderTable.id, number: purchaseOrderTable.number })
      .from(purchaseOrderTable)
      .where(
        and(
          eq(purchaseOrderTable.workspaceId, workspaceId),
          inArray(purchaseOrderTable.id, ids),
        ),
      );
    return new Map(rows.map((row) => [row.id, row.number]));
  };
}

async function loadContext(
  workspaceId: string,
  keys: string[],
): Promise<Context> {
  const [suppliers, item, sites, units, existing] = await Promise.all([
    db
      .select({
        id: supplierTable.id,
        number: supplierTable.number,
        name: supplierTable.name,
      })
      .from(supplierTable)
      .where(eq(supplierTable.workspaceId, workspaceId)),
    loadItemIndex(workspaceId),
    loadSiteIndex(workspaceId),
    loadUnitIndex(workspaceId),
    loadExisting({
      workspaceId,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      keys,
      alive: aliveOrders(workspaceId),
    }),
  ]);
  const byNumber = lookupIndex<string>();
  const byName = lookupIndex<string>();
  for (const supplier of suppliers) {
    byNumber.add(supplier.number, supplier.id);
    byName.add(supplier.name, supplier.id);
  }
  return {
    workspaceId,
    lookups: {
      suppliers: byNumber,
      supplierNames: byName,
      item,
      sites,
      units,
    },
    existing,
    groups: new Map(),
  };
}

function checkRow(
  cells: Record<Column, string>,
  context: Context,
  row: number,
  prices: boolean,
  missing: MissingLookups,
) {
  const { lookups } = context;
  return checkOrderRow<Header, OrderLineInput, Lookups>({
    cells,
    context,
    row,
    headerColumns: HEADER_COLUMNS,
    readHeader: (fail, attempt) => {
      let supplier: { id: string } | { newKey: string } | null = null;
      if (cells.supplier_number) {
        const id = findNamed(
          lookups.suppliers,
          cells.supplier_number,
          "supplier_number",
          fail,
        );
        supplier = id ? { id } : null;
      } else if (cells.supplier) {
        // Only a name can make a new supplier: it gets the next number.
        supplier = findOrMissing(
          lookups.supplierNames,
          cells.supplier,
          "supplier",
          fail,
          missing,
          "supplier",
        );
      } else {
        fail("supplier", "required");
      }
      const shipToSiteId = cells.site
        ? (findNamed(lookups.sites, cells.site, "site", fail) ?? undefined)
        : undefined;
      const header = {
        supplierReference: readText(cells, "supplier_reference", 100, fail),
        orderDate: readDate(cells, "order_date", fail),
        shipToSiteId,
        currency: readCurrency(cells, "currency", attempt),
        internalNotes: readText(cells, "notes", 5_000, fail),
      };
      if (!supplier) return null;
      return "id" in supplier
        ? { ...header, supplierId: supplier.id, newSupplier: null }
        : { ...header, supplierId: "", newSupplier: supplier.newKey };
    },
    readLine: (fail) => {
      const item = cells.item ? lookups.item(cells.item, "item", fail) : null;
      const description = readText(cells, "description", 500, fail);
      if (!cells.item && !description) fail("description", "required");
      let unitId: string | null = null;
      if (cells.unit) {
        unitId = lookups.units.get(token(cells.unit)) ?? null;
        if (!unitId) fail("unit", "not_found", { value: cells.unit });
      }
      const quantity = readQuantity(cells, "quantity", fail);
      const unitPrice = readAmount(cells, "unit_price", fail);
      if (!prices && cells.unit_price) fail("unit_price", "price_hidden");
      const line: OrderLineInput = {
        kind: cells.item ? "item" : "text",
        itemId: item?.id ?? null,
        description: description ?? undefined,
        supplierPartNumber: readText(cells, "supplier_part_number", 100, fail),
        quantity: quantity ?? "0",
        ...(unitId ? { unitId } : {}),
        ...(unitPrice !== null ? { unitPrice } : {}),
        requiredDate: readDate(cells, "required_date", fail),
        promisedDate: readDate(cells, "promised_date", fail),
        note: readText(cells, "note", 1_000, fail),
      };
      if (!quantity || (cells.item && !item)) return null;
      return line;
    },
  });
}

/**
 * Open purchase orders from a CSV file, as drafts. The caller has checked
 * purchase_order:create and the Purchasing app; `prices` says whether they
 * may set prices.
 */
export async function importPurchaseOrders(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  prices: boolean;
  /** Make suppliers the file names that don't exist yet. */
  createMissing?: boolean;
  mayCreateSuppliers: boolean;
}) {
  const { workspaceId, userId } = input;
  let context: Context | null = null;
  const missing = missingLookups({
    createMissing: input.createMissing ?? false,
    allowed: { supplier: input.mayCreateSuppliers },
  });
  const made = new Map<string, string>();
  const write = (trial: boolean) =>
    writeOrders({
      workspaceId,
      userId,
      scope: "purchasing.order_import",
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      groups: context ? groupsToWrite(context.groups) : [],
      alive: aliveOrders(workspaceId),
      trial,
      before: async ({ tx, afterCommit }) => {
        made.clear();
        const names = missing.toCreate("supplier");
        if (names.length === 0) return;
        const { currency } = await loadCompanyProfile(tx, workspaceId);
        for (const name of names) {
          const supplier = await insertSupplier(tx, {
            workspaceId,
            userId,
            fields: { name, currency },
            imported: true,
          });
          made.set(missing.key("supplier", name), supplier.id);
          afterCommit(() =>
            announceSupplier("supplier.created", supplier, userId),
          );
        }
      },
      create: (posting, { header, lines }) => {
        const dates = lines
          .flatMap(({ value }) => value.requiredDate ?? [])
          .sort();
        const { newSupplier, ...fields } = header;
        return createPurchaseOrder(posting, {
          workspaceId,
          userId,
          ...fields,
          supplierId: newSupplier
            ? (made.get(newSupplier) ?? "")
            : fields.supplierId,
          requiredDate: dates[0] ?? null,
          lines: lines.map(({ value }) => value),
        });
      },
    });
  const definition: RecordImportDefinition<
    Column,
    OrderRowValue<OrderLineInput>,
    Context
  > = {
    columns: PURCHASE_ORDER_IMPORT_COLUMNS,
    maxRows: MAX_ORDER_IMPORT_ROWS,
    prepare: async () => {
      const { rows } = parseImportTable(
        input.csv,
        PURCHASE_ORDER_IMPORT_COLUMNS,
        MAX_ORDER_IMPORT_ROWS,
      );
      context = await loadContext(workspaceId, sourceKeys(rows));
      return context;
    },
    check: (cells, ctx, _present, row) =>
      checkRow(cells, ctx, row, input.prices, missing),
    commit: async () => {
      const { created } = await write(false);
      return { created, updated: 0 };
    },
  };
  return finishOrderImport(
    definition,
    input,
    () => context,
    write,
    () => missing.list(),
  );
}
