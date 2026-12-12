import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type SalesReasonKind,
  salesOpportunityTable,
  salesQuoteLineTable,
  salesQuoteTable,
  salesReasonTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { isUniqueViolation, requiredLine } from "../supplier/clean";
import { salesSettingsChanged } from "./settings";

// Why a line wasn't quoted and why a deal was lost: short lists the
// workspace keeps, offered wherever someone has to say why.

type Caller = { workspaceId: string; userId: string };

const MAX_REASONS = 200;
const MAX_NAME = 120;

export async function listSalesReasons(workspaceId: string) {
  const reasons = await db
    .select({
      id: salesReasonTable.id,
      kind: salesReasonTable.kind,
      name: salesReasonTable.name,
      active: salesReasonTable.active,
      position: salesReasonTable.position,
    })
    .from(salesReasonTable)
    .where(eq(salesReasonTable.workspaceId, workspaceId))
    .orderBy(
      asc(salesReasonTable.kind),
      asc(salesReasonTable.position),
      asc(sql`lower(${salesReasonTable.name})`),
    );
  return { reasons };
}

/** A reason of this workspace and kind that may be chosen, or a 400. */
export async function assertSalesReason(
  executor: Executor,
  workspaceId: string,
  kind: SalesReasonKind,
  reasonId: string,
) {
  const [reason] = await executor
    .select({ id: salesReasonTable.id, name: salesReasonTable.name })
    .from(salesReasonTable)
    .where(
      and(
        eq(salesReasonTable.id, reasonId),
        eq(salesReasonTable.workspaceId, workspaceId),
        eq(salesReasonTable.kind, kind),
      ),
    )
    .limit(1);
  if (!reason) {
    throw new HTTPException(400, { message: "Choose a reason from the list" });
  }
  return reason;
}

async function nameIsFree<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "A reason with this name exists already",
      });
    }
    throw error;
  }
}

export async function createSalesReason(
  call: Caller,
  input: { kind: SalesReasonKind; name: string },
) {
  const { workspaceId } = call;
  const [known] = await db
    .select({
      count: sql<number>`count(*)::int`,
      last: sql<number>`coalesce(max(${salesReasonTable.position}), 0)::int`,
    })
    .from(salesReasonTable)
    .where(eq(salesReasonTable.workspaceId, workspaceId));
  if ((known?.count ?? 0) >= MAX_REASONS) {
    throw new HTTPException(409, {
      message: `A workspace has at most ${MAX_REASONS} reasons`,
    });
  }
  await nameIsFree(
    db.insert(salesReasonTable).values({
      workspaceId,
      kind: input.kind,
      name: requiredLine(input.name, "name", MAX_NAME),
      position: (known?.last ?? 0) + 1,
    }),
  );
  await salesSettingsChanged(call, ["reasons"]);
  return listSalesReasons(workspaceId);
}

const reasonIs = (workspaceId: string, reasonId: string) =>
  and(
    eq(salesReasonTable.id, reasonId),
    eq(salesReasonTable.workspaceId, workspaceId),
  );

export async function updateSalesReason(
  call: Caller,
  reasonId: string,
  patch: { name?: string; active?: boolean; position?: number },
) {
  const [row] = await nameIsFree(
    db
      .update(salesReasonTable)
      .set({
        ...patch,
        ...(patch.name === undefined
          ? {}
          : { name: requiredLine(patch.name, "name", MAX_NAME) }),
        updatedAt: new Date(),
      })
      .where(reasonIs(call.workspaceId, reasonId))
      .returning({ id: salesReasonTable.id }),
  );
  if (!row) throw new HTTPException(404, { message: "Reason not found" });
  await salesSettingsChanged(call, ["reasons"]);
  return listSalesReasons(call.workspaceId);
}

/** Only a reason nothing used; a used one is turned off instead. */
export async function deleteSalesReason(call: Caller, reasonId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: salesReasonTable.id })
      .from(salesReasonTable)
      .where(reasonIs(call.workspaceId, reasonId))
      .for("update");
    if (!row) throw new HTTPException(404, { message: "Reason not found" });
    const used = await tx.execute(sql`
      select 1 where
        exists (select 1 from ${salesOpportunityTable} where ${salesOpportunityTable.lostReasonId} = ${reasonId})
        or exists (select 1 from ${salesQuoteTable} where ${salesQuoteTable.lostReasonId} = ${reasonId})
        or exists (select 1 from ${salesQuoteLineTable} where ${salesQuoteLineTable.noQuoteReasonId} = ${reasonId})`);
    if (used.rows.length > 0) {
      throw new HTTPException(409, {
        message: "This reason is in use. Turn it off instead.",
      });
    }
    await tx.delete(salesReasonTable).where(eq(salesReasonTable.id, reasonId));
  });
  await salesSettingsChanged(call, ["reasons"]);
  return listSalesReasons(call.workspaceId);
}
