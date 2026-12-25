import { roundDecimal } from "@margaya/apps";
import { and, asc, eq, sql } from "drizzle-orm";
import { pickListFilters } from "../app-record/export-filters";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  CUSTOMER_STATUSES,
  type CustomerStatus,
  customerContactTable,
  customerSiteTable,
  customerTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { diffFields } from "../record-event";
import {
  type CellProblem,
  type CheckedRow,
  CodedError,
  cellProblem,
  type ImportColumn,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
  thrownProblem,
} from "../record-import";
import { bad, cleanLine } from "../supplier/clean";
import { identityKeys } from "../supplier/names";
import type { CellValue } from "../task-export/encoders/cell";
import { changedAfter } from "../utils/clock";
import {
  type CustomerFields,
  type CustomerInput,
  type CustomerListQuery,
  cleanCustomerFields,
  customerListConditions,
  insertCustomer,
  lockCustomer,
  writeCustomerFields,
} from "./customers";
import {
  ADDRESS_FIELDS,
  type AddressInput,
  cleanAddress,
  cleanContact,
  insertAddress,
  insertContact,
} from "./parts";
import { publishCustomerChange } from "./platform";
import { listCustomersFilters } from "./schema";
import type { CustomerRow } from "./service";
import {
  CUSTOMER_IMPORTED_EVENT,
  CUSTOMER_RECORD_TYPE,
  type CustomerImportedEvent,
  MAX_IMPORT_ROWS,
} from "./types";

// Customers as CSV. The list export and the import share their columns, so
// an exported file imports back unchanged. No column holds a price.
//
// The import never writes over a customer unasked: a match (by number, else
// by name) is left alone unless `existing` is "update", the report names
// every difference before anything is written, a blank cell never clears a
// value, status, contacts and addresses of a customer already there change
// on its page only, and a customer edited after the check is refused.

export const CUSTOMER_CSV_COLUMNS = [
  "number",
  "name",
  "status",
  "type",
  "currency",
  "email",
  "phone",
  "website",
  "payment_terms",
  "payment_days",
  "tax_id",
  "tax_percent",
  "external_ref",
  "notes",
  "contact_name",
  "contact_email",
  "contact_phone",
  "address_name",
  "address_line1",
  "address_line2",
  "city",
  "region",
  "postal_code",
  "country",
] as const;
type Column = (typeof CUSTOMER_CSV_COLUMNS)[number];

export const COLUMNS: readonly ImportColumn<Column>[] = [
  { key: "number", aliases: ["customer_number", "customer_id", "code"] },
  {
    key: "name",
    required: true,
    aliases: ["customer", "customer_name", "company", "company_name"],
  },
  { key: "status" },
  { key: "type", aliases: ["customer_type", "category"] },
  { key: "currency", aliases: ["currency_code"] },
  { key: "email", aliases: ["email_address"] },
  { key: "phone", aliases: ["telephone", "phone_number"] },
  { key: "website", aliases: ["web", "url"] },
  { key: "payment_terms", aliases: ["terms"] },
  { key: "payment_days", aliases: ["due_days"] },
  { key: "tax_id", aliases: ["vat", "vat_number", "tax_number", "gstin"] },
  { key: "tax_percent", decimal: true, aliases: ["tax_rate", "vat_rate"] },
  { key: "external_ref", aliases: ["external_id", "external_reference"] },
  { key: "notes", aliases: ["comment", "comments"] },
  { key: "contact_name", aliases: ["contact", "contact_person"] },
  { key: "contact_email" },
  { key: "contact_phone" },
  { key: "address_name", aliases: ["location"] },
  { key: "address_line1", aliases: ["address", "street", "address_1"] },
  { key: "address_line2", aliases: ["address_2"] },
  { key: "city", aliases: ["town"] },
  { key: "region", aliases: ["state", "province", "county"] },
  { key: "postal_code", aliases: ["zip", "zip_code", "postcode"] },
  { key: "country" },
];

/** CSV column to customer field, for the plain fields. */
const FIELDS = {
  name: "name",
  type: "type",
  currency: "currency",
  email: "email",
  phone: "phone",
  website: "website",
  payment_terms: "paymentTerms",
  tax_id: "taxId",
  tax_percent: "taxPercent",
  external_ref: "externalRef",
  notes: "notes",
} as const satisfies Partial<Record<Column, keyof CustomerInput>>;

const CONTACT_COLUMNS = {
  contact_name: "name",
  contact_email: "email",
  contact_phone: "phone",
} as const satisfies Partial<Record<Column, string>>;

const ADDRESS_COLUMNS = {
  address_name: "name",
  address_line1: "line1",
  address_line2: "line2",
  city: "city",
  region: "region",
  postal_code: "postalCode",
  country: "country",
} as const satisfies Partial<Record<Column, keyof AddressInput>>;

const DEFAULT_ADDRESS_NAME = "Main address";
/** Customers listed as changed or similar; the counts cover the rest. */
const MAX_LISTED = 200;

type ContactPart = { name: string; email: string | null; phone: string | null };
type AddressPart = Partial<AddressInput> & { name: string };
type Existing = CustomerRow & {
  contact: ContactPart | null;
  address: AddressPart | null;
};

type Context = {
  workspaceId: string;
  currency: string;
  byNumber: Map<string, Existing>;
  byName: Map<string, Existing>;
  byIdentity: Map<string, Existing>;
  namesInFile: Set<string>;
};

type Row = {
  number: string | null;
  fields: CustomerFields;
  status: CustomerStatus;
  contact: ContactPart | null;
  address: AddressPart | null;
  existing: Existing | null;
};

export type ImportMode = "skip" | "update";
export type CustomerImportReport = RecordImportReport & {
  existing: ImportMode;
  /** Send back with the import, so later edits are noticed. */
  checkedAt: string;
  differences: { number: string; name: string; fields: string[] }[];
  similar: { name: string; number: string; existingName: string }[];
};
type Extra = Pick<
  CustomerImportReport,
  "existing" | "checkedAt" | "differences" | "similar"
>;

const token = (raw: string) => raw.replace(/\s+/g, " ").trim().toLowerCase();

const withMainParts = (workspaceId: string, query: CustomerListQuery) =>
  db
    .select({
      customer: customerTable,
      contact: customerContactTable,
      address: customerSiteTable,
    })
    .from(customerTable)
    .leftJoin(
      customerContactTable,
      and(
        eq(customerContactTable.customerId, customerTable.id),
        eq(customerContactTable.isPrimary, true),
      ),
    )
    .leftJoin(
      customerSiteTable,
      and(
        eq(customerSiteTable.customerId, customerTable.id),
        eq(customerSiteTable.isShipTo, true),
      ),
    )
    .where(and(...customerListConditions(workspaceId, query)))
    .orderBy(asc(sql`lower(${customerTable.name})`), asc(customerTable.id));

async function loadContext(workspaceId: string): Promise<Context> {
  const [profile, rows] = await Promise.all([
    loadCompanyProfile(db, workspaceId),
    withMainParts(workspaceId, {}),
  ]);
  const customers: Existing[] = rows.map(({ customer, contact, address }) => ({
    ...customer,
    contact,
    address,
  }));
  const byIdentity = new Map<string, Existing>();
  for (const customer of customers) {
    for (const key of identityKeys(customer)) {
      if (!byIdentity.has(key)) byIdentity.set(key, customer);
    }
  }
  return {
    workspaceId,
    currency: profile.currency,
    byNumber: new Map(customers.map((row) => [token(row.number), row])),
    byName: new Map(customers.map((row) => [token(row.name), row])),
    byIdentity,
    namesInFile: new Set(),
  };
}

/** The values a row gives, cleaned, with every problem by column. */
function readCells(cells: Record<Column, string>) {
  const problems: CellProblem[] = [];
  const attempt = <T>(column: string, run: () => T): T | undefined => {
    try {
      return run();
    } catch (error) {
      problems.push(thrownProblem(column, error));
      return undefined;
    }
  };
  const read = <T extends object>(
    columns: Record<string, string>,
    clean: (input: Record<string, string>) => T,
  ): T => {
    const out = {} as T;
    for (const [column, field] of Object.entries(columns)) {
      const raw = cells[column as Column];
      if (!raw) continue;
      Object.assign(
        out,
        attempt(column, () => clean({ [field]: raw })),
      );
    }
    return out;
  };
  const fields = read(FIELDS, cleanCustomerFields);
  if (cells.payment_days) {
    const days = Number(cells.payment_days);
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      problems.push(
        cellProblem("payment_days", "whole_number", { min: 0, max: 365 }),
      );
    } else fields.paymentDays = days;
  }
  return {
    fields,
    contact: read(CONTACT_COLUMNS, cleanContact),
    address: read(ADDRESS_COLUMNS, cleanAddress),
    problems,
  };
}

const isStatus = (value: string): value is CustomerStatus =>
  (CUSTOMER_STATUSES as readonly string[]).includes(value);

/** Whether a given part says something else than what is stored. */
const partDiffers = (
  given: Record<string, unknown>,
  stored: Record<string, unknown> | null,
) =>
  Object.entries(given).some(
    ([key, value]) => (value ?? null) !== (stored?.[key] ?? null),
  );

function checkNewRow(
  cells: Record<Column, string>,
  context: Context,
  report: Extra,
) {
  const { fields, contact, address, problems } = readCells(cells);
  const status = cells.status
    ? token(cells.status).replace(/[\s-]+/g, "_")
    : "active";
  if (!isStatus(status)) {
    problems.push(
      cellProblem("status", "one_of", {
        options: CUSTOMER_STATUSES.join(", "),
      }),
    );
  }
  if (!contact.name && Object.keys(contact).length > 0) {
    problems.push(cellProblem("contact_name", "contact_name_missing"));
  }
  if (!fields.name && !problems.some(({ column }) => column === "name")) {
    problems.push(cellProblem("name", "required"));
  }
  if (problems.length > 0 || !fields.name || !isStatus(status)) {
    return { ok: false as const, problems };
  }
  const { name } = fields;
  const similar = identityKeys({ ...fields, name })
    .map((key) => context.byIdentity.get(key))
    .find(Boolean);
  if (similar && report.similar.length < MAX_LISTED) {
    report.similar.push({
      name,
      number: similar.number,
      existingName: similar.name,
    });
  }
  const value: Row = {
    number: cells.number ? cleanLine(cells.number, "number", 60) : null,
    fields,
    status,
    contact: contact.name
      ? {
          name: contact.name,
          email: contact.email ?? null,
          phone: contact.phone ?? null,
        }
      : null,
    address:
      Object.keys(address).length > 0
        ? { ...address, name: address.name ?? DEFAULT_ADDRESS_NAME }
        : null,
    existing: null,
  };
  return { ok: true as const, action: "create" as const, value };
}

function checkExistingRow(
  cells: Record<Column, string>,
  existing: Existing,
  report: Extra,
) {
  const { fields, contact, address, problems } = readCells(cells);
  // Left alone, so its cells need not be valid either.
  if (report.existing === "skip") problems.length = 0;
  const current = {
    ...existing,
    taxPercent: roundDecimal(existing.taxPercent, 3),
  };
  const fieldNames = Object.keys(
    diffFields(current, { ...current, ...fields }, Object.keys(fields)),
  );
  const statusDiffers =
    cells.status !== "" &&
    token(cells.status).replace(/[\s-]+/g, "_") !== existing.status;
  const contactDiffers = partDiffers(contact, existing.contact);
  const addressDiffers = partDiffers(address, existing.address);
  const differs = [
    ...fieldNames,
    ...(statusDiffers ? ["status"] : []),
    ...(contactDiffers ? ["contact"] : []),
    ...(addressDiffers ? ["address"] : []),
  ];
  if (differs.length > 0 && report.differences.length < MAX_LISTED) {
    report.differences.push({
      number: existing.number,
      name: existing.name,
      fields: differs,
    });
  }
  const value: Row = {
    number: existing.number,
    fields,
    status: existing.status,
    contact: null,
    address: null,
    existing,
  };
  if (report.existing === "skip") {
    return { ok: true as const, action: "skip" as const, value };
  }
  const refuse = (column: Column) =>
    problems.push(
      cellProblem(column, "differs_change_on_page", {
        number: existing.number,
      }),
    );
  if (statusDiffers) refuse("status");
  if (contactDiffers) refuse("contact_name");
  if (addressDiffers) refuse("address_line1");
  if (problems.length > 0) return { ok: false as const, problems };
  return {
    ok: true as const,
    action: fieldNames.length > 0 ? ("update" as const) : ("skip" as const),
    value,
  };
}

function definition(
  userId: string,
  report: Extra,
  checkedAt: Date,
): RecordImportDefinition<Column, Row, Context> {
  return {
    columns: COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    rowKey: (cells) =>
      cells.number ? `number:${cells.number}` : `name:${cells.name}`,
    prepare: loadContext,
    check: (cells, context) => {
      const byNumber = cells.number
        ? context.byNumber.get(token(cells.number))
        : undefined;
      const byName = cells.name
        ? context.byName.get(token(cells.name))
        : undefined;
      const one = (problem: CellProblem) => ({
        ok: false as const,
        problems: [problem],
      });
      if (cells.number && byName && byName !== byNumber) {
        return one(
          cellProblem("number", "name_has_other_number", {
            number: byName.number,
            typed: cells.number,
          }),
        );
      }
      const name = token(cells.name || (byNumber?.name ?? ""));
      if (name && context.namesInFile.has(name)) {
        return one(cellProblem("name", "name_twice"));
      }
      if (name) context.namesInFile.add(name);
      const existing = byNumber ?? byName;
      return existing
        ? checkExistingRow(cells, existing, report)
        : checkNewRow(cells, context, report);
    },
    commit: (rows, context) => commitRows({ rows, context, userId, checkedAt }),
  };
}

async function commitRows(input: {
  rows: CheckedRow<Row>[];
  context: Context;
  userId: string;
  checkedAt: Date;
}) {
  const { context, userId } = input;
  const { workspaceId } = context;
  // Typed numbers first, so the next free number is after all of them.
  const creates = input.rows
    .filter(({ action }) => action === "create")
    .sort((a, b) => Number(!a.value.number) - Number(!b.value.number));
  // Rows are locked in one order, so two imports can't block each other.
  const updates = input.rows
    .flatMap(({ action, value }) =>
      action === "update" && value.existing
        ? [{ id: value.existing.id, fields: value.fields }]
        : [],
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const isChanged = await changedAfter(input.checkedAt);
  let updated = 0;
  let lastId = "";
  await db.transaction(async (tx) => {
    for (const { id, fields } of updates) {
      const customer = await lockCustomer(tx, workspaceId, id);
      if (isChanged(customer)) {
        throw new CodedError(
          "changed_since_check",
          { name: `${customer.number} ${customer.name}` },
          undefined,
          409,
        );
      }
      const changed = await writeCustomerFields(tx, {
        customer,
        userId,
        fields,
        history: { source: "import" },
        duplicatesChecked: true,
      });
      if (changed.length > 0) updated += 1;
      lastId = id;
    }
    for (const { value } of creates) {
      const { fields } = value;
      const customer = await insertCustomer(tx, {
        workspaceId,
        userId,
        number: value.number,
        fields: {
          ...fields,
          name: fields.name ?? bad("name: required"),
          currency: fields.currency ?? context.currency,
        },
        status: value.status,
        source: "import",
      });
      if (value.contact) await insertContact(tx, customer, value.contact);
      if (value.address) await insertAddress(tx, customer, value.address);
      lastId = customer.id;
    }
  });
  if (lastId) {
    // One hint for the whole file: open lists refetch once.
    await publishCustomerChange({
      workspaceId,
      recordType: CUSTOMER_RECORD_TYPE,
      recordId: lastId,
    });
    await publishEvent(CUSTOMER_IMPORTED_EVENT, {
      workspaceId,
      userId,
      created: creates.length,
      updated,
    } satisfies CustomerImportedEvent);
  }
  return { created: creates.length, updated };
}

export async function importCustomers(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  existing?: ImportMode;
  checkedAt?: string;
}): Promise<CustomerImportReport> {
  const now = new Date();
  const asked = input.checkedAt ? new Date(input.checkedAt) : now;
  const extra: Extra = {
    existing: input.existing ?? "skip",
    checkedAt: now.toISOString(),
    differences: [],
    similar: [],
  };
  const report = await runRecordImport(
    // A time ahead of the clock would switch the check off.
    definition(input.userId, extra, asked < now ? asked : now),
    input,
  );
  return { ...report, ...extra };
}

/** The customer list as rows, with the list's own filters. No prices. */
export async function exportCustomerRows(
  workspaceId: string,
  query: Record<string, string>,
  limit: number,
): Promise<CellValue[][]> {
  const filters: CustomerListQuery = pickListFilters(
    listCustomersFilters,
    query,
  );
  const rows = await withMainParts(workspaceId, filters).limit(limit);
  return rows.map(({ customer, contact, address }) => [
    customer.number,
    customer.name,
    customer.status,
    customer.type,
    customer.currency,
    customer.email,
    customer.phone,
    customer.website,
    customer.paymentTerms,
    customer.paymentDays,
    customer.taxId,
    roundDecimal(customer.taxPercent, 3),
    customer.externalRef,
    customer.notes,
    contact?.name ?? null,
    contact?.email ?? null,
    contact?.phone ?? null,
    address?.name ?? null,
    ...ADDRESS_FIELDS.map((field) => address?.[field] ?? null),
  ]);
}
