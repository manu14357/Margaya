import { and, count, eq, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  supplierContactTable,
  supplierLocationTable,
} from "../database/schema";
import { recordEvent } from "../purchasing/platform";
import { SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import {
  announceAccountDisabled,
  closeContactAccount,
} from "../supplier-portal/accounts";
import type { Transaction } from "../utils/posting";
import { bad, cleanEmail, cleanLine, requiredLine } from "./clean";
import type { SupplierRow } from "./lookup";
import {
  announceSupplier,
  lockSupplier,
  shapeContact,
  shapeLocation,
} from "./suppliers";
import { MAX_CONTACTS, MAX_LOCATIONS, MAX_SHORT_TEXT } from "./types";

// A supplier's contact people and addresses. The first one is the default;
// choosing another moves the default, and deleting the default passes it to
// the oldest one left. Every write holds the supplier's row lock, so the
// "one default" index is never hit by two people at once.

export type ContactInput = {
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
  isDefault?: boolean;
};

export type LocationInput = {
  name: string;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
  isDefault?: boolean;
};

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
    ...(input.role !== undefined
      ? { role: cleanLine(input.role, "role", 100) }
      : {}),
  };
}

export const ADDRESS_FIELDS = [
  "addressLine1",
  "addressLine2",
  "city",
  "region",
  "postalCode",
  "country",
] as const;

export function cleanLocation(input: Partial<LocationInput>) {
  const out: Partial<Omit<LocationInput, "isDefault">> = {};
  if (input.name !== undefined) {
    out.name = requiredLine(input.name, "name", MAX_SHORT_TEXT);
  }
  for (const field of ADDRESS_FIELDS) {
    if (input[field] !== undefined) {
      out[field] = cleanLine(input[field], field, MAX_SHORT_TEXT);
    }
  }
  return out;
}

type Kind = "contact" | "location";
const TABLES = {
  contact: supplierContactTable,
  location: supplierLocationTable,
} as const;
const LIMITS = { contact: MAX_CONTACTS, location: MAX_LOCATIONS } as const;
const NOT_FOUND = {
  contact: "Contact not found",
  location: "Address not found",
} as const;

async function loadPart(
  tx: Transaction,
  kind: Kind,
  supplierId: string,
  partId: string,
) {
  const table = TABLES[kind];
  const [row] = await tx
    .select({ id: table.id, name: table.name, isDefault: table.isDefault })
    .from(table)
    .where(and(eq(table.id, partId), eq(table.supplierId, supplierId)))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: NOT_FOUND[kind] });
  return row;
}

async function clearDefault(tx: Transaction, kind: Kind, supplierId: string) {
  const table = TABLES[kind];
  await tx
    .update(table)
    .set({ isDefault: false })
    .where(and(eq(table.supplierId, supplierId), eq(table.isDefault, true)));
}

type Ref = { workspaceId: string; supplierId: string; userId: string };

/** Runs `write` under the supplier's lock, with history, then the hint. */
async function change<T>(
  ref: Ref,
  write: (
    tx: Transaction,
    supplier: SupplierRow,
  ) => Promise<{ result: T; action: string; name: string }>,
): Promise<T> {
  const outcome = await db.transaction(async (tx) => {
    const supplier = await lockSupplier(tx, ref.workspaceId, ref.supplierId);
    const { result, action, name } = await write(tx, supplier);
    await recordEvent(tx, {
      workspaceId: ref.workspaceId,
      recordType: SUPPLIER_RECORD_TYPE,
      recordId: supplier.id,
      action,
      actorId: ref.userId,
      changes: { name },
    });
    return { supplier, result };
  });
  await announceSupplier("supplier.updated", outcome.supplier, ref.userId, {
    changed: ["contacts"],
  });
  return outcome.result;
}

/** Whether the next one is the first, after checking the limit. */
async function nextIsFirst(tx: Transaction, kind: Kind, supplierId: string) {
  const table = TABLES[kind];
  const [row] = await tx
    .select({ value: count() })
    .from(table)
    .where(eq(table.supplierId, supplierId));
  const existing = row?.value ?? 0;
  if (existing >= LIMITS[kind]) bad(`At most ${LIMITS[kind]} per supplier`);
  return existing === 0;
}

export function addContact(ref: Ref, input: ContactInput) {
  return change(ref, async (tx, supplier) => {
    const first = await nextIsFirst(tx, "contact", supplier.id);
    const isDefault = first || input.isDefault === true;
    if (isDefault) await clearDefault(tx, "contact", supplier.id);
    const fields = cleanContact(input);
    const [row] = await tx
      .insert(supplierContactTable)
      .values({
        ...fields,
        name: fields.name ?? bad("name: required"),
        workspaceId: ref.workspaceId,
        supplierId: supplier.id,
        isDefault,
      })
      .returning();
    if (!row) throw new Error("The contact was not saved");
    return {
      result: shapeContact(row),
      action: "contact_added",
      name: row.name,
    };
  });
}

export function addLocation(ref: Ref, input: LocationInput) {
  return change(ref, async (tx, supplier) => {
    const first = await nextIsFirst(tx, "location", supplier.id);
    const isDefault = first || input.isDefault === true;
    if (isDefault) await clearDefault(tx, "location", supplier.id);
    const fields = cleanLocation(input);
    const [row] = await tx
      .insert(supplierLocationTable)
      .values({
        ...fields,
        name: fields.name ?? bad("name: required"),
        workspaceId: ref.workspaceId,
        supplierId: supplier.id,
        isDefault,
      })
      .returning();
    if (!row) throw new Error("The address was not saved");
    return {
      result: shapeLocation(row),
      action: "location_added",
      name: row.name,
    };
  });
}

const sameEmail = (a: string | null, b: string | null) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/**
 * Changes a contact. A new email (more than its letter case) may be another
 * person, so it also ends the contact's supplier portal access.
 */
export async function updateContact(
  ref: Ref & { contactId: string },
  input: Partial<ContactInput>,
) {
  const portal: {
    closed: Awaited<ReturnType<typeof closeContactAccount>>;
  } = { closed: null };
  const contact = await change(ref, async (tx, supplier) => {
    await loadPart(tx, "contact", supplier.id, ref.contactId);
    const [before] = await tx
      .select({ email: supplierContactTable.email })
      .from(supplierContactTable)
      .where(eq(supplierContactTable.id, ref.contactId))
      .limit(1);
    // The default only moves to another one; it is never just switched off.
    if (input.isDefault) await clearDefault(tx, "contact", supplier.id);
    const [row] = await tx
      .update(supplierContactTable)
      .set({
        ...cleanContact(input),
        ...(input.isDefault ? { isDefault: true } : {}),
        updatedAt: new Date(),
      })
      .where(eq(supplierContactTable.id, ref.contactId))
      .returning();
    if (!row) throw new HTTPException(404, { message: NOT_FOUND.contact });
    if (!sameEmail(before?.email ?? null, row.email)) {
      portal.closed = await closeContactAccount(tx, {
        workspaceId: ref.workspaceId,
        contactId: row.id,
        email: row.email,
        userId: ref.userId,
      });
    }
    return {
      result: shapeContact(row),
      action: "contact_updated",
      name: row.name,
    };
  });
  if (portal.closed) await announceAccountDisabled(portal.closed, ref.userId);
  return contact;
}

export function updateLocation(
  ref: Ref & { locationId: string },
  input: Partial<LocationInput>,
) {
  return change(ref, async (tx, supplier) => {
    await loadPart(tx, "location", supplier.id, ref.locationId);
    if (input.isDefault) await clearDefault(tx, "location", supplier.id);
    const [row] = await tx
      .update(supplierLocationTable)
      .set({
        ...cleanLocation(input),
        ...(input.isDefault ? { isDefault: true } : {}),
        updatedAt: new Date(),
      })
      .where(eq(supplierLocationTable.id, ref.locationId))
      .returning();
    if (!row) throw new HTTPException(404, { message: NOT_FOUND.location });
    return {
      result: shapeLocation(row),
      action: "location_updated",
      name: row.name,
    };
  });
}

function removePart(ref: Ref, kind: Kind, partId: string) {
  const table = TABLES[kind];
  return change(ref, async (tx, supplier) => {
    const row = await loadPart(tx, kind, supplier.id, partId);
    await tx.delete(table).where(eq(table.id, partId));
    if (row.isDefault) {
      const [next] = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.supplierId, supplier.id), ne(table.id, partId)))
        .orderBy(table.createdAt, table.id)
        .limit(1);
      if (next) {
        await tx
          .update(table)
          .set({ isDefault: true })
          .where(eq(table.id, next.id));
      }
    }
    return {
      result: { id: partId, deleted: true as const },
      action: `${kind}_removed`,
      name: row.name,
    };
  });
}

export const removeContact = (ref: Ref, contactId: string) =>
  removePart(ref, "contact", contactId);

export const removeLocation = (ref: Ref, locationId: string) =>
  removePart(ref, "location", locationId);
