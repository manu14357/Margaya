import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  type PlanningActionKind,
  type PlanningActionStatus,
  type PlanningReason,
  plannedOrderTable,
  planningActionTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  siteTable,
  supplierTable,
  taskTable,
  unitTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { escapeLikePattern } from "../search/like-pattern";
import { updateOrder } from "../work-order/edit";
import {
  type ConvertOutcome,
  type ConvertRights,
  convertPlannedOrders,
  inPlanningTransaction,
} from "./convert";
import { daysBetween } from "./dates";
import {
  hiddenOrders,
  maskReason,
  type PlanningReader,
  type ProjectSight,
  reasonOrders,
  visibleAction,
} from "./grid";
import { publishPlanningChange } from "./platform";
import {
  MAX_ROWS,
  PLANNING_DECIDED_EVENT,
  type PlanningDecidedEvent,
} from "./types";

// The planner's worklist: list, apply, dismiss, reopen. Applying an
// "order" or "make" turns its planned order into a real order; moving or
// cancelling a planned order changes it; moving a work order changes its
// dates through Production. A purchase line or a work order already under
// way is changed on the order itself, so those lines say so instead.

export type ActionFilter = {
  /** One line of the worklist. */
  id?: string;
  status?: PlanningActionStatus | "all";
  kind?: PlanningActionKind;
  siteId?: string;
  itemId?: string;
  q?: string;
};

const text = (value: string | null) =>
  value === null ? null : Number(value).toString();

/** What a line acts on, and whether Apply can do it here. */
export type ActionTargetView = {
  type: "planned_order" | "work_order" | "purchase_order";
  id: string;
  number: string | null;
  status: string;
};

/** A reason's names the reader may not see become blank; its numbers stay. */
function maskActionReason(
  reader: PlanningReader,
  hidden: ReadonlySet<string>,
  reason: PlanningReason | null,
  target: ActionTargetView | null,
): PlanningReason | null {
  const masked = maskReason(reader, hidden, reason);
  return masked && target?.type === "purchase_order" && !reader.purchaseOrders
    ? { ...masked, params: { ...masked.params, order: "" } }
    : masked;
}

export async function listActions(
  reader: PlanningReader,
  filter: ActionFilter,
) {
  const { workspaceId } = reader;
  const actions = planningActionTable;
  const status = filter.status ?? "open";
  const q = filter.q?.trim();
  const rows = await db
    .select({
      action: actions,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      unitCode: unitTable.code,
      siteName: siteTable.name,
      planned: {
        id: plannedOrderTable.id,
        status: plannedOrderTable.status,
        kind: plannedOrderTable.kind,
        releaseDate: plannedOrderTable.releaseDate,
        supplierId: plannedOrderTable.supplierId,
      },
      supplierName: supplierTable.name,
      workOrder: {
        id: workOrderTable.id,
        number: workOrderTable.number,
        status: workOrderTable.status,
      },
      purchase: {
        id: purchaseOrderTable.id,
        number: purchaseOrderTable.number,
        status: purchaseOrderTable.status,
      },
    })
    .from(actions)
    .innerJoin(itemTable, eq(itemTable.id, actions.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(siteTable, eq(siteTable.id, actions.siteId))
    .leftJoin(
      plannedOrderTable,
      eq(plannedOrderTable.id, actions.plannedOrderId),
    )
    .leftJoin(supplierTable, eq(supplierTable.id, plannedOrderTable.supplierId))
    .leftJoin(workOrderTable, eq(workOrderTable.id, actions.workOrderId))
    .leftJoin(
      purchaseOrderLineTable,
      eq(purchaseOrderLineTable.id, actions.purchaseOrderLineId),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .where(
      and(
        eq(actions.workspaceId, workspaceId),
        visibleAction(reader),
        status === "all" ? undefined : eq(actions.status, status),
        filter.id ? eq(actions.id, filter.id) : undefined,
        filter.kind ? eq(actions.kind, filter.kind) : undefined,
        filter.siteId ? eq(actions.siteId, filter.siteId) : undefined,
        filter.itemId ? eq(actions.itemId, filter.itemId) : undefined,
        q
          ? or(
              ilike(itemTable.number, `%${escapeLikePattern(q)}%`),
              ilike(itemTable.name, `%${escapeLikePattern(q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(
      sql`${actions.suggestedDate} asc nulls last`,
      asc(itemTable.number),
      desc(actions.createdAt),
      asc(actions.id),
    )
    .limit(MAX_ROWS + 1);
  const counts = await db
    .select({ status: actions.status, count: sql<number>`count(*)::int` })
    .from(actions)
    .where(and(eq(actions.workspaceId, workspaceId), visibleAction(reader)))
    .groupBy(actions.status);
  const hidden = await hiddenOrders(
    reader,
    rows.flatMap(({ action }) => reasonOrders(action.reason)),
  );
  return {
    actions: rows.slice(0, MAX_ROWS).map((row) => {
      const { action } = row;
      let target: ActionTargetView | null = null;
      if (row.planned?.id) {
        target = {
          type: "planned_order",
          id: row.planned.id,
          number: null,
          status: row.planned.status,
        };
      } else if (row.workOrder?.id) {
        target = {
          type: "work_order",
          id: row.workOrder.id,
          number: row.workOrder.number,
          status: row.workOrder.status,
        };
      } else if (row.purchase?.id) {
        target = {
          type: "purchase_order",
          id: row.purchase.id,
          number: reader.purchaseOrders ? row.purchase.number : null,
          status: row.purchase.status,
        };
      }
      return {
        id: action.id,
        kind: action.kind,
        status: action.status,
        item: {
          id: action.itemId,
          number: row.itemNumber,
          revision: row.itemRevision,
          name: row.itemName,
          unit: row.unitCode,
        },
        site: { id: action.siteId, name: row.siteName },
        quantity: text(action.quantity),
        currentDate: action.currentDate,
        suggestedDate: action.suggestedDate,
        latestOrderDate: row.planned?.releaseDate ?? null,
        supplier:
          row.planned?.supplierId && row.supplierName
            ? { id: row.planned.supplierId, name: row.supplierName }
            : null,
        reason: maskActionReason(reader, hidden, action.reason, target),
        target,
        appliable: appliable(action.kind, target),
        decidedAt: action.decidedAt,
      };
    }),
    more: rows.length > MAX_ROWS,
    counts: {
      open: counts.find((c) => c.status === "open")?.count ?? 0,
      dismissed: counts.find((c) => c.status === "dismissed")?.count ?? 0,
      applied: counts.find((c) => c.status === "applied")?.count ?? 0,
    },
  };
}

/** Whether Apply can do it here, or the order itself has to change. */
export function appliable(
  kind: PlanningActionKind,
  target: Pick<ActionTargetView, "type" | "status"> | null,
): boolean {
  if (!target) return false;
  if (target.type === "planned_order") return target.status !== "converted";
  if (target.type === "work_order") {
    return (
      (kind === "expedite" || kind === "defer") &&
      (target.status === "draft" || target.status === "released")
    );
  }
  return false;
}

export type ApplyOutcome = {
  id: string;
  outcome: "applied" | "skipped" | "failed";
  message: string | null;
  order: ConvertOutcome["order"];
};

type ActionRow = typeof planningActionTable.$inferSelect;

async function claim(
  workspaceId: string,
  ids: readonly string[],
  sight: ProjectSight,
) {
  if (ids.length === 0) return [];
  return db
    .select({
      action: planningActionTable,
      workOrderStatus: workOrderTable.status,
      workOrderProjectId: taskTable.projectId,
    })
    .from(planningActionTable)
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, planningActionTable.workOrderId),
    )
    .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(planningActionTable.workspaceId, workspaceId),
        inArray(planningActionTable.id, [...ids]),
        visibleAction(sight),
      ),
    );
}

async function markApplied(
  workspaceId: string,
  actionId: string,
  userId: string,
) {
  await db
    .update(planningActionTable)
    .set({ status: "applied", decidedBy: userId, decidedAt: new Date() })
    .where(
      and(
        eq(planningActionTable.workspaceId, workspaceId),
        eq(planningActionTable.id, actionId),
        eq(planningActionTable.status, "open"),
      ),
    );
}

async function movePlanned(
  workspaceId: string,
  action: ActionRow,
  userId: string,
): Promise<string | null> {
  return inPlanningTransaction(workspaceId, async ({ tx }) => {
    const [current] = await tx
      .select({ status: planningActionTable.status })
      .from(planningActionTable)
      .where(eq(planningActionTable.id, action.id))
      .for("update");
    if (current?.status !== "open") return "Someone else did this already";
    const [planned] = await tx
      .select()
      .from(plannedOrderTable)
      .where(eq(plannedOrderTable.id, action.plannedOrderId as string))
      .for("update");
    if (!planned || planned.status === "converted") {
      return "Already turned into an order";
    }
    const now = new Date();
    await tx
      .update(planningActionTable)
      .set({ status: "applied", decidedBy: userId, decidedAt: now })
      .where(eq(planningActionTable.id, action.id));
    if (action.kind === "cancel") {
      // The worklist line keeps no link to what is gone.
      await tx
        .update(planningActionTable)
        .set({ plannedOrderId: null })
        .where(eq(planningActionTable.plannedOrderId, planned.id));
      await tx
        .delete(plannedOrderTable)
        .where(eq(plannedOrderTable.id, planned.id));
      return null;
    }
    const due = action.suggestedDate ?? planned.dueDate;
    const lead = daysBetween(planned.releaseDate, planned.dueDate);
    const release = new Date(Date.parse(`${due}T00:00:00Z`) - lead * 86_400_000)
      .toISOString()
      .slice(0, 10);
    // A person decided its date: it stays as it is from now on.
    await tx
      .update(plannedOrderTable)
      .set({
        dueDate: due,
        releaseDate: release,
        status: "firm",
        firmedBy: userId,
        firmedAt: now,
        updatedAt: now,
      })
      .where(eq(plannedOrderTable.id, planned.id));
    return null;
  });
}

/** Applies each line on its own; one refused leaves the others standing. */
export async function applyActions(input: {
  workspaceId: string;
  userId: string;
  ids: readonly string[];
  rights: ConvertRights & {
    updateWorkOrders: boolean;
    /** Projects where their role changes no work orders. */
    noUpdateProjectIds: readonly string[];
  };
  /** Lines about orders in projects they can't see are left alone. */
  sight: ProjectSight;
}): Promise<ApplyOutcome[]> {
  const { workspaceId, userId, rights } = input;
  const ids = [...new Set(input.ids)];
  const rows = new Map(
    (await claim(workspaceId, ids, input.sight)).map((row) => [
      row.action.id,
      row,
    ]),
  );
  const outcomes: ApplyOutcome[] = [];
  const skip = (id: string, message: string): ApplyOutcome => ({
    id,
    outcome: "skipped",
    message,
    order: null,
  });
  const converting: { actionId: string; plannedId: string }[] = [];
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) {
      outcomes.push(skip(id, "Suggestion not found"));
      continue;
    }
    const { action } = row;
    if (action.status !== "open") {
      outcomes.push(skip(id, "Someone else did this already"));
      continue;
    }
    try {
      if (action.plannedOrderId) {
        if (action.kind === "order" || action.kind === "make") {
          converting.push({ actionId: id, plannedId: action.plannedOrderId });
          continue;
        }
        const refusal = await movePlanned(workspaceId, action, userId);
        outcomes.push(
          refusal
            ? skip(id, refusal)
            : { id, outcome: "applied", message: null, order: null },
        );
        continue;
      }
      const target = action.workOrderId
        ? { type: "work_order" as const, status: row.workOrderStatus ?? "" }
        : action.purchaseOrderLineId
          ? { type: "purchase_order" as const, status: "" }
          : null;
      if (!appliable(action.kind, target) || !action.workOrderId) {
        outcomes.push(skip(id, "Change this on the order itself"));
        continue;
      }
      if (!rights.updateWorkOrders) {
        outcomes.push(skip(id, "You can't change work orders"));
        continue;
      }
      if (
        row.workOrderProjectId &&
        rights.noUpdateProjectIds.includes(row.workOrderProjectId)
      ) {
        outcomes.push(
          skip(id, "Your role can't change work orders in this project"),
        );
        continue;
      }
      const [order] = await db
        .select({
          startDate: workOrderTable.startDate,
          dueDate: workOrderTable.dueDate,
        })
        .from(workOrderTable)
        .where(eq(workOrderTable.id, action.workOrderId))
        .limit(1);
      const due = action.suggestedDate;
      if (!order || !due) {
        outcomes.push(skip(id, "Suggestion not found"));
        continue;
      }
      // The start moves with the due date, so the time to make it stays.
      const span =
        order.startDate && order.dueDate
          ? daysBetween(order.startDate, order.dueDate)
          : null;
      const start =
        span === null
          ? order.startDate
          : new Date(Date.parse(`${due}T00:00:00Z`) - span * 86_400_000)
              .toISOString()
              .slice(0, 10);
      await updateOrder({
        workspaceId,
        userId,
        orderId: action.workOrderId,
        patch: {
          dueDate: due,
          ...(start && start <= due ? { startDate: start } : {}),
        },
      });
      await markApplied(workspaceId, id, userId);
      outcomes.push({ id, outcome: "applied", message: null, order: null });
    } catch (error) {
      outcomes.push({
        id,
        outcome: "failed",
        message:
          error instanceof HTTPException
            ? error.message
            : "Could not apply this suggestion",
        order: null,
      });
      if (!(error instanceof HTTPException)) {
        console.error(`Planning: applying action ${id} failed`, error);
      }
    }
  }
  if (converting.length > 0) {
    const converted = await convertPlannedOrders({
      workspaceId,
      userId,
      ids: converting.map(({ plannedId }) => plannedId),
      rights,
    });
    const byPlanned = new Map(converted.map((one) => [one.id, one]));
    for (const { actionId, plannedId } of converting) {
      const one = byPlanned.get(plannedId);
      outcomes.push({
        id: actionId,
        outcome:
          one?.outcome === "converted"
            ? "applied"
            : (one?.outcome ?? "skipped"),
        message: one?.message ?? null,
        order: one?.order ?? null,
      });
    }
  }
  const applied = outcomes.filter((one) => one.outcome === "applied").length;
  if (applied > 0) {
    await publishEvent(PLANNING_DECIDED_EVENT, {
      workspaceId,
      userId,
      decision: "applied",
      count: applied,
    } satisfies PlanningDecidedEvent);
  }
  await publishPlanningChange({ workspaceId, recordType: "planning_action" });
  // Keep the order of the request.
  const order = new Map(ids.map((id, index) => [id, index]));
  return outcomes.sort(
    (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
  );
}

/** Dismisses or reopens lines; counts how many changed. */
export async function decideActions(input: {
  workspaceId: string;
  userId: string;
  ids: readonly string[];
  decision: "dismissed" | "reopened";
  sight: ProjectSight;
}): Promise<{ changed: number }> {
  const { workspaceId, userId, decision } = input;
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) return { changed: 0 };
  const changed = await inPlanningTransaction(workspaceId, async ({ tx }) => {
    const where = and(
      eq(planningActionTable.workspaceId, workspaceId),
      inArray(planningActionTable.id, ids),
      visibleAction(input.sight),
      eq(
        planningActionTable.status,
        decision === "dismissed" ? "open" : "dismissed",
      ),
    );
    const rows =
      decision === "dismissed"
        ? await tx
            .update(planningActionTable)
            .set({
              status: "dismissed",
              decidedBy: userId,
              decidedAt: new Date(),
              dismissedQuantity: sql`${planningActionTable.quantity}`,
              dismissedDate: sql`${planningActionTable.suggestedDate}`,
            })
            .where(where)
            .returning({ id: planningActionTable.id })
        : await tx
            .update(planningActionTable)
            .set({
              status: "open",
              decidedBy: null,
              decidedAt: null,
              dismissedQuantity: null,
              dismissedDate: null,
            })
            .where(where)
            .returning({ id: planningActionTable.id });
    return rows.length;
  });
  if (changed > 0) {
    await publishEvent(PLANNING_DECIDED_EVENT, {
      workspaceId,
      userId,
      decision,
      count: changed,
    } satisfies PlanningDecidedEvent);
    await publishPlanningChange({ workspaceId, recordType: "planning_action" });
  }
  return { changed };
}
