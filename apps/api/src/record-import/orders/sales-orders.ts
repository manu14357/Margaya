import { and, eq, inArray } from "drizzle-orm";
import { loadCompanyProfile } from "../../company-profile/service";
import { insertCustomer } from "../../customer/customers";
import { publishCustomerChange } from "../../customer/platform";
import { CUSTOMER_RECORD_TYPE } from "../../customer/types";
import db from "../../database";
import { customerTable, salesOrderTable } from "../../database/schema";
import { SALES_ORDER_RECORD_TYPE } from "../../sales/types";
import type { OrderLineInput } from "../../sales-order/lines";
import { createOrder } from "../../sales-order/service";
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

// Open sales orders from another system: a row per line, still to ship.
// Each order becomes a draft through the sales order's own create function,
// with the customer's contact, addresses, terms and prices where the file
// leaves them out.

export const SALES_ORDER_IMPORT_COLUMNS = [
  {
    key: "order",
    required: true,
    aliases: ["order_number", "order_no", "sales_order", "so_number"],
  },
  { key: "customer_number", aliases: ["customer_id", "customer_no"] },
  { key: "customer", aliases: ["customer_name", "company"] },
  { key: "customer_po", aliases: ["po", "po_number", "customer_order"] },
  { key: "order_date" },
  { key: "site" },
  { key: "currency" },
  { key: "notes", aliases: ["internal_notes"] },
  { key: "item", aliases: ["item_number", "part_number", "sku"] },
  { key: "description", aliases: ["line_description"] },
  {
    key: "quantity",
    decimal: true,
    required: true,
    aliases: ["qty", "open_quantity", "quantity_open"],
  },
  { key: "unit", aliases: ["uom"] },
  { key: "unit_price", decimal: true, aliases: ["price"] },
  { key: "discount_percent", decimal: true, aliases: ["discount"] },
  { key: "promised_date", aliases: ["due_date", "delivery_date"] },
  { key: "note", aliases: ["line_note"] },
] as const satisfies readonly ImportColumn<string>[];
type Column = (typeof SALES_ORDER_IMPORT_COLUMNS)[number]["key"];

const HEADER_COLUMNS = [
  "customer_number",
  "customer",
  "customer_po",
  "order_date",
  "site",
  "currency",
  "notes",
] as const satisfies readonly Column[];

type Header = {
  customerId: string;
  /** A customer the import makes first, by its missing-name key. */
  newCustomer: string | null;
  customerPo: string | null;
  orderDate: string | null;
  siteId: string | undefined;
  currency: string | undefined;
  internalNotes: string | null;
};
type Lookups = {
  customers: ReturnType<typeof lookupIndex<string>>;
  customerNames: ReturnType<typeof lookupIndex<string>>;
  item: ItemFinder;
  sites: Awaited<ReturnType<typeof loadSiteIndex>>;
  units: Map<string, string>;
};
type Context = OrderContext<Header, OrderLineInput, Lookups>;

function aliveOrders(workspaceId: string) {
  return async (ids: string[]) => {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await db
      .select({ id: salesOrderTable.id, number: salesOrderTable.number })
      .from(salesOrderTable)
      .where(
        and(
          eq(salesOrderTable.workspaceId, workspaceId),
          inArray(salesOrderTable.id, ids),
        ),
      );
    return new Map(rows.map((row) => [row.id, row.number]));
  };
}

async function loadContext(
  workspaceId: string,
  keys: string[],
): Promise<Context> {
  const [customers, item, sites, units, existing] = await Promise.all([
    db
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      })
      .from(customerTable)
      .where(eq(customerTable.workspaceId, workspaceId)),
    loadItemIndex(workspaceId),
    loadSiteIndex(workspaceId),
    loadUnitIndex(workspaceId),
    loadExisting({
      workspaceId,
      recordType: SALES_ORDER_RECORD_TYPE,
      keys,
      alive: aliveOrders(workspaceId),
    }),
  ]);
  const byNumber = lookupIndex<string>();
  const byName = lookupIndex<string>();
  for (const customer of customers) {
    byNumber.add(customer.number, customer.id);
    byName.add(customer.name, customer.id);
  }
  return {
    workspaceId,
    lookups: {
      customers: byNumber,
      customerNames: byName,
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
      let customer: { id: string } | { newKey: string } | null = null;
      if (cells.customer_number) {
        const id = findNamed(
          lookups.customers,
          cells.customer_number,
          "customer_number",
          fail,
        );
        customer = id ? { id } : null;
      } else if (cells.customer) {
        // Only a name can make a new customer: it gets the next number.
        customer = findOrMissing(
          lookups.customerNames,
          cells.customer,
          "customer",
          fail,
          missing,
          "customer",
        );
      } else {
        fail("customer", "required");
      }
      const siteId = cells.site
        ? (findNamed(lookups.sites, cells.site, "site", fail) ?? undefined)
        : undefined;
      const header = {
        customerPo: readText(cells, "customer_po", 100, fail),
        orderDate: readDate(cells, "order_date", fail),
        siteId,
        currency: readCurrency(cells, "currency", attempt),
        internalNotes: readText(cells, "notes", 5_000, fail),
      };
      if (!customer) return null;
      return "id" in customer
        ? { ...header, customerId: customer.id, newCustomer: null }
        : { ...header, customerId: "", newCustomer: customer.newKey };
    },
    readLine: (fail) => {
      const item = cells.item ? lookups.item(cells.item, "item", fail) : null;
      const description = readText(cells, "description", 500, fail);
      if (!cells.item && !description) fail("description", "required");
      let unitId: string | null = null;
      if (cells.unit) {
        unitId = lookups.units.get(token(cells.unit)) ?? null;
        if (!unitId) fail("unit", "not_found", { value: cells.unit });
        // 5 boxes must not become an order for 5 pieces.
        else if (item && unitId !== item.unit.id) {
          fail("unit", "kept_in_other_unit", {
            item: item.label,
            unit: item.unit.code,
            typed: cells.unit,
          });
        }
      }
      const quantity = readQuantity(cells, "quantity", fail);
      const unitPrice = readAmount(cells, "unit_price", fail);
      const discountPercent = readAmount(cells, "discount_percent", fail);
      if (!prices) {
        for (const column of ["unit_price", "discount_percent"] as const) {
          if (cells[column]) fail(column, "price_hidden");
        }
      }
      const promisedDate = readDate(cells, "promised_date", fail);
      const note = readText(cells, "note", 1_000, fail);
      if (!quantity || (cells.item && !item)) return null;
      return {
        kind: "item",
        itemId: item?.id ?? null,
        description: description ?? undefined,
        unitId,
        quantity,
        ...(unitPrice !== null ? { unitPrice } : {}),
        ...(discountPercent !== null ? { discountPercent } : {}),
        promisedDate,
        note,
      };
    },
  });
}

/**
 * Open sales orders from a CSV file, as drafts. The caller has checked
 * sales_order:create and the Sales app; `prices` says whether they may set
 * prices and discounts.
 */
export async function importSalesOrders(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  prices: boolean;
  /** Make customers the file names that don't exist yet. */
  createMissing?: boolean;
  mayCreateCustomers: boolean;
}) {
  const { workspaceId, userId } = input;
  let context: Context | null = null;
  const missing = missingLookups({
    createMissing: input.createMissing ?? false,
    allowed: { customer: input.mayCreateCustomers },
  });
  const made = new Map<string, string>();
  const write = (trial: boolean) =>
    writeOrders({
      workspaceId,
      userId,
      scope: "sales.order_import",
      recordType: SALES_ORDER_RECORD_TYPE,
      groups: context ? groupsToWrite(context.groups) : [],
      alive: aliveOrders(workspaceId),
      trial,
      before: async ({ tx, afterCommit }) => {
        made.clear();
        const names = missing.toCreate("customer");
        if (names.length === 0) return;
        const { currency } = await loadCompanyProfile(tx, workspaceId);
        let lastId = "";
        for (const name of names) {
          const customer = await insertCustomer(tx, {
            workspaceId,
            userId,
            fields: { name, currency },
            source: "import",
          });
          made.set(missing.key("customer", name), customer.id);
          lastId = customer.id;
        }
        afterCommit(() =>
          publishCustomerChange({
            workspaceId,
            recordType: CUSTOMER_RECORD_TYPE,
            recordId: lastId,
          }),
        );
      },
      create: (posting, { header, lines }) => {
        const dates = lines
          .flatMap(({ value }) => value.promisedDate ?? [])
          .sort();
        const { newCustomer, ...fields } = header;
        return createOrder(posting, {
          workspaceId,
          userId,
          ...fields,
          customerId: newCustomer
            ? (made.get(newCustomer) ?? "")
            : fields.customerId,
          promisedDate: dates[0] ?? null,
          lines: lines.map(({ value }) => value),
        });
      },
    });
  const definition: RecordImportDefinition<
    Column,
    OrderRowValue<OrderLineInput>,
    Context
  > = {
    columns: SALES_ORDER_IMPORT_COLUMNS,
    maxRows: MAX_ORDER_IMPORT_ROWS,
    prepare: async () => {
      const { rows } = parseImportTable(
        input.csv,
        SALES_ORDER_IMPORT_COLUMNS,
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
