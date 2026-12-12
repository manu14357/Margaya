import { and, asc, count, eq, ilike, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type CustomerContactRole,
  customerContactTable,
  customerItemTable,
  customerSiteTable,
  customerTable,
  itemTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { bad, cleanEmail, cleanLine, requiredLine } from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import {
  announceCustomer,
  lockCustomer,
  shapeAddress,
  shapeContact,
} from "./customers";
import { recordEvent } from "./platform";
import type { CustomerRow } from "./service";
import {
  CUSTOMER_EVENTS,
  CUSTOMER_RECORD_TYPE,
  MAX_ADDRESSES,
  MAX_CONTACTS,
  MAX_SHORT_TEXT,
} from "./types";

// A customer's people, addresses and own part numbers. The first contact is
// the primary one and the first address is both the ship-to and the bill-to;
// choosing another moves the mark, and deleting the marked one passes it to
// the oldest left. Every write holds the customer's row lock, so the "only
// one" indexes are never hit by two people at once.

export type ContactInput = {
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: CustomerContactRole;
  isPrimary?: boolean;
  notes?: string | null;
};

export type AddressInput = {
  name: string;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
  isShipTo?: boolean;
  isBillTo?: boolean;
  notes?: string | null;
};

export const ADDRESS_FIELDS = [
  "line1",
  "line2",
  "city",
  "region",
  "postalCode",
  "country",
] as const;

export function cleanContact(input: Partial<ContactInput>) {
  return {
    ...(input.name !== undefined
      ? { name: requiredLine(input.name, "name", MAX_SHORT_TEXT) }
      : {}),
    ...(input.email !== undefined
      ? { email: cleanEmail(input.email, "email") }
      : {}),
    ...(input.phone !== undefined
      ? { phone: cleanLine(input.phone, "phone", 60) }
      : {}),
    ...(input.role !== undefined ? { role: input.role } : {}),
    ...(input.notes !== undefined
      ? { notes: cleanLine(input.notes, "notes", 500) }
      : {}),
  };
}

export function cleanAddress(input: Partial<AddressInput>) {
  const out: Partial<Omit<AddressInput, "isShipTo" | "isBillTo">> = {};
  if (input.name !== undefined) {
    out.name = requiredLine(input.name, "name", MAX_SHORT_TEXT);
  }
  for (const field of ADDRESS_FIELDS) {
    if (input[field] !== undefined) {
      out[field] = cleanLine(input[field], field, MAX_SHORT_TEXT);
    }
  }
  if (input.notes !== undefined) {
    out.notes = cleanLine(input.notes, "notes", 500);
  }
  return out;
}

export type CustomerRef = {
  workspaceId: string;
  customerId: string;
  userId: string;
};

/** Runs `write` under the customer's lock, with history, then the hint. */
async function change<T>(
  ref: CustomerRef,
  part: "contacts" | "addresses" | "partNumbers",
  write: (
    tx: Transaction,
    customer: CustomerRow,
  ) => Promise<{
    result: T;
    action: string;
    changes: Record<string, unknown>;
  } | null>,
): Promise<T | null> {
  const outcome = await db.transaction(async (tx) => {
    const customer = await lockCustomer(tx, ref.workspaceId, ref.customerId);
    const written = await write(tx, customer);
    if (!written) return null;
    await recordEvent(tx, {
      workspaceId: ref.workspaceId,
      recordType: CUSTOMER_RECORD_TYPE,
      recordId: customer.id,
      action: written.action,
      actorId: ref.userId,
      changes: written.changes,
    });
    return { customer, result: written.result };
  });
  if (!outcome) return null;
  await announceCustomer(
    CUSTOMER_EVENTS.updated,
    outcome.customer,
    ref.userId,
    { changed: [part] },
  );
  return outcome.result;
}

function written<T>(result: T | null): T {
  if (result === null) throw new Error("Nothing was written");
  return result;
}

// --- contacts ---------------------------------------------------------------

const NO_CONTACT = "Contact not found";

async function clearPrimary(tx: Transaction, customerId: string) {
  await tx
    .update(customerContactTable)
    .set({ isPrimary: false })
    .where(
      and(
        eq(customerContactTable.customerId, customerId),
        eq(customerContactTable.isPrimary, true),
      ),
    );
}

/** Inserts a contact for a locked customer; the first is the primary one. */
export async function insertContact(
  tx: Transaction,
  customer: CustomerRow,
  input: ContactInput,
) {
  const [existing] = await tx
    .select({ value: count() })
    .from(customerContactTable)
    .where(eq(customerContactTable.customerId, customer.id));
  const others = existing?.value ?? 0;
  if (others >= MAX_CONTACTS) {
    bad(`At most ${MAX_CONTACTS} contacts per customer`);
  }
  const isPrimary = others === 0 || input.isPrimary === true;
  if (isPrimary) await clearPrimary(tx, customer.id);
  const fields = cleanContact(input);
  const [row] = await tx
    .insert(customerContactTable)
    .values({
      ...fields,
      name: fields.name ?? bad("name: required"),
      workspaceId: customer.workspaceId,
      customerId: customer.id,
      isPrimary,
    })
    .returning();
  if (!row) throw new Error("The contact was not saved");
  return row;
}

export async function addContact(ref: CustomerRef, input: ContactInput) {
  return written(
    await change(ref, "contacts", async (tx, customer) => {
      const row = await insertContact(tx, customer, input);
      return {
        result: shapeContact(row),
        action: "contact_added",
        changes: { name: row.name },
      };
    }),
  );
}

export async function updateContact(
  ref: CustomerRef & { contactId: string },
  input: Partial<ContactInput>,
) {
  return written(
    await change(ref, "contacts", async (tx, customer) => {
      const own = and(
        eq(customerContactTable.id, ref.contactId),
        eq(customerContactTable.customerId, customer.id),
      );
      const [known] = await tx
        .select({ id: customerContactTable.id })
        .from(customerContactTable)
        .where(own)
        .limit(1);
      if (!known) throw new HTTPException(404, { message: NO_CONTACT });
      // The mark only moves to another one; it is never just switched off.
      if (input.isPrimary) await clearPrimary(tx, customer.id);
      const [row] = await tx
        .update(customerContactTable)
        .set({
          ...cleanContact(input),
          ...(input.isPrimary ? { isPrimary: true } : {}),
          updatedAt: new Date(),
        })
        .where(own)
        .returning();
      if (!row) throw new HTTPException(404, { message: NO_CONTACT });
      return {
        result: shapeContact(row),
        action: "contact_updated",
        changes: { name: row.name },
      };
    }),
  );
}

export async function removeContact(ref: CustomerRef, contactId: string) {
  return written(
    await change(ref, "contacts", async (tx, customer) => {
      const [row] = await tx
        .delete(customerContactTable)
        .where(
          and(
            eq(customerContactTable.id, contactId),
            eq(customerContactTable.customerId, customer.id),
          ),
        )
        .returning();
      if (!row) throw new HTTPException(404, { message: NO_CONTACT });
      if (row.isPrimary) {
        const [next] = await tx
          .select({ id: customerContactTable.id })
          .from(customerContactTable)
          .where(eq(customerContactTable.customerId, customer.id))
          .orderBy(customerContactTable.createdAt, customerContactTable.id)
          .limit(1);
        if (next) {
          await tx
            .update(customerContactTable)
            .set({ isPrimary: true })
            .where(eq(customerContactTable.id, next.id));
        }
      }
      return {
        result: { id: contactId, deleted: true as const },
        action: "contact_removed",
        changes: { name: row.name },
      };
    }),
  );
}

// --- addresses --------------------------------------------------------------

const NO_ADDRESS = "Address not found";
const MARKS = ["isShipTo", "isBillTo"] as const;

async function clearMark(
  tx: Transaction,
  customerId: string,
  mark: (typeof MARKS)[number],
) {
  await tx
    .update(customerSiteTable)
    .set({ [mark]: false })
    .where(
      and(
        eq(customerSiteTable.customerId, customerId),
        eq(customerSiteTable[mark], true),
      ),
    );
}

/** Inserts an address for a locked customer; the first gets both marks. */
export async function insertAddress(
  tx: Transaction,
  customer: CustomerRow,
  input: AddressInput,
) {
  const [existing] = await tx
    .select({ value: count() })
    .from(customerSiteTable)
    .where(eq(customerSiteTable.customerId, customer.id));
  const others = existing?.value ?? 0;
  if (others >= MAX_ADDRESSES) {
    bad(`At most ${MAX_ADDRESSES} addresses per customer`);
  }
  const marks = {
    isShipTo: others === 0 || input.isShipTo === true,
    isBillTo: others === 0 || input.isBillTo === true,
  };
  for (const mark of MARKS) {
    if (marks[mark]) await clearMark(tx, customer.id, mark);
  }
  const fields = cleanAddress(input);
  const [row] = await tx
    .insert(customerSiteTable)
    .values({
      ...fields,
      name: fields.name ?? bad("name: required"),
      workspaceId: customer.workspaceId,
      customerId: customer.id,
      ...marks,
    })
    .returning();
  if (!row) throw new Error("The address was not saved");
  return row;
}

export async function addAddress(ref: CustomerRef, input: AddressInput) {
  return written(
    await change(ref, "addresses", async (tx, customer) => {
      const row = await insertAddress(tx, customer, input);
      return {
        result: shapeAddress(row),
        action: "address_added",
        changes: { name: row.name },
      };
    }),
  );
}

export async function updateAddress(
  ref: CustomerRef & { addressId: string },
  input: Partial<AddressInput>,
) {
  return written(
    await change(ref, "addresses", async (tx, customer) => {
      const own = and(
        eq(customerSiteTable.id, ref.addressId),
        eq(customerSiteTable.customerId, customer.id),
      );
      const [known] = await tx
        .select({ id: customerSiteTable.id })
        .from(customerSiteTable)
        .where(own)
        .limit(1);
      if (!known) throw new HTTPException(404, { message: NO_ADDRESS });
      for (const mark of MARKS) {
        if (input[mark]) await clearMark(tx, customer.id, mark);
      }
      const [row] = await tx
        .update(customerSiteTable)
        .set({
          ...cleanAddress(input),
          ...(input.isShipTo ? { isShipTo: true } : {}),
          ...(input.isBillTo ? { isBillTo: true } : {}),
          updatedAt: new Date(),
        })
        .where(own)
        .returning();
      if (!row) throw new HTTPException(404, { message: NO_ADDRESS });
      return {
        result: shapeAddress(row),
        action: "address_updated",
        changes: { name: row.name },
      };
    }),
  );
}

export async function removeAddress(ref: CustomerRef, addressId: string) {
  return written(
    await change(ref, "addresses", async (tx, customer) => {
      const [row] = await tx
        .delete(customerSiteTable)
        .where(
          and(
            eq(customerSiteTable.id, addressId),
            eq(customerSiteTable.customerId, customer.id),
          ),
        )
        .returning();
      if (!row) throw new HTTPException(404, { message: NO_ADDRESS });
      if (row.isShipTo || row.isBillTo) {
        const [next] = await tx
          .select({ id: customerSiteTable.id })
          .from(customerSiteTable)
          .where(eq(customerSiteTable.customerId, customer.id))
          .orderBy(customerSiteTable.createdAt, customerSiteTable.id)
          .limit(1);
        if (next) {
          await tx
            .update(customerSiteTable)
            .set({
              ...(row.isShipTo ? { isShipTo: true } : {}),
              ...(row.isBillTo ? { isBillTo: true } : {}),
            })
            .where(eq(customerSiteTable.id, next.id));
        }
      }
      return {
        result: { id: addressId, deleted: true as const },
        action: "address_removed",
        changes: { name: row.name },
      };
    }),
  );
}

// --- the customer's own part numbers ----------------------------------------

const itemLabel = (item: { number: string; revision: string }) =>
  item.revision ? `${item.number} ${item.revision}` : item.number;

/** Sets the customer's number for an item; typed again, it replaces. */
export async function setPartNumber(
  ref: CustomerRef & { itemId: string },
  input: { partNumber: string; description?: string | null },
) {
  const partNumber = requiredLine(input.partNumber, "partNumber", 120);
  const description = cleanLine(input.description, "description", 500);
  await change(ref, "partNumbers", async (tx, customer) => {
    const [item] = await tx
      .select({ number: itemTable.number, revision: itemTable.revision })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, ref.itemId),
          eq(itemTable.workspaceId, ref.workspaceId),
        ),
      )
      .limit(1);
    if (!item) throw new HTTPException(404, { message: "Item not found" });
    const [before] = await tx
      .select()
      .from(customerItemTable)
      .where(
        and(
          eq(customerItemTable.customerId, customer.id),
          eq(customerItemTable.itemId, ref.itemId),
        ),
      )
      .limit(1);
    if (
      before?.partNumber === partNumber &&
      before.description === description
    ) {
      return null;
    }
    await tx
      .insert(customerItemTable)
      .values({
        workspaceId: ref.workspaceId,
        customerId: customer.id,
        itemId: ref.itemId,
        partNumber,
        description,
      })
      .onConflictDoUpdate({
        target: [customerItemTable.customerId, customerItemTable.itemId],
        set: { partNumber, description, updatedAt: new Date() },
      });
    return {
      result: true,
      action: "part_number_set",
      changes: {
        item: itemLabel(item),
        partNumber: { from: before?.partNumber ?? null, to: partNumber },
      },
    };
  });
  const list = await listPartNumbers(ref.workspaceId, {
    customerId: ref.customerId,
    itemId: ref.itemId,
    limit: 1,
    offset: 0,
  });
  const [row] = list.partNumbers;
  if (!row) throw new HTTPException(404, { message: "Part number not found" });
  return row;
}

export async function removePartNumber(ref: CustomerRef & { itemId: string }) {
  return written(
    await change(ref, "partNumbers", async (tx, customer) => {
      const [row] = await tx
        .delete(customerItemTable)
        .where(
          and(
            eq(customerItemTable.customerId, customer.id),
            eq(customerItemTable.itemId, ref.itemId),
          ),
        )
        .returning();
      if (!row) {
        throw new HTTPException(404, { message: "Part number not found" });
      }
      const [item] = await tx
        .select({ number: itemTable.number, revision: itemTable.revision })
        .from(itemTable)
        .where(eq(itemTable.id, ref.itemId))
        .limit(1);
      return {
        result: { id: ref.itemId, deleted: true as const },
        action: "part_number_removed",
        changes: {
          item: item ? itemLabel(item) : null,
          partNumber: { from: row.partNumber, to: null },
        },
      };
    }),
  );
}

/** Part numbers of one customer, or of one item at every customer. */
export async function listPartNumbers(
  workspaceId: string,
  query: {
    customerId?: string;
    itemId?: string;
    q?: string;
    limit: number;
    offset: number;
  },
) {
  const text = query.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const where = and(
    eq(customerItemTable.workspaceId, workspaceId),
    query.customerId
      ? eq(customerItemTable.customerId, query.customerId)
      : undefined,
    query.itemId ? eq(customerItemTable.itemId, query.itemId) : undefined,
    pattern
      ? or(
          ilike(customerItemTable.partNumber, pattern),
          ilike(customerItemTable.description, pattern),
          ilike(itemTable.number, pattern),
          ilike(itemTable.name, pattern),
          ilike(customerTable.name, pattern),
        )
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    db
      .select({
        partNumber: customerItemTable.partNumber,
        description: customerItemTable.description,
        updatedAt: customerItemTable.updatedAt,
        customer: {
          id: customerTable.id,
          number: customerTable.number,
          name: customerTable.name,
          status: customerTable.status,
        },
        item: {
          id: itemTable.id,
          number: itemTable.number,
          revision: itemTable.revision,
          name: itemTable.name,
        },
      })
      .from(customerItemTable)
      .innerJoin(
        customerTable,
        eq(customerTable.id, customerItemTable.customerId),
      )
      .innerJoin(itemTable, eq(itemTable.id, customerItemTable.itemId))
      .where(where)
      .orderBy(
        asc(sql`lower(${customerTable.name})`),
        asc(sql`lower(${itemTable.number})`),
        asc(customerItemTable.id),
      )
      .limit(query.limit)
      .offset(query.offset),
    db
      .select({ value: count() })
      .from(customerItemTable)
      .innerJoin(
        customerTable,
        eq(customerTable.id, customerItemTable.customerId),
      )
      .innerJoin(itemTable, eq(itemTable.id, customerItemTable.itemId))
      .where(where),
  ]);
  return { partNumbers: rows, total: total?.value ?? 0 };
}

/** A new revision keeps the customers' part numbers of the one before it. */
export async function copyPartNumbers(
  tx: Pick<Transaction, "select" | "insert">,
  fromItemId: string,
  toItemId: string,
): Promise<void> {
  const rows = await tx
    .select()
    .from(customerItemTable)
    .where(
      and(
        eq(customerItemTable.itemId, fromItemId),
        ne(customerItemTable.itemId, toItemId),
      ),
    );
  if (rows.length === 0) return;
  await tx
    .insert(customerItemTable)
    .values(
      rows.map((row) => ({
        workspaceId: row.workspaceId,
        customerId: row.customerId,
        itemId: toItemId,
        partNumber: row.partNumber,
        description: row.description,
      })),
    )
    .onConflictDoNothing();
}
