import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { pickListFilters } from "../app-record/export-filters";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  supplierContactTable,
  supplierLocationTable,
  supplierTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { diffFields } from "../record-event";
import {
  type CheckedRow,
  type ImportColumn,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
} from "../record-import";
import type { CellValue } from "../task-export/encoders/cell";
import { bad, cleanLine } from "./clean";
import {
  ADDRESS_FIELDS,
  cleanContact,
  cleanLocation,
  type LocationInput,
} from "./contacts";
import type { SupplierRow } from "./lookup";
import { identityKeys } from "./names";
import { listSuppliersFilters } from "./schema";
import { loadPurchasingSettings } from "./settings";
import {
  APPROVED_FIELDS,
  cleanSupplierFields,
  insertSupplier,
  lockSupplier,
  type SupplierFields,
  type SupplierInput,
  type SupplierListQuery,
  supplierListConditions,
  writeSupplierFields,
} from "./suppliers";
import { MAX_IMPORT_ROWS, MAX_LEAD_TIME_DAYS } from "./types";

// Suppliers as CSV. The list export and the import share their columns, so
// an exported file imports back unchanged. No column holds a price.
//
// The import never writes over a supplier unasked:
// - A supplier is matched by its number, else by its name. By default a
//   match is left alone ("skip"); `existing: "update"` changes it.
// - The report names every supplier that differs and the fields that would
//   change, in both modes, before anything is written.
// - A blank cell never clears a value.
// - Name and tax ID of an approved supplier, its status, contacts and
//   addresses are not changed here: the supplier's page asks about those.
// - A supplier edited after the check the person saw is refused.

export const SUPPLIER_CSV_COLUMNS = [
  "number",
  "name",
  "status",
  "approved",
  "stage",
  "currency",
  "email",
  "phone",
  "website",
  "payment_terms",
  "lead_time_days",
  "account_number",
  "tax_id",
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
// "approved" is in the export only: a file can't approve a supplier.
type Column = Exclude<(typeof SUPPLIER_CSV_COLUMNS)[number], "approved">;

const COLUMNS: readonly ImportColumn<Column>[] = [
  { key: "number", aliases: ["supplier_number", "supplier_id", "code"] },
  {
    key: "name",
    required: true,
    aliases: ["supplier", "supplier_name", "company", "company_name"],
  },
  { key: "status" },
  { key: "stage", aliases: ["supplier_stage"] },
  { key: "currency", aliases: ["currency_code"] },
  { key: "email", aliases: ["email_address"] },
  { key: "phone", aliases: ["telephone", "phone_number"] },
  { key: "website", aliases: ["web", "url"] },
  { key: "payment_terms", aliases: ["terms"] },
  { key: "lead_time_days", aliases: ["lead_time"] },
  { key: "account_number", aliases: ["our_account", "account"] },
  { key: "tax_id", aliases: ["vat", "vat_number", "tax_number", "gstin"] },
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

/** CSV column to supplier field, for the plain fields. */
const FIELDS = {
  name: "name",
  stage: "stage",
  currency: "currency",
  email: "email",
  phone: "phone",
  website: "website",
  payment_terms: "paymentTerms",
  account_number: "accountNumber",
  tax_id: "taxId",
  external_ref: "externalRef",
  notes: "notes",
} as const satisfies Partial<Record<Column, keyof SupplierInput>>;
type FieldColumn = keyof typeof FIELDS;

const CONTACT_COLUMNS = {
  contact_name: "name",
  contact_email: "email",
  contact_phone: "phone",
} as const satisfies Partial<Record<Column, string>>;

const ADDRESS_COLUMNS = {
  address_name: "name",
  address_line1: "addressLine1",
  address_line2: "addressLine2",
  city: "city",
  region: "region",
  postal_code: "postalCode",
  country: "country",
} as const satisfies Partial<Record<Column, keyof LocationInput>>;

const DEFAULT_ADDRESS_NAME = "Main address";
/** Suppliers listed as changed or similar; the counts cover the rest. */
const MAX_LISTED = 200;

type ContactPart = { name: string; email: string | null; phone: string | null };
type AddressPart = Partial<Omit<LocationInput, "isDefault">> & { name: string };

type Existing = SupplierRow & {
  contact: ContactPart | null;
  address: AddressPart | null;
};

type Context = {
  workspaceId: string;
  stages: string[];
  currency: string;
  byNumber: Map<string, Existing>;
  byName: Map<string, Existing>;
  /** Identity key to the suppliers that have it, for the similar check. */
  byIdentity: Map<string, Existing[]>;
  /** Names the file itself gives out, lower case, to the row's label. */
  namesInFile: Map<string, string>;
};

type Row = {
  number: string | null;
  fields: SupplierFields;
  status: "active" | "inactive";
  contact: ContactPart | null;
  address: AddressPart | null;
  existing: Existing | null;
};

export type ImportMode = "skip" | "update";
export type SupplierImportReport = RecordImportReport & {
  existing: ImportMode;
  /** Send back with the import, so later edits are noticed. */
  checkedAt: string;
  /** Suppliers the file differs from, and how. */
  differences: { number: string; name: string; fields: string[] }[];
  /** New rows that look like a supplier already there. */
  similar: { name: string; number: string; existingName: string }[];
};

const token = (raw: string) => raw.trim().toLowerCase();

async function loadContext(workspaceId: string): Promise<Context> {
  const [settings, profile, rows] = await Promise.all([
    loadPurchasingSettings(db, workspaceId),
    loadCompanyProfile(db, workspaceId),
    db
      .select({
        supplier: supplierTable,
        contact: supplierContactTable,
        address: supplierLocationTable,
      })
      .from(supplierTable)
      .leftJoin(
        supplierContactTable,
        and(
          eq(supplierContactTable.supplierId, supplierTable.id),
          eq(supplierContactTable.isDefault, true),
        ),
      )
      .leftJoin(
        supplierLocationTable,
        and(
          eq(supplierLocationTable.supplierId, supplierTable.id),
          eq(supplierLocationTable.isDefault, true),
        ),
      )
      .where(eq(supplierTable.workspaceId, workspaceId)),
  ]);
  const suppliers: Existing[] = rows.map(({ supplier, contact, address }) => ({
    ...supplier,
    contact,
    address,
  }));
  const byIdentity = new Map<string, Existing[]>();
  for (const supplier of suppliers) {
    for (const key of identityKeys(supplier)) {
      byIdentity.set(key, [...(byIdentity.get(key) ?? []), supplier]);
    }
  }
  return {
    workspaceId,
    stages: settings.supplierStages,
    currency: profile.currency,
    byNumber: new Map(suppliers.map((row) => [token(row.number), row])),
    byName: new Map(suppliers.map((row) => [token(row.name), row])),
    byIdentity,
    namesInFile: new Map(),
  };
}

type Problem = { column: string | null; message: string };

/** The values a row gives, cleaned, with every problem by column. */
function readCells(
  cells: Record<Column, string>,
  context: Context,
  existing: Existing | null,
) {
  const problems: Problem[] = [];
  const attempt = <T>(column: Column, run: () => T): T | undefined => {
    try {
      return run();
    } catch (error) {
      problems.push({
        column,
        message: error instanceof HTTPException ? error.message : "Not valid",
      });
      return undefined;
    }
  };
  const fields: SupplierFields = {};
  for (const column of Object.keys(FIELDS) as FieldColumn[]) {
    if (!cells[column]) continue;
    const field = FIELDS[column];
    const cleaned = attempt(column, () =>
      cleanSupplierFields(
        { [field]: cells[column] },
        context.stages,
        existing?.stage ?? null,
      ),
    );
    if (cleaned) Object.assign(fields, cleaned);
  }
  if (cells.lead_time_days) {
    const days = Number(cells.lead_time_days);
    if (!Number.isInteger(days) || days < 0 || days > MAX_LEAD_TIME_DAYS) {
      problems.push({
        column: "lead_time_days",
        message: `A whole number of days from 0 to ${MAX_LEAD_TIME_DAYS}`,
      });
    } else fields.leadTimeDays = days;
  }

  const contact: Partial<ContactPart> = {};
  for (const [column, field] of Object.entries(CONTACT_COLUMNS)) {
    const raw = cells[column as Column];
    if (!raw) continue;
    const cleaned = attempt(column as Column, () =>
      cleanContact({ [field]: raw }),
    );
    if (cleaned) Object.assign(contact, cleaned);
  }
  const address: Partial<AddressPart> = {};
  for (const [column, field] of Object.entries(ADDRESS_COLUMNS)) {
    const raw = cells[column as Column];
    if (!raw) continue;
    const cleaned = attempt(column as Column, () =>
      cleanLocation({ [field]: raw }),
    );
    if (cleaned) Object.assign(address, cleaned);
  }
  return { fields, contact, address, problems };
}

/** Whether a given part says something else than what is stored. */
function partDiffers(
  given: Record<string, unknown>,
  stored: Record<string, unknown> | null,
) {
  return Object.entries(given).some(
    ([key, value]) => (value ?? null) !== (stored?.[key] ?? null),
  );
}

function checkNewRow(
  cells: Record<Column, string>,
  context: Context,
  read: ReturnType<typeof readCells>,
  report: SupplierImportReport,
) {
  const { fields, contact, address, problems } = read;
  const status = cells.status ? token(cells.status) : "active";
  if (status !== "active" && status !== "inactive") {
    problems.push({
      column: "status",
      message:
        "A new supplier is active or inactive; approval happens on its page",
    });
  }
  if (!fields.name && !problems.some(({ column }) => column === "name")) {
    problems.push({ column: "name", message: "name: required" });
  }
  if (!contact.name && Object.keys(contact).length > 0) {
    problems.push({
      column: "contact_name",
      message: "The contact needs a name",
    });
  }
  if (problems.length > 0 || !fields.name) {
    return { ok: false as const, problems };
  }
  const { name } = fields;
  const look = identityKeys({
    name,
    website: fields.website,
    email: fields.email,
    taxId: fields.taxId,
  }).flatMap((key) => context.byIdentity.get(key) ?? []);
  const [similar] = look;
  if (similar && report.similar.length < MAX_LISTED) {
    report.similar.push({
      name,
      number: similar.number,
      existingName: similar.name,
    });
  }
  return {
    ok: true as const,
    action: "create" as const,
    value: {
      number: cells.number ? cleanSupplierNumber(cells.number) : null,
      fields,
      status: status as "active" | "inactive",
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
    },
  };
}

function checkExistingRow(
  cells: Record<Column, string>,
  read: ReturnType<typeof readCells>,
  existing: Existing,
  report: SupplierImportReport,
) {
  const { fields, contact, address, problems } = read;
  const changes = diffFields(
    existing,
    { ...existing, ...fields },
    Object.keys(fields),
  );
  const fieldNames = Object.keys(changes);
  const contactDiffers = partDiffers(contact, existing.contact);
  const addressDiffers = partDiffers(address, existing.address);
  const statusDiffers =
    cells.status !== "" && token(cells.status) !== existing.status;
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
    status: "active",
    contact: null,
    address: null,
    existing,
  };
  if (report.existing === "skip") {
    return { ok: true as const, action: "skip" as const, value };
  }
  const refuse = (column: Column, message: string) =>
    problems.push({ column, message });
  if (statusDiffers) {
    refuse(
      "status",
      `${existing.number} is ${existing.status}; change the status on the supplier's page`,
    );
  }
  if (contactDiffers) {
    refuse(
      "contact_name",
      `${existing.number} has another main contact; change contacts on the supplier's page`,
    );
  }
  if (addressDiffers) {
    refuse(
      "address_line1",
      `${existing.number} has another main address; change addresses on the supplier's page`,
    );
  }
  if (existing.approvedAt || existing.status === "pending") {
    for (const field of APPROVED_FIELDS) {
      if (!(field in changes)) continue;
      refuse(
        field === "name" ? "name" : "tax_id",
        existing.approvedAt
          ? `${existing.number} is approved; changing its name or tax ID removes the approval, so do it on the supplier's page`
          : `${existing.number} is waiting for approval; its name and tax ID can't change now`,
      );
    }
  }
  if (problems.length > 0) return { ok: false as const, problems };
  return {
    ok: true as const,
    action: fieldNames.length > 0 ? ("update" as const) : ("skip" as const),
    value,
  };
}

const cleanSupplierNumber = (raw: string) => cleanLine(raw, "number", 60);

function definition(input: {
  userId: string;
  report: SupplierImportReport;
  /** What the person saw: the dry run's time, else this run's. */
  checkedAt: Date;
}): RecordImportDefinition<Column, Row, Context> {
  const { userId, report, checkedAt } = input;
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
        ? context.byName.get(token(cells.name.replace(/\s+/g, " ")))
        : undefined;
      if (cells.number && byName && byName !== byNumber) {
        return {
          ok: false,
          problems: [
            {
              column: "number",
              message: `${byName.number} has this name; the number in the file is ${cells.number}`,
            },
          ],
        };
      }
      const existing = byNumber ?? byName ?? null;
      const name = token((cells.name || existing?.name) ?? "");
      const label = cells.number || cells.name;
      const other = name ? context.namesInFile.get(name) : undefined;
      if (other) {
        return {
          ok: false,
          problems: [
            { column: "name", message: "The file has this name twice" },
          ],
        };
      }
      if (name) context.namesInFile.set(name, label);
      const read = readCells(cells, context, existing);
      if (existing && report.existing === "skip") {
        // Left alone, so its cells need not be valid either.
        read.problems.length = 0;
      }
      return existing
        ? checkExistingRow(cells, read, existing, report)
        : checkNewRow(cells, context, read, report);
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
    .filter(({ action }) => action === "update")
    .sort((a, b) =>
      (a.value.existing?.id ?? "").localeCompare(b.value.existing?.id ?? ""),
    );
  let updated = 0;
  await db.transaction(async (tx) => {
    for (const { value } of updates) {
      if (!value.existing) continue;
      const supplier = await lockSupplier(tx, workspaceId, value.existing.id);
      if (supplier.updatedAt > input.checkedAt) {
        throw new HTTPException(409, {
          message: `${supplier.number} ${supplier.name} was changed after the file was checked. Check the file again.`,
        });
      }
      const changed = await writeSupplierFields(tx, {
        supplier,
        userId,
        fields: value.fields,
        history: { imported: true },
        duplicatesChecked: true,
      });
      if (changed.length > 0) updated += 1;
    }
    for (const { value } of creates) {
      const { fields } = value;
      const supplier = await insertSupplier(tx, {
        workspaceId,
        userId,
        number: value.number,
        fields: {
          ...fields,
          name: fields.name ?? bad("name: required"),
          currency: fields.currency ?? context.currency,
        },
        status: value.status,
        imported: true,
      });
      const owner = { workspaceId, supplierId: supplier.id, isDefault: true };
      if (value.contact) {
        await tx
          .insert(supplierContactTable)
          .values({ ...value.contact, ...owner });
      }
      if (value.address) {
        await tx
          .insert(supplierLocationTable)
          .values({ ...value.address, ...owner });
      }
    }
  });
  if (creates.length + updated > 0) {
    await publishEvent("supplier.imported", {
      workspaceId,
      userId,
      created: creates.length,
      updated,
    });
  }
  return { created: creates.length, updated };
}

export async function importSuppliers(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  existing?: ImportMode;
  checkedAt?: string;
}): Promise<SupplierImportReport> {
  const now = new Date();
  const asked = input.checkedAt ? new Date(input.checkedAt) : now;
  const extra = {
    existing: input.existing ?? ("skip" as const),
    checkedAt: now.toISOString(),
    differences: [] as SupplierImportReport["differences"],
    similar: [] as SupplierImportReport["similar"],
  };
  const report = await runRecordImport(
    definition({
      userId: input.userId,
      report: extra as SupplierImportReport,
      // A time ahead of the clock would switch the check off.
      checkedAt: asked < now ? asked : now,
    }),
    input,
  );
  return { ...report, ...extra };
}

// --- export -----------------------------------------------------------------

/** The supplier list as rows, with the list's own filters. No prices. */
export async function exportSupplierRows(
  workspaceId: string,
  query: Record<string, string>,
  limit: number,
): Promise<CellValue[][]> {
  const filters: SupplierListQuery = pickListFilters(
    listSuppliersFilters,
    query,
  );
  const rows = await db
    .select({
      supplier: supplierTable,
      contact: supplierContactTable,
      address: supplierLocationTable,
    })
    .from(supplierTable)
    .leftJoin(
      supplierContactTable,
      and(
        eq(supplierContactTable.supplierId, supplierTable.id),
        eq(supplierContactTable.isDefault, true),
      ),
    )
    .leftJoin(
      supplierLocationTable,
      and(
        eq(supplierLocationTable.supplierId, supplierTable.id),
        eq(supplierLocationTable.isDefault, true),
      ),
    )
    .where(and(...supplierListConditions(workspaceId, filters)))
    .orderBy(asc(sql`lower(${supplierTable.name})`), asc(supplierTable.id))
    .limit(limit);
  return rows.map(({ supplier, contact, address }) => [
    supplier.number,
    supplier.name,
    supplier.status,
    supplier.approvedAt ? "true" : "false",
    supplier.stage,
    supplier.currency,
    supplier.email,
    supplier.phone,
    supplier.website,
    supplier.paymentTerms,
    supplier.leadTimeDays,
    supplier.accountNumber,
    supplier.taxId,
    supplier.externalRef,
    supplier.notes,
    contact?.name ?? null,
    contact?.email ?? null,
    contact?.phone ?? null,
    address?.name ?? null,
    ...ADDRESS_FIELDS.map((field) => address?.[field] ?? null),
  ]);
}
