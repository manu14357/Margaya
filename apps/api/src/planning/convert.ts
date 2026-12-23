import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  type PlannedOrderKind,
  plannedOrderTable,
  planningActionTable,
  purchaseOrderLineTable,
} from "../database/schema";
import { createPurchaseOrder } from "../purchase-order/create";
import { itemsWithConfiguredDemand } from "../sales-order/configured-demand";
import type { PostingContext, Transaction } from "../utils/posting";
import { createWorkOrder, prepareOrderTask } from "../work-order/service";
import { lockPlanning } from "./platform";

// Turning planned orders into real ones, through Production's and
// Purchasing's own create functions, so every check of theirs applies. A
// made item becomes a draft work order; bought items become one draft
// purchase order per supplier and site, a line per planned order.

export type PlannedRow = typeof plannedOrderTable.$inferSelect;

/**
 * What the caller may create, worked out per request: null, or why not. New
 * work orders go to one project, where the caller needs rights as well.
 */
export type ConvertRights = {
  makeRefusal: string | null;
  buyRefusal: string | null;
  projectId: string | null;
};

export type ConvertOutcome = {
  id: string;
  outcome: "converted" | "skipped" | "failed";
  /** The order it became: WO-12 or PO-7. */
  order: {
    type: "work_order" | "purchase_order";
    id: string;
    number: string;
  } | null;
  message: string | null;
};

const refused = (id: string, message: string): ConvertOutcome => ({
  id,
  outcome: "skipped",
  order: null,
  message,
});

/** Runs `work` in one transaction under the planning lock, then its after-commit steps. */
export async function inPlanningTransaction<Result>(
  workspaceId: string,
  work: (context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const steps: Array<() => unknown> = [];
  const result = await db.transaction(async (tx) => {
    steps.length = 0;
    await lockPlanning(tx, workspaceId);
    return work({ tx, afterCommit: (step) => steps.push(step) });
  });
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error("Planning: a step after commit failed", error);
    }
  }
  return result;
}

async function lockPlanned(
  tx: Transaction,
  workspaceId: string,
  ids: readonly string[],
) {
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(plannedOrderTable)
    .where(
      and(
        eq(plannedOrderTable.workspaceId, workspaceId),
        inArray(plannedOrderTable.id, [...ids]),
      ),
    )
    .orderBy(asc(plannedOrderTable.id))
    .for("update");
}

/** Marks the planned order converted and its open worklist lines applied. */
async function markConverted(
  tx: Transaction,
  input: {
    plannedId: string;
    userId: string;
    workOrderId?: string;
    purchaseOrderLineId?: string;
  },
) {
  const now = new Date();
  await tx
    .update(plannedOrderTable)
    .set({
      status: "converted",
      workOrderId: input.workOrderId ?? null,
      purchaseOrderLineId: input.purchaseOrderLineId ?? null,
      convertedBy: input.userId,
      convertedAt: now,
      updatedAt: now,
    })
    .where(eq(plannedOrderTable.id, input.plannedId));
  await tx
    .update(planningActionTable)
    .set({ status: "applied", decidedBy: input.userId, decidedAt: now })
    .where(
      and(
        eq(planningActionTable.plannedOrderId, input.plannedId),
        inArray(planningActionTable.kind, ["order", "make"]),
        eq(planningActionTable.status, "open"),
      ),
    );
}

const refusalFor = (kind: PlannedOrderKind, rights: ConvertRights) =>
  kind === "make" ? rights.makeRefusal : rights.buyRefusal;

/**
 * Converts planned orders. Each made item is its own transaction; bought
 * items of one supplier and site share one. A refusal of one leaves the
 * others standing.
 */
export async function convertPlannedOrders(input: {
  workspaceId: string;
  userId: string;
  ids: readonly string[];
  rights: ConvertRights;
}): Promise<ConvertOutcome[]> {
  const { workspaceId, userId, rights } = input;
  const ids = [...new Set(input.ids)];
  const rows = await db
    .select()
    .from(plannedOrderTable)
    .where(
      and(
        eq(plannedOrderTable.workspaceId, workspaceId),
        inArray(plannedOrderTable.id, ids),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const outcomes = new Map<string, ConvertOutcome>();
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) outcomes.set(id, refused(id, "Planned order not found"));
    else if (row.status === "converted") {
      outcomes.set(id, refused(id, "Already turned into an order"));
    } else if (refusalFor(row.kind, rights) !== null) {
      outcomes.set(id, refused(id, refusalFor(row.kind, rights) as string));
    } else if (row.kind === "buy" && !row.supplierId) {
      outcomes.set(id, refused(id, "Choose a supplier first"));
    }
  }
  // An order for chosen options comes from its sales order line.
  const configured = await itemsWithConfiguredDemand(
    db,
    workspaceId,
    rows.map((row) => row.itemId),
  );
  for (const row of rows) {
    if (!outcomes.has(row.id) && configured.has(row.itemId)) {
      outcomes.set(
        row.id,
        refused(
          row.id,
          "A sales order has this item with chosen options. Start the work from that sales order, so it gets the right parts and steps.",
        ),
      );
    }
  }
  const open = ids.flatMap((id) => {
    const row = byId.get(id);
    return row && !outcomes.has(id) ? [row] : [];
  });

  // Made items: one draft work order each.
  const made = open.filter((row) => row.kind === "make");
  if (made.length > 0) {
    // The project the caller's rights were checked in, whatever the setting
    // says by now.
    const projectId = rights.projectId ?? undefined;
    const prepared = projectId
      ? await prepareOrderTask(db, {
          projectId,
          userId,
        }).catch(() => undefined)
      : undefined;
    for (const row of made) {
      try {
        const order = await inPlanningTransaction(
          workspaceId,
          async (context) => {
            const [locked] = await lockPlanned(context.tx, workspaceId, [
              row.id,
            ]);
            if (!locked || locked.status === "converted") return null;
            const created = await createWorkOrder(context, {
              workspaceId,
              userId,
              itemId: locked.itemId,
              quantity: locked.quantity,
              siteId: locked.siteId,
              startDate: locked.releaseDate,
              dueDate: locked.dueDate,
              reference: "Planning",
              ...(projectId ? { projectId } : {}),
              ...(prepared ? { prepared } : {}),
            });
            await markConverted(context.tx, {
              plannedId: locked.id,
              userId,
              workOrderId: created.id,
            });
            return created;
          },
        );
        outcomes.set(
          row.id,
          order
            ? {
                id: row.id,
                outcome: "converted",
                order: {
                  type: "work_order",
                  id: order.id,
                  number: order.number,
                },
                message: null,
              }
            : refused(row.id, "Already turned into an order"),
        );
      } catch (error) {
        outcomes.set(row.id, failed(row.id, error));
      }
    }
  }

  // Bought items: one draft purchase order per supplier and site.
  const groups = new Map<string, PlannedRow[]>();
  for (const row of open.filter((one) => one.kind === "buy")) {
    const key = `${row.supplierId}|${row.siteId}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    const first = group[0] as PlannedRow;
    try {
      const made = await inPlanningTransaction(workspaceId, async (context) => {
        const locked = (
          await lockPlanned(
            context.tx,
            workspaceId,
            group.map(({ id }) => id),
          )
        ).filter((row) => row.status !== "converted");
        if (locked.length === 0) return null;
        const units = new Map(
          (
            await context.tx
              .select({ id: itemTable.id, unitId: itemTable.unitId })
              .from(itemTable)
              .where(
                inArray(
                  itemTable.id,
                  locked.map((row) => row.itemId),
                ),
              )
          ).map((row) => [row.id, row.unitId]),
        );
        const created = await createPurchaseOrder(context, {
          workspaceId,
          userId,
          supplierId: first.supplierId as string,
          shipToSiteId: first.siteId,
          requiredDate: locked.map((row) => row.dueDate).sort()[0],
          lines: locked.map((row) => ({
            itemId: row.itemId,
            quantity: row.quantity,
            unitId: units.get(row.itemId) ?? null,
            requiredDate: row.dueDate,
          })),
        });
        const lines = await context.tx
          .select({ id: purchaseOrderLineTable.id })
          .from(purchaseOrderLineTable)
          .where(eq(purchaseOrderLineTable.orderId, created.id))
          .orderBy(asc(purchaseOrderLineTable.position));
        for (const [index, row] of locked.entries()) {
          await markConverted(context.tx, {
            plannedId: row.id,
            userId,
            purchaseOrderLineId: lines[index]?.id,
          });
        }
        return { created, ids: locked.map((row) => row.id) };
      });
      for (const row of group) {
        outcomes.set(
          row.id,
          made?.ids.includes(row.id)
            ? {
                id: row.id,
                outcome: "converted",
                order: {
                  type: "purchase_order",
                  id: made.created.id,
                  number: made.created.number,
                },
                message: null,
              }
            : refused(row.id, "Already turned into an order"),
        );
      }
    } catch (error) {
      for (const row of group) outcomes.set(row.id, failed(row.id, error));
    }
  }
  return ids.map(
    (id) => outcomes.get(id) ?? refused(id, "Planned order not found"),
  );
}

function failed(id: string, error: unknown): ConvertOutcome {
  if (error instanceof HTTPException) {
    return { id, outcome: "failed", order: null, message: error.message };
  }
  console.error(`Planning: converting planned order ${id} failed`, error);
  return {
    id,
    outcome: "failed",
    order: null,
    message: "Could not create the order",
  };
}
