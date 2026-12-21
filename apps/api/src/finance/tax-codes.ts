import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  purchaseOrderLineTable,
  salesInvoiceLineTable,
  salesOrderLineTable,
  salesQuoteLineTable,
  supplierBillLineTable,
  type TaxCodeUse,
  taxCodeTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";

// Tax codes and their rates. A document line keeps the code and a copy of
// the rate it was given, so a rate changed later never changes a document
// already written; the line takes the new rate only when someone picks the
// code again. A code that is on any line can't be deleted, only turned off.
// A rate is a published number, not a price, so every member may read them.

export const TAX_CODES_CHANGED_EVENT = "finance.tax_codes_changed" as const;
export const TAX_CODE_NOT_FOUND = "Tax code not found";

export type TaxCodeRow = typeof taxCodeTable.$inferSelect;
export type TaxDocumentSide = "sales" | "purchase";

const RATE = /^\d{1,3}(\.\d{1,3})?$/;

function checkedRate(value: string): string {
  if (!RATE.test(value) || Number(value) > 100) {
    throw new HTTPException(400, {
      message: "ratePercent: a percent from 0 to 100",
    });
  }
  return value;
}

function checkedCode(value: string): string {
  const code = value.trim();
  if (!code || code.length > 32) {
    throw new HTTPException(400, { message: "code: 1 to 32 characters" });
  }
  return code;
}

function checkedName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 120) {
    throw new HTTPException(400, { message: "name: 1 to 120 characters" });
  }
  return name;
}

export const shapeTaxCode = (row: TaxCodeRow) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  ratePercent: row.ratePercent,
  appliesTo: row.appliesTo,
  active: row.active,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export async function listTaxCodes(
  workspaceId: string,
  executor: Executor = db,
) {
  const rows = await executor
    .select()
    .from(taxCodeTable)
    .where(eq(taxCodeTable.workspaceId, workspaceId))
    .orderBy(asc(taxCodeTable.code));
  return rows.map(shapeTaxCode);
}

/** The workspace's codes by id; ids of another workspace are left out. */
export async function loadTaxCodes(
  executor: Executor,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, TaxCodeRow>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await executor
    .select()
    .from(taxCodeTable)
    .where(
      and(
        eq(taxCodeTable.workspaceId, workspaceId),
        inArray(taxCodeTable.id, unique),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

const usableOn = (row: TaxCodeRow, side: TaxDocumentSide) =>
  row.appliesTo === "both" || row.appliesTo === side;

/**
 * What a line stores when someone picks a code: the code and a copy of its
 * rate. Null clears it (the document's own tax percent applies). 400 for a
 * code of another workspace, one turned off, or one for the other side.
 */
export async function taxForLine(
  executor: Executor,
  workspaceId: string,
  taxCodeId: string | null,
  side: TaxDocumentSide,
): Promise<{ taxCodeId: string | null; taxRate: string | null }> {
  if (!taxCodeId) return { taxCodeId: null, taxRate: null };
  const row = (await loadTaxCodes(executor, workspaceId, [taxCodeId])).get(
    taxCodeId,
  );
  if (!row) throw new HTTPException(400, { message: TAX_CODE_NOT_FOUND });
  if (!row.active) {
    throw new HTTPException(400, {
      message: `Tax code ${row.code} is turned off.`,
    });
  }
  if (!usableOn(row, side)) {
    throw new HTTPException(400, {
      message: `Tax code ${row.code} is not for ${side === "sales" ? "sales" : "purchase"} documents.`,
    });
  }
  return { taxCodeId: row.id, taxRate: row.ratePercent };
}

/** Names what changed, never the rate. */
async function announce(input: {
  workspaceId: string;
  userId: string;
  taxCodeId: string;
  code: string;
  change: "created" | "updated" | "deleted";
  changed?: string[];
}) {
  await publishEvent(TAX_CODES_CHANGED_EVENT, input);
}

// The driver's error is wrapped, so the code can be on its cause.
const isTaken = (error: unknown) => {
  const raised = error as { code?: string; cause?: { code?: string } };
  return (raised.cause?.code ?? raised.code) === "23505";
};

export async function createTaxCode(input: {
  workspaceId: string;
  userId: string;
  code: string;
  name: string;
  ratePercent: string;
  appliesTo?: TaxCodeUse;
}) {
  const [row] = await db
    .insert(taxCodeTable)
    .values({
      workspaceId: input.workspaceId,
      code: checkedCode(input.code),
      name: checkedName(input.name),
      ratePercent: checkedRate(input.ratePercent),
      appliesTo: input.appliesTo ?? "both",
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    throw new HTTPException(409, {
      message: `A tax code ${input.code.trim()} exists already.`,
    });
  }
  await announce({
    workspaceId: input.workspaceId,
    userId: input.userId,
    taxCodeId: row.id,
    code: row.code,
    change: "created",
  });
  return shapeTaxCode(row);
}

export async function updateTaxCode(input: {
  workspaceId: string;
  userId: string;
  taxCodeId: string;
  code?: string;
  name?: string;
  ratePercent?: string;
  appliesTo?: TaxCodeUse;
  active?: boolean;
}) {
  const values = {
    ...(input.code !== undefined ? { code: checkedCode(input.code) } : {}),
    ...(input.name !== undefined ? { name: checkedName(input.name) } : {}),
    ...(input.ratePercent !== undefined
      ? { ratePercent: checkedRate(input.ratePercent) }
      : {}),
    ...(input.appliesTo !== undefined ? { appliesTo: input.appliesTo } : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
    updatedBy: input.userId,
    updatedAt: new Date(),
  };
  let row: TaxCodeRow | undefined;
  try {
    [row] = await db
      .update(taxCodeTable)
      .set(values)
      .where(
        and(
          eq(taxCodeTable.workspaceId, input.workspaceId),
          eq(taxCodeTable.id, input.taxCodeId),
        ),
      )
      .returning();
  } catch (error) {
    if (isTaken(error)) {
      throw new HTTPException(409, {
        message: `A tax code ${input.code?.trim()} exists already.`,
      });
    }
    throw error;
  }
  if (!row) throw new HTTPException(404, { message: TAX_CODE_NOT_FOUND });
  await announce({
    workspaceId: input.workspaceId,
    userId: input.userId,
    taxCodeId: row.id,
    code: row.code,
    change: "updated",
    changed: (
      ["code", "name", "ratePercent", "appliesTo", "active"] as const
    ).filter((field) => input[field] !== undefined),
  });
  return shapeTaxCode(row);
}

/** Whether any document line names the code. */
async function taxCodeInUse(taxCodeId: string): Promise<boolean> {
  const tables = [
    salesQuoteLineTable,
    salesOrderLineTable,
    salesInvoiceLineTable,
    purchaseOrderLineTable,
    supplierBillLineTable,
  ] as const;
  for (const table of tables) {
    const [row] = await db
      .select({ id: table.id })
      .from(table)
      .where(eq(table.taxCodeId, taxCodeId))
      .limit(1);
    if (row) return true;
  }
  return false;
}

export async function deleteTaxCode({
  workspaceId,
  userId,
  taxCodeId,
}: {
  workspaceId: string;
  userId: string;
  taxCodeId: string;
}) {
  const [row] = await db
    .select({ id: taxCodeTable.id, code: taxCodeTable.code })
    .from(taxCodeTable)
    .where(
      and(
        eq(taxCodeTable.workspaceId, workspaceId),
        eq(taxCodeTable.id, taxCodeId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: TAX_CODE_NOT_FOUND });
  if (await taxCodeInUse(taxCodeId)) {
    throw new HTTPException(409, {
      message: `Tax code ${row.code} is on documents. Turn it off instead.`,
    });
  }
  await db.delete(taxCodeTable).where(eq(taxCodeTable.id, taxCodeId));
  await announce({
    workspaceId,
    userId,
    taxCodeId,
    code: row.code,
    change: "deleted",
  });
  return { id: taxCodeId };
}
