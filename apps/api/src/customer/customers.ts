import { decimalPlaces, roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  type CustomerStatus,
  customerContactTable,
  customerItemTable,
  customerSiteTable,
  customerTable,
  type Incoterm,
  priceListTable,
  salesInvoiceTable,
  salesOpportunityTable,
  salesOrderTable,
  salesQuoteTable,
  serviceJobTable,
  serviceReturnTable,
  serviceUnitTable,
  userTable,
} from "../database/schema";
import { diffFields } from "../record-event";
import { escapeLikePattern } from "../search/like-pattern";
import {
  bad,
  cleanCurrency,
  cleanEmail,
  cleanLine,
  cleanNotes,
  cleanWebsite,
  isForeignKeyViolation,
  isUniqueViolation,
  requiredLine,
} from "../supplier/clean";
import { similarSuppliers } from "../supplier/names";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import {
  publishCustomerChange,
  publishCustomerEvent,
  raiseSequencePastNumber,
  recordEvent,
  removeRecordData,
  takeNextNumber,
} from "./platform";
import { type CustomerRow, loadCustomer } from "./service";
import {
  CUSTOMER_EVENTS,
  CUSTOMER_RECORD_TYPE,
  type CustomerEventName,
  MAX_CUSTOMER_NAME,
  MAX_NOTES,
  MAX_SHORT_TEXT,
} from "./types";

// Customers: the master record, its list, and the rules a change runs.

export type CustomerInput = {
  name: string;
  type?: string | null;
  ownerId?: string | null;
  currency?: string;
  paymentTerms?: string | null;
  paymentDays?: number | null;
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  priceListId?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  taxId?: string | null;
  taxPercent?: string;
  notes?: string | null;
  externalRef?: string | null;
};
export type CustomerFields = Partial<CustomerInput>;

/** Percent as typed: 0 to 100 with at most three decimals. */
export function cleanPercent(raw: string, field: string): string {
  const text = raw.trim().replace(/%$/, "").trim();
  if (
    !/^\d{1,3}(\.\d+)?$/.test(text) ||
    Number(text) > 100 ||
    decimalPlaces(text) > 3
  ) {
    bad(`${field}: a percentage from 0 to 100`, "percent");
  }
  return roundDecimal(text, 3);
}

/** The fields given, cleaned. Ids are checked by `assertCustomerRefs`. */
export function cleanCustomerFields(
  input: Partial<CustomerInput>,
): CustomerFields {
  const out: CustomerFields = {};
  if (input.name !== undefined) {
    out.name = requiredLine(input.name, "name", MAX_CUSTOMER_NAME);
  }
  if (input.type !== undefined) {
    out.type = cleanLine(input.type, "type", 60);
  }
  if (input.ownerId !== undefined) out.ownerId = input.ownerId || null;
  if (input.currency !== undefined) {
    out.currency = cleanCurrency(input.currency);
  }
  if (input.paymentTerms !== undefined) {
    out.paymentTerms = cleanLine(
      input.paymentTerms,
      "paymentTerms",
      MAX_SHORT_TEXT,
    );
  }
  if (input.paymentDays !== undefined) out.paymentDays = input.paymentDays;
  if (input.shippingMethod !== undefined) {
    out.shippingMethod = cleanLine(
      input.shippingMethod,
      "shippingMethod",
      MAX_SHORT_TEXT,
    );
  }
  if (input.incoterm !== undefined) out.incoterm = input.incoterm;
  if (input.carrier !== undefined) {
    out.carrier = cleanLine(input.carrier, "carrier", MAX_SHORT_TEXT);
  }
  if (input.priceListId !== undefined) {
    out.priceListId = input.priceListId || null;
  }
  if (input.email !== undefined) out.email = cleanEmail(input.email, "email");
  if (input.phone !== undefined) {
    out.phone = cleanLine(input.phone, "phone", 60);
  }
  if (input.website !== undefined) {
    out.website = cleanWebsite(input.website, "website");
  }
  if (input.taxId !== undefined) {
    out.taxId = cleanLine(input.taxId, "taxId", 100);
  }
  if (input.taxPercent !== undefined) {
    out.taxPercent = cleanPercent(input.taxPercent || "0", "taxPercent");
  }
  if (input.notes !== undefined) {
    out.notes = cleanNotes(input.notes, "notes", MAX_NOTES);
  }
  if (input.externalRef !== undefined) {
    out.externalRef = cleanLine(
      input.externalRef,
      "externalRef",
      MAX_SHORT_TEXT,
    );
  }
  return out;
}

/**
 * The owner is a member, the price list is this workspace's and in the
 * customer's currency, and a type is spelled as other customers spell it.
 */
async function settleRefs(
  tx: Transaction,
  workspaceId: string,
  fields: CustomerFields,
  next: { currency: string; priceListId: string | null },
): Promise<void> {
  if (fields.ownerId) {
    const members = await filterAssignableUsers(
      [fields.ownerId],
      workspaceId,
      tx,
    );
    if (!members.has(fields.ownerId)) {
      bad("ownerId: not a member of this workspace");
    }
  }
  if (
    next.priceListId &&
    (fields.priceListId !== undefined || fields.currency !== undefined)
  ) {
    const [list] = await tx
      .select({ name: priceListTable.name, currency: priceListTable.currency })
      .from(priceListTable)
      .where(
        and(
          eq(priceListTable.id, next.priceListId),
          eq(priceListTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!list) bad("priceListId: no such price list");
    if (list.currency !== next.currency) {
      bad(
        `priceListId: ${list.name} is in ${list.currency}, the customer in ${next.currency}`,
      );
    }
  }
  if (fields.type) fields.type = await knownType(tx, workspaceId, fields.type);
}

/** "distributor" becomes "Distributor" when that is how it is spelled here. */
export async function knownType(
  tx: Pick<Transaction, "select">,
  workspaceId: string,
  type: string,
): Promise<string> {
  const [known] = await tx
    .select({ type: customerTable.type })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.workspaceId, workspaceId),
        sql`lower(${customerTable.type}) = ${type.toLowerCase()}`,
      ),
    )
    .limit(1);
  return known?.type ?? type;
}

/** The types in use, for suggestions and price lists. */
export async function customerTypes(workspaceId: string) {
  const rows = await db
    .select({ type: customerTable.type, customers: count() })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.workspaceId, workspaceId),
        isNotNull(customerTable.type),
      ),
    )
    .groupBy(customerTable.type)
    .orderBy(asc(sql`lower(${customerTable.type})`));
  return rows.map((row) => ({
    type: row.type ?? "",
    customers: row.customers,
  }));
}

/** Names already used, and customers that look like the same company. */
export async function duplicateProblems(
  tx: Pick<Transaction, "select">,
  workspaceId: string,
  candidate: {
    id?: string;
    name: string;
    website?: string | null;
    email?: string | null;
    taxId?: string | null;
  },
): Promise<PostingProblem[]> {
  const existing = await tx
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
      website: customerTable.website,
      email: customerTable.email,
      taxId: customerTable.taxId,
    })
    .from(customerTable)
    .where(eq(customerTable.workspaceId, workspaceId));
  const taken = existing.find(
    (row) =>
      row.id !== candidate.id &&
      row.name.toLowerCase() === candidate.name.toLowerCase(),
  );
  if (taken) {
    return [
      {
        code: "customer_name_taken",
        severity: "block",
        message: `${taken.number} already has the name ${taken.name}.`,
        values: { number: taken.number, name: taken.name },
        target: { type: CUSTOMER_RECORD_TYPE, id: taken.id },
      },
    ];
  }
  return similarSuppliers(candidate, existing)
    .slice(0, 5)
    .map((row) => ({
      code: "customer_similar",
      severity: "warn" as const,
      message: `${row.number} ${row.name} looks like the same customer.`,
      values: { number: row.number, name: row.name },
      target: { type: CUSTOMER_RECORD_TYPE, id: row.id },
    }));
}

function rethrowTaken(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new HTTPException(409, {
      message: "Another customer already uses this name or number",
    });
  }
  throw error;
}

export async function announceCustomer(
  event: CustomerEventName,
  customer: Pick<
    CustomerRow,
    "id" | "workspaceId" | "number" | "name" | "status"
  >,
  userId: string | null,
  extra: Pick<
    Parameters<typeof publishCustomerEvent>[1],
    "changed" | "changes"
  > = {},
) {
  await publishCustomerEvent(event, {
    workspaceId: customer.workspaceId,
    userId,
    customer: {
      id: customer.id,
      number: customer.number,
      name: customer.name,
      status: customer.status,
    },
    ...extra,
  });
  await publishCustomerChange({
    workspaceId: customer.workspaceId,
    recordType: CUSTOMER_RECORD_TYPE,
    recordId: customer.id,
  });
}

/** Inserts a customer inside `tx`; the caller ran the duplicate check. */
export async function insertCustomer(
  tx: Transaction,
  input: {
    workspaceId: string;
    userId: string | null;
    /** A typed number (imports); the next one otherwise. */
    number?: string | null;
    fields: CustomerFields & { name: string; currency: string };
    status?: CustomerStatus;
    /** How it came here, for the history: an import or a request. */
    source?: "import" | "request";
  },
): Promise<CustomerRow> {
  await settleRefs(tx, input.workspaceId, input.fields, {
    currency: input.fields.currency,
    priceListId: input.fields.priceListId ?? null,
  });
  const number =
    input.number ??
    (await takeNextNumber(tx, {
      workspaceId: input.workspaceId,
      sequenceKey: CUSTOMER_RECORD_TYPE,
    }));
  const [row] = await tx
    .insert(customerTable)
    .values({
      ...input.fields,
      workspaceId: input.workspaceId,
      number,
      status: input.status ?? "active",
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .returning()
    .catch(rethrowTaken);
  if (!row) throw new Error("The customer was not saved");
  if (input.number) {
    await raiseSequencePastNumber(tx, {
      workspaceId: input.workspaceId,
      sequenceKey: CUSTOMER_RECORD_TYPE,
      number: input.number,
    });
  }
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: CUSTOMER_RECORD_TYPE,
    recordId: row.id,
    action: "created",
    actorId: input.userId,
    changes: {
      number: row.number,
      name: row.name,
      ...(input.source ? { source: input.source } : {}),
    },
  });
  return row;
}

async function recordAcknowledged(
  tx: Transaction,
  customer: CustomerRow,
  userId: string,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await recordEvent(tx, {
    workspaceId: customer.workspaceId,
    recordType: CUSTOMER_RECORD_TYPE,
    recordId: customer.id,
    action: "warnings_acknowledged",
    actorId: userId,
    changes: acknowledgementChanges(acknowledged),
  });
}

export async function createCustomer(input: {
  workspaceId: string;
  userId: string;
  fields: CustomerInput;
  status?: CustomerStatus;
  /** Runs in the same transaction: the first contact and address. */
  withParts?: (tx: Transaction, customer: CustomerRow) => Promise<void>;
  acknowledgedWarnings?: string[];
}): Promise<CustomerRow> {
  const { workspaceId, userId } = input;
  const fields = cleanCustomerFields(input.fields);
  const name = fields.name ?? bad("name: required");
  const currency =
    fields.currency ?? (await loadCompanyProfile(db, workspaceId)).currency;
  const row = await db.transaction(async (tx) => {
    const { acknowledged } = assertPreflight(
      await duplicateProblems(tx, workspaceId, { ...fields, name }),
      input.acknowledgedWarnings,
    );
    const created = await insertCustomer(tx, {
      workspaceId,
      userId,
      fields: { ...fields, name, currency },
      status: input.status,
    });
    await recordAcknowledged(tx, created, userId, acknowledged);
    await input.withParts?.(tx, created);
    return created;
  });
  await announceCustomer(CUSTOMER_EVENTS.created, row, userId);
  return row;
}

/** Locks the customer's row for the rest of the transaction. */
export async function lockCustomer(
  tx: Transaction,
  workspaceId: string,
  customerId: string,
): Promise<CustomerRow> {
  await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.id, customerId),
        eq(customerTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return loadCustomer(tx, workspaceId, customerId);
}

/** Writes `fields` on a locked customer, with its history. */
export async function writeCustomerFields(
  tx: Transaction,
  input: {
    customer: CustomerRow;
    userId: string;
    fields: CustomerFields;
    acknowledgedWarnings?: string[];
    /** Extra history values, for example { source: "import" }. */
    history?: Record<string, unknown>;
    /** The import compared the whole file with every customer already. */
    duplicatesChecked?: boolean;
  },
): Promise<string[]> {
  const { customer, userId, fields } = input;
  await settleRefs(tx, customer.workspaceId, fields, {
    currency: fields.currency ?? customer.currency,
    priceListId:
      fields.priceListId === undefined
        ? customer.priceListId
        : fields.priceListId,
  });
  const current = {
    ...customer,
    taxPercent: roundDecimal(customer.taxPercent, 3),
  };
  const changes = diffFields(
    current,
    { ...current, ...fields },
    Object.keys(fields),
  );
  const changed = Object.keys(changes);
  if (changed.length === 0) return [];
  const { acknowledged } = assertPreflight(
    !input.duplicatesChecked &&
      ["name", "website", "email", "taxId"].some((key) => key in changes)
      ? await duplicateProblems(tx, customer.workspaceId, {
          ...customer,
          ...fields,
        })
      : [],
    input.acknowledgedWarnings,
  );
  await tx
    .update(customerTable)
    .set({ ...fields, updatedBy: userId, updatedAt: new Date() })
    .where(eq(customerTable.id, customer.id))
    .catch(rethrowTaken);
  await recordEvent(tx, {
    workspaceId: customer.workspaceId,
    recordType: CUSTOMER_RECORD_TYPE,
    recordId: customer.id,
    action: "updated",
    actorId: userId,
    changes: { ...changes, ...(input.history ?? {}) },
  });
  await recordAcknowledged(tx, customer, userId, acknowledged);
  return changed;
}

export async function updateCustomer(input: {
  workspaceId: string;
  customerId: string;
  userId: string;
  fields: Partial<CustomerInput>;
  acknowledgedWarnings?: string[];
}): Promise<void> {
  const fields = cleanCustomerFields(input.fields);
  const { customer, changed } = await db.transaction(async (tx) => {
    const locked = await lockCustomer(tx, input.workspaceId, input.customerId);
    return {
      customer: { ...locked, ...(fields.name ? { name: fields.name } : {}) },
      changed: await writeCustomerFields(tx, {
        customer: locked,
        userId: input.userId,
        fields,
        acknowledgedWarnings: input.acknowledgedWarnings,
      }),
    };
  });
  if (changed.length > 0) {
    await announceCustomer(CUSTOMER_EVENTS.updated, customer, input.userId, {
      changed,
    });
  }
}

/** Any status to any other; what each one stops is `customerProblems`. */
export async function setCustomerStatus(input: {
  workspaceId: string;
  customerId: string;
  userId: string;
  status: CustomerStatus;
  note?: string | null;
}): Promise<void> {
  const note = cleanLine(input.note, "note", 500);
  const before = await db.transaction(async (tx) => {
    const customer = await lockCustomer(
      tx,
      input.workspaceId,
      input.customerId,
    );
    if (customer.status === input.status) return null;
    await tx
      .update(customerTable)
      .set({
        status: input.status,
        updatedBy: input.userId,
        updatedAt: new Date(),
      })
      .where(eq(customerTable.id, customer.id));
    await recordEvent(tx, {
      workspaceId: customer.workspaceId,
      recordType: CUSTOMER_RECORD_TYPE,
      recordId: customer.id,
      action: "status_changed",
      actorId: input.userId,
      changes: {
        status: { from: customer.status, to: input.status },
        ...(note ? { note } : {}),
      },
    });
    return customer;
  });
  if (!before) return;
  await announceCustomer(
    CUSTOMER_EVENTS.updated,
    { ...before, status: input.status },
    input.userId,
    {
      changed: ["status"],
      changes: { status: { old: before.status, new: input.status } },
    },
  );
}

export const CUSTOMER_IN_USE =
  "This customer has documents, units or opportunities, which keep it. Make the customer inactive instead.";

/** Every table that keeps a customer alive, by foreign key. */
const USED_BY = [
  salesOpportunityTable,
  salesQuoteTable,
  salesOrderTable,
  salesInvoiceTable,
  serviceUnitTable,
  serviceJobTable,
  serviceReturnTable,
] as const;

async function isCustomerInUse(customerId: string): Promise<boolean> {
  const found = await Promise.all(
    USED_BY.map((table) =>
      db
        .select({ one: sql`1` })
        .from(table)
        .where(eq(table.customerId, customerId))
        .limit(1),
    ),
  );
  return found.some((rows) => rows.length > 0);
}

export async function deleteCustomer(input: {
  workspaceId: string;
  customerId: string;
  userId: string;
}) {
  const customer = await db
    .transaction(async (tx) => {
      const row = await lockCustomer(tx, input.workspaceId, input.customerId);
      await tx.delete(customerTable).where(eq(customerTable.id, row.id));
      await removeRecordData(tx, {
        workspaceId: row.workspaceId,
        recordType: CUSTOMER_RECORD_TYPE,
        recordId: row.id,
      });
      return row;
    })
    .catch((error: unknown) => {
      if (isForeignKeyViolation(error)) {
        throw new HTTPException(409, { message: CUSTOMER_IN_USE });
      }
      throw error;
    });
  await announceCustomer(CUSTOMER_EVENTS.deleted, customer, input.userId);
  return { id: customer.id, deleted: true as const };
}

// ---------------------------------------------------------------------------
// Reading

export type CustomerListQuery = {
  q?: string;
  status?: CustomerStatus | "usable" | "all";
  type?: string;
  ownerId?: string;
  cursor?: string;
  limit?: number;
};

export function customerListConditions(
  workspaceId: string,
  query: CustomerListQuery,
) {
  const text = query.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const status = query.status ?? "all";
  return [
    eq(customerTable.workspaceId, workspaceId),
    status === "all"
      ? undefined
      : status === "usable"
        ? inArray(customerTable.status, ["prospect", "active", "on_hold"])
        : eq(customerTable.status, status),
    query.type
      ? sql`lower(${customerTable.type}) = ${query.type.trim().toLowerCase()}`
      : undefined,
    query.ownerId ? eq(customerTable.ownerId, query.ownerId) : undefined,
    pattern
      ? or(
          ilike(customerTable.name, pattern),
          ilike(customerTable.number, pattern),
          ilike(customerTable.email, pattern),
          ilike(customerTable.externalRef, pattern),
          sql`exists (select 1 from ${customerContactTable} where ${customerContactTable.customerId} = ${customerTable.id} and (${customerContactTable.name} ilike ${pattern} or ${customerContactTable.email} ilike ${pattern}))`,
        )
      : undefined,
  ];
}

function readCursor(cursor: string | undefined): [string, string] | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(value) &&
      typeof value[0] === "string" &&
      typeof value[1] === "string"
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // falls through
  }
  return bad("cursor: invalid");
}

/** Customers by name, a page at a time. Holds no prices. */
export async function listCustomers(
  workspaceId: string,
  query: CustomerListQuery,
) {
  const limit = query.limit ?? 50;
  const after = readCursor(query.cursor);
  const where = customerListConditions(workspaceId, query);
  const nameSql = sql<string>`lower(${customerTable.name})`;
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
        sortName: nameSql,
        status: customerTable.status,
        type: customerTable.type,
        currency: customerTable.currency,
        email: customerTable.email,
        phone: customerTable.phone,
        updatedAt: customerTable.updatedAt,
        ownerId: userTable.id,
        ownerName: userTable.name,
        ownerImage: userTable.image,
        contactId: customerContactTable.id,
        contactName: customerContactTable.name,
        contactEmail: customerContactTable.email,
        contactPhone: customerContactTable.phone,
      })
      .from(customerTable)
      .leftJoin(userTable, eq(userTable.id, customerTable.ownerId))
      .leftJoin(
        customerContactTable,
        and(
          eq(customerContactTable.customerId, customerTable.id),
          eq(customerContactTable.isPrimary, true),
        ),
      )
      .where(
        and(
          ...where,
          after
            ? sql`(${nameSql}, ${customerTable.id}) > (${after[0]}, ${after[1]})`
            : undefined,
        ),
      )
      .orderBy(asc(nameSql), asc(customerTable.id))
      .limit(limit + 1),
    db
      .select({ value: count() })
      .from(customerTable)
      .where(and(...where)),
  ]);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    customers: page.map((row) => ({
      id: row.id,
      number: row.number,
      name: row.name,
      status: row.status,
      type: row.type,
      currency: row.currency,
      email: row.email,
      phone: row.phone,
      owner: row.ownerId
        ? { id: row.ownerId, name: row.ownerName ?? "", image: row.ownerImage }
        : null,
      contact: row.contactId
        ? {
            id: row.contactId,
            name: row.contactName ?? "",
            email: row.contactEmail,
            phone: row.contactPhone,
          }
        : null,
      updatedAt: row.updatedAt,
    })),
    total: total?.value ?? 0,
    nextCursor:
      rows.length > limit && last
        ? Buffer.from(JSON.stringify([last.sortName, last.id])).toString(
            "base64url",
          )
        : null,
  };
}

/** A customer with its contacts and addresses. Holds no prices. */
export async function customerDetail(
  workspaceId: string,
  customerId: string,
  viewer: { canDelete: boolean; seesPrices: boolean },
) {
  const customer = await loadCustomer(db, workspaceId, customerId);
  const [contacts, addresses, [parts], inUse, people, [list]] =
    await Promise.all([
      db
        .select()
        .from(customerContactTable)
        .where(eq(customerContactTable.customerId, customerId))
        .orderBy(
          desc(customerContactTable.isPrimary),
          asc(sql`lower(${customerContactTable.name})`),
          asc(customerContactTable.id),
        ),
      db
        .select()
        .from(customerSiteTable)
        .where(eq(customerSiteTable.customerId, customerId))
        .orderBy(
          desc(customerSiteTable.isShipTo),
          desc(customerSiteTable.isBillTo),
          asc(sql`lower(${customerSiteTable.name})`),
          asc(customerSiteTable.id),
        ),
      db
        .select({ value: count() })
        .from(customerItemTable)
        .where(eq(customerItemTable.customerId, customerId)),
      isCustomerInUse(customerId),
      db
        .select({
          id: userTable.id,
          name: userTable.name,
          image: userTable.image,
        })
        .from(userTable)
        .where(
          inArray(
            userTable.id,
            [customer.ownerId, customer.createdBy].filter((id): id is string =>
              Boolean(id),
            ),
          ),
        ),
      customer.priceListId
        ? db
            .select({ id: priceListTable.id, name: priceListTable.name })
            .from(priceListTable)
            .where(eq(priceListTable.id, customer.priceListId))
        : Promise.resolve([]),
    ]);
  const person = (id: string | null) =>
    people.find((row) => row.id === id) ?? null;
  return {
    id: customer.id,
    number: customer.number,
    name: customer.name,
    status: customer.status,
    type: customer.type,
    owner: person(customer.ownerId),
    currency: customer.currency,
    paymentTerms: customer.paymentTerms,
    paymentDays: customer.paymentDays,
    shippingMethod: customer.shippingMethod,
    incoterm: customer.incoterm,
    carrier: customer.carrier,
    priceList: viewer.seesPrices ? (list ?? null) : null,
    email: customer.email,
    phone: customer.phone,
    website: customer.website,
    taxId: customer.taxId,
    taxPercent: roundDecimal(customer.taxPercent, 3),
    notes: customer.notes,
    externalRef: customer.externalRef,
    contacts: contacts.map(shapeContact),
    addresses: addresses.map(shapeAddress),
    partNumberCount: parts?.value ?? 0,
    canDelete: viewer.canDelete && !inUse,
    createdAt: customer.createdAt,
    createdBy: person(customer.createdBy),
    updatedAt: customer.updatedAt,
  };
}

export function shapeContact(row: typeof customerContactTable.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    isPrimary: row.isPrimary,
    notes: row.notes,
  };
}

export function shapeAddress(row: typeof customerSiteTable.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    line1: row.line1,
    line2: row.line2,
    city: row.city,
    region: row.region,
    postalCode: row.postalCode,
    country: row.country,
    isShipTo: row.isShipTo,
    isBillTo: row.isBillTo,
    notes: row.notes,
  };
}
