import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { pickListFilters } from "../app-record/export-filters";
import db from "../database";
import {
  customerSiteTable,
  customerTable,
  itemTable,
  serviceUnitTable,
} from "../database/schema";
import { stockItemLabel } from "../inventory/catalog";
import { isCalendarDay } from "../lot/rules";
import {
  type CellProblem,
  cellProblem,
  type ImportCode,
  type ImportColumn,
  ImportRowError,
  type ImportValues,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
} from "../record-import";
import { SERVICE_UNIT_RECORD_TYPE } from "../service/types";
import type { CellValue } from "../task-export/encoders/cell";
import { withSafePosting } from "../utils/posting";
import { type UnitFilters, unitsToExport } from "./queries";
import { listUnitsFilters } from "./schema";
import { announceUnits } from "./service";
import {
  MAX_IMPORT_ROWS,
  MAX_SERIAL,
  MAX_UNIT_NAME,
  MAX_UNIT_NOTES,
} from "./types";
import { insertUnit, type UnitFields } from "./units";

// Units as CSV. The export and the import share their columns, so an
// exported file imports back. The import only adds: a unit that is there
// already (its item and serial number, else its customer, name and serial
// number) is left as it is, and the report counts it.

export const UNIT_CSV_COLUMNS = [
  "serial_number",
  "name",
  "item",
  "customer_number",
  "customer",
  "address",
  "status",
  "shipped_on",
  "labour_warranty_ends",
  "parts_warranty_ends",
  "notes",
] as const;
// "status" is in the export only: an imported unit is in service.
type Column = Exclude<(typeof UNIT_CSV_COLUMNS)[number], "status">;

export const COLUMNS: readonly ImportColumn<Column>[] = [
  { key: "serial_number", aliases: ["serial", "serial_no", "sn"] },
  { key: "name", aliases: ["product", "description"] },
  { key: "item", aliases: ["item_number", "part_number", "sku"] },
  { key: "customer_number", aliases: ["customer_id"] },
  { key: "customer", aliases: ["customer_name", "company"] },
  { key: "address", aliases: ["site", "location"] },
  { key: "shipped_on", aliases: ["shipped", "ship_date", "sold_on"] },
  {
    key: "labour_warranty_ends",
    aliases: ["labor_warranty_ends", "warranty_ends"],
  },
  { key: "parts_warranty_ends" },
  { key: "notes", aliases: ["comment", "comments"] },
];

const DATE_COLUMNS = [
  ["shipped_on", "shippedOn"],
  ["labour_warranty_ends", "labourWarrantyEnds"],
  ["parts_warranty_ends", "partsWarrantyEnds"],
] as const;

const token = (raw: string) => raw.trim().toLowerCase();

type Item = { id: string; name: string };
type Customer = { id: string; name: string; sites: Map<string, string> };
type Context = {
  byNumber: Map<string, Customer>;
  byName: Map<string, Customer>;
  items: Map<string, Item>;
  /** Units there are: by item and serial, else customer, name and serial. */
  known: Set<string>;
};
type Row = { customerId: string; name: string | null; fields: UnitFields };

const keyOf = (unit: {
  itemId: string | null;
  customerId: string;
  name: string;
  serialNumber: string | null;
}) =>
  unit.itemId && unit.serialNumber
    ? `${unit.itemId}\n${token(unit.serialNumber)}`
    : `${unit.customerId}\n${token(unit.name)}\n${token(unit.serialNumber ?? "")}`;

async function loadContext(workspaceId: string): Promise<Context> {
  const [customers, sites, itemRows, units] = await Promise.all([
    db
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      })
      .from(customerTable)
      .where(eq(customerTable.workspaceId, workspaceId)),
    db
      .select({
        id: customerSiteTable.id,
        customerId: customerSiteTable.customerId,
        name: customerSiteTable.name,
      })
      .from(customerSiteTable)
      .where(eq(customerSiteTable.workspaceId, workspaceId)),
    db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        current: itemTable.isCurrentRevision,
      })
      .from(itemTable)
      .where(eq(itemTable.workspaceId, workspaceId)),
    db
      .select({
        itemId: serviceUnitTable.itemId,
        customerId: serviceUnitTable.customerId,
        name: serviceUnitTable.name,
        serialNumber: serviceUnitTable.serialNumber,
      })
      .from(serviceUnitTable)
      .where(eq(serviceUnitTable.workspaceId, workspaceId)),
  ]);
  const context: Context = {
    byNumber: new Map(),
    byName: new Map(),
    items: new Map(),
    known: new Set(units.map(keyOf)),
  };
  const byId = new Map<string, Customer>();
  for (const { id, number, name } of customers) {
    const customer: Customer = { id, name, sites: new Map() };
    byId.set(id, customer);
    context.byNumber.set(token(number), customer);
    context.byName.set(token(name), customer);
  }
  for (const site of sites) {
    byId.get(site.customerId)?.sites.set(token(site.name), site.id);
  }
  for (const item of itemRows) {
    const row = { id: item.id, name: item.name };
    // "P-100 B" is that revision, "P-100" the current one.
    if (item.revision) context.items.set(token(stockItemLabel(item)), row);
    if (item.current || !context.items.has(token(item.number))) {
      context.items.set(token(item.number), row);
    }
  }
  return context;
}

function checkRow(cells: Record<Column, string>, context: Context) {
  const problems: CellProblem[] = [];
  const refuse = (column: Column, code: ImportCode, values?: ImportValues) =>
    problems.push(cellProblem(column, code, values));
  const customer = cells.customer_number
    ? context.byNumber.get(token(cells.customer_number))
    : context.byName.get(token(cells.customer));
  if (!customer) {
    const value = cells.customer_number || cells.customer;
    const column = cells.customer_number ? "customer_number" : "customer";
    if (value) refuse(column, "not_found", { value });
    else refuse(column, "required");
  }
  const item = cells.item ? context.items.get(token(cells.item)) : null;
  if (item === undefined) refuse("item", "not_found", { value: cells.item });
  const siteId = cells.address
    ? customer?.sites.get(token(cells.address))
    : null;
  if (customer && siteId === undefined) {
    refuse("address", "address_unknown", {
      customer: customer.name,
      value: cells.address,
    });
  }
  for (const [column, max] of [
    ["serial_number", MAX_SERIAL],
    ["name", MAX_UNIT_NAME],
    ["notes", MAX_UNIT_NOTES],
  ] as const) {
    if (cells[column].length > max) {
      refuse(column, "too_long", { max });
    }
  }
  const fields: UnitFields = {
    itemId: item?.id ?? null,
    serialNumber: cells.serial_number || null,
    customerSiteId: siteId ?? null,
    notes: cells.notes || null,
  };
  for (const [column, field] of DATE_COLUMNS) {
    const value = cells[column];
    if (!value) continue;
    if (!isCalendarDay(value)) refuse(column, "not_date");
    else if (fields.shippedOn && value < fields.shippedOn) {
      refuse(column, "warranty_before_shipping");
    } else fields[field] = value;
  }
  const name = cells.name || item?.name || cells.serial_number;
  if (!name) refuse("name", "unit_name_missing");
  if (problems.length > 0 || !customer) return { ok: false as const, problems };
  const key = keyOf({
    itemId: item?.id ?? null,
    customerId: customer.id,
    name,
    serialNumber: cells.serial_number || null,
  });
  // Also finds a unit the file names twice.
  const exists = context.known.has(key);
  context.known.add(key);
  return {
    ok: true as const,
    action: exists ? ("skip" as const) : ("create" as const),
    value: { customerId: customer.id, name, fields },
  };
}

export function importUnits(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
}): Promise<RecordImportReport> {
  const { workspaceId, userId } = input;
  const definition: RecordImportDefinition<Column, Row, Context> = {
    columns: COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    prepare: loadContext,
    check: checkRow,
    commit: async (rows) => {
      const { result } = await withSafePosting(
        {
          workspaceId,
          userId,
          scope: "service.unit_import",
          recordType: SERVICE_UNIT_RECORD_TYPE,
          recordId: "new",
          lock: async () => ({}),
        },
        async (_row, context) => {
          const ids: string[] = [];
          for (const { line, value } of rows) {
            try {
              const unit = await insertUnit(context, {
                workspaceId,
                userId,
                source: "import",
                ...value,
              });
              ids.push(unit.id);
            } catch (error) {
              if (!(error instanceof HTTPException)) throw error;
              throw new ImportRowError(line, error);
            }
          }
          announceUnits(context, workspaceId, ids);
          return ids.length;
        },
      );
      return { created: result, updated: 0 };
    },
  };
  return runRecordImport(definition, input);
}

/** The unit list as rows, with the list's own filters. */
export async function exportUnitRows(
  workspaceId: string,
  query: Record<string, string>,
  limit: number,
): Promise<CellValue[][]> {
  const filters: UnitFilters = pickListFilters(listUnitsFilters, query);
  const units = await unitsToExport(workspaceId, filters, limit);
  return units.map((unit) => [
    unit.serialNumber,
    unit.name,
    unit.item ? stockItemLabel(unit.item) : null,
    unit.customer.number,
    unit.customer.name,
    unit.site?.name ?? null,
    unit.status,
    unit.shippedOn,
    unit.labourWarrantyEnds,
    unit.partsWarrantyEnds,
    unit.notes,
  ]);
}
