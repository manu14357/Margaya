import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import {
  controlledDocumentLinkTable,
  fmeaTable,
  inspectionLotTable,
  inspectionPlanTable,
  itemMethodOperationTable,
  itemMethodTable,
} from "../database/schema";

// An inspection plan, a document link and an FMEA name one operation of one
// method version. The same operation keeps its lineage in every copy, so
// they follow the version that becomes active, and work on an order made
// from the version before still finds its plan.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The lineage of an operation, as a subquery. */
export const lineageOf = (operationId: string) =>
  sql`(select ${itemMethodOperationTable.lineageId} from ${itemMethodOperationTable} where ${itemMethodOperationTable.id} = ${operationId})`;

/**
 * Moves the item's operation plans, document links and FMEAs to the same
 * operations of the version that was just made active. One that already has
 * a plan (or the link) of its own keeps it.
 */
export async function followActiveMethod(
  tx: Tx,
  input: { itemId: string; methodId: string; previousMethodId: string | null },
): Promise<void> {
  const operations = await tx
    .select({
      id: itemMethodOperationTable.id,
      methodId: itemMethodOperationTable.methodId,
      lineageId: itemMethodOperationTable.lineageId,
    })
    .from(itemMethodOperationTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .where(eq(itemMethodTable.itemId, input.itemId))
    .orderBy(asc(itemMethodOperationTable.position));
  const current = new Map<string, string>();
  for (const row of operations) {
    if (row.methodId === input.methodId && !current.has(row.lineageId)) {
      current.set(row.lineageId, row.id);
    }
  }
  /** An operation of another version, and its place in this one. */
  const target = new Map<string, string>();
  for (const row of operations) {
    const id = current.get(row.lineageId);
    if (row.methodId !== input.methodId && id) target.set(row.id, id);
  }
  if (target.size === 0) return;
  const all = [...target.keys(), ...target.values()];

  const plans = await tx
    .select({
      id: inspectionPlanTable.id,
      status: inspectionPlanTable.status,
      operationId: inspectionPlanTable.operationId,
    })
    .from(inspectionPlanTable)
    .innerJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, inspectionPlanTable.operationId),
    )
    .where(
      and(
        eq(inspectionPlanTable.itemId, input.itemId),
        inArray(inspectionPlanTable.status, ["draft", "active"]),
        inArray(inspectionPlanTable.operationId, all),
      ),
    )
    // The version in use until now goes first when two claim one operation.
    .orderBy(
      desc(
        sql`(${itemMethodOperationTable.methodId} = ${input.previousMethodId ?? ""})`,
      ),
      desc(inspectionPlanTable.activatedAt),
    )
    .for("update", { of: inspectionPlanTable });
  const planned = new Set(
    plans.flatMap((row) =>
      row.status === "active" && row.operationId && !target.has(row.operationId)
        ? row.operationId
        : [],
    ),
  );
  for (const plan of plans) {
    const operationId = target.get(plan.operationId ?? "");
    if (!operationId) continue;
    if (plan.status === "active") {
      if (planned.has(operationId)) continue;
      planned.add(operationId);
    }
    await tx
      .update(inspectionPlanTable)
      .set({ operationId })
      .where(eq(inspectionPlanTable.id, plan.id));
  }

  const links = await tx
    .select({
      id: controlledDocumentLinkTable.id,
      documentId: controlledDocumentLinkTable.documentId,
      operationId: controlledDocumentLinkTable.operationId,
    })
    .from(controlledDocumentLinkTable)
    .where(inArray(controlledDocumentLinkTable.operationId, all))
    .orderBy(asc(controlledDocumentLinkTable.createdAt))
    .for("update");
  const linked = new Set(
    links.map((row) => `${row.documentId}|${row.operationId}`),
  );
  for (const link of links) {
    const operationId = target.get(link.operationId ?? "");
    if (!operationId) continue;
    const key = `${link.documentId}|${operationId}`;
    const own = eq(controlledDocumentLinkTable.id, link.id);
    if (linked.has(key)) {
      // The document names the new operation already.
      await tx.delete(controlledDocumentLinkTable).where(own);
    } else {
      linked.add(key);
      await tx
        .update(controlledDocumentLinkTable)
        .set({ operationId })
        .where(own);
    }
  }

  const fmeas = await tx
    .select({ id: fmeaTable.id, operationId: fmeaTable.operationId })
    .from(fmeaTable)
    .where(inArray(fmeaTable.operationId, [...target.keys()]))
    .for("update");
  for (const fmea of fmeas) {
    await tx
      .update(fmeaTable)
      .set({ operationId: target.get(fmea.operationId ?? "") })
      .where(eq(fmeaTable.id, fmea.id));
  }
}

/**
 * Before operations of a draft version are deleted: refuses (409) while an
 * inspection plan checks one. A plan that was archived before it had any lot
 * goes with them.
 */
export async function releaseOperations(
  tx: Tx,
  from: { methodId: string } | { operationId: string },
): Promise<void> {
  const operation =
    "methodId" in from
      ? eq(itemMethodOperationTable.methodId, from.methodId)
      : eq(itemMethodOperationTable.id, from.operationId);
  const plans = await tx
    .select({
      id: inspectionPlanTable.id,
      number: inspectionPlanTable.number,
      status: inspectionPlanTable.status,
      hasLots: sql<boolean>`exists (select 1 from ${inspectionLotTable} where ${inspectionLotTable.planId} = ${inspectionPlanTable.id})`,
    })
    .from(inspectionPlanTable)
    .innerJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, inspectionPlanTable.operationId),
    )
    .where(operation)
    .orderBy(asc(inspectionPlanTable.number))
    .for("update", { of: inspectionPlanTable });
  const used = plans.find((row) => row.hasLots);
  if (used) {
    throw new HTTPException(409, {
      message: `Inspection plan ${used.number} has inspection lots for an operation of this version, so it can't be deleted.`,
    });
  }
  const open = plans.find((row) => row.status !== "archived");
  if (open) {
    throw new HTTPException(409, {
      message: `Inspection plan ${open.number} checks an operation of this version. ${
        open.status === "draft" ? "Delete" : "Archive"
      } the plan first.`,
    });
  }
  if (plans.length > 0) {
    await tx.delete(inspectionPlanTable).where(
      and(
        inArray(
          inspectionPlanTable.id,
          plans.map((row) => row.id),
        ),
        ne(inspectionPlanTable.status, "active"),
      ),
    );
  }
}
