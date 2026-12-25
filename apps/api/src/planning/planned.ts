import { and, asc, eq, ilike, inArray, ne, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  type PlannedOrderKind,
  type PlannedOrderStatus,
  plannedOrderTable,
  planningActionTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  siteTable,
  supplierTable,
  unitTable,
  workOrderTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { assertQuantityFitsUnit } from "../unit/service";
import { inPlanningTransaction } from "./convert";
import { daysBetween, isDay } from "./dates";
import {
  hiddenOrders,
  maskReason,
  type PlanningReader,
  reasonOrders,
} from "./grid";
import { publishPlanningChange } from "./platform";
import { MAX_ROWS } from "./types";

// Planned orders as people see and change them. A change by hand firms the
// order, so the next run keeps it; "unfirm" hands it back to the run.

export type PlannedFilter = {
  status?: PlannedOrderStatus | "open";
  kind?: PlannedOrderKind;
  siteId?: string;
  q?: string;
};

const text = (value: string) => Number(value).toString();

export async function listPlanned(
  reader: PlanningReader,
  filter: PlannedFilter,
) {
  const { workspaceId } = reader;
  const status = filter.status ?? "open";
  const q = filter.q?.trim();
  const rows = await db
    .select({
      planned: plannedOrderTable,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      unit: unitTable.code,
      siteName: siteTable.name,
      supplierName: supplierTable.name,
      workOrderNumber: workOrderTable.number,
      purchaseOrderId: purchaseOrderTable.id,
      purchaseOrderNumber: purchaseOrderTable.number,
    })
    .from(plannedOrderTable)
    .innerJoin(itemTable, eq(itemTable.id, plannedOrderTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(siteTable, eq(siteTable.id, plannedOrderTable.siteId))
    .leftJoin(supplierTable, eq(supplierTable.id, plannedOrderTable.supplierId))
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, plannedOrderTable.workOrderId),
    )
    .leftJoin(
      purchaseOrderLineTable,
      eq(purchaseOrderLineTable.id, plannedOrderTable.purchaseOrderLineId),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .where(
      and(
        eq(plannedOrderTable.workspaceId, workspaceId),
        status === "open"
          ? ne(plannedOrderTable.status, "converted")
          : eq(plannedOrderTable.status, status),
        filter.kind ? eq(plannedOrderTable.kind, filter.kind) : undefined,
        filter.siteId ? eq(plannedOrderTable.siteId, filter.siteId) : undefined,
        q
          ? or(
              ilike(itemTable.number, `%${escapeLikePattern(q)}%`),
              ilike(itemTable.name, `%${escapeLikePattern(q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(
      asc(plannedOrderTable.releaseDate),
      asc(plannedOrderTable.dueDate),
      asc(itemTable.number),
      asc(plannedOrderTable.id),
    )
    .limit(MAX_ROWS + 1);
  const hidden = await hiddenOrders(
    reader,
    rows.flatMap(({ planned }) => [
      ...(planned.workOrderId ? [planned.workOrderId] : []),
      ...(planned.purchaseOrderLineId ? [planned.purchaseOrderLineId] : []),
      ...reasonOrders(planned.reason),
    ]),
  );
  return {
    plannedOrders: rows.slice(0, MAX_ROWS).map((row) => {
      const { planned } = row;
      let order: {
        type: "work_order" | "purchase_order";
        id: string;
        number: string;
      } | null = null;
      if (
        planned.workOrderId &&
        row.workOrderNumber &&
        !hidden.has(planned.workOrderId)
      ) {
        order = {
          type: "work_order",
          id: planned.workOrderId,
          number: row.workOrderNumber,
        };
      } else if (
        row.purchaseOrderId &&
        row.purchaseOrderNumber &&
        reader.purchaseOrders &&
        !hidden.has(planned.purchaseOrderLineId ?? "")
      ) {
        order = {
          type: "purchase_order",
          id: row.purchaseOrderId,
          number: row.purchaseOrderNumber,
        };
      }
      return {
        id: planned.id,
        kind: planned.kind,
        status: planned.status,
        item: {
          id: planned.itemId,
          number: row.itemNumber,
          revision: row.itemRevision,
          name: row.itemName,
          unit: row.unit,
        },
        site: { id: planned.siteId, name: row.siteName },
        quantity: text(planned.quantity),
        dueDate: planned.dueDate,
        releaseDate: planned.releaseDate,
        supplier:
          planned.supplierId && row.supplierName
            ? { id: planned.supplierId, name: row.supplierName }
            : null,
        reason: maskReason(reader, hidden, planned.reason),
        order,
        firmedAt: planned.firmedAt,
      };
    }),
    more: rows.length > MAX_ROWS,
  };
}

export type PlannedPatch = {
  firm?: boolean;
  quantity?: string;
  dueDate?: string;
  supplierId?: string | null;
};

export async function updatePlanned(input: {
  workspaceId: string;
  userId: string;
  id: string;
  patch: PlannedPatch;
}) {
  const { workspaceId, userId, id, patch } = input;
  await inPlanningTransaction(workspaceId, async ({ tx }) => {
    const [row] = await tx
      .select({
        planned: plannedOrderTable,
        unitCode: unitTable.code,
        unitDecimals: unitTable.decimals,
      })
      .from(plannedOrderTable)
      .innerJoin(itemTable, eq(itemTable.id, plannedOrderTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(
        and(
          eq(plannedOrderTable.workspaceId, workspaceId),
          eq(plannedOrderTable.id, id),
        ),
      )
      .for("update", { of: plannedOrderTable });
    if (!row)
      throw new HTTPException(404, { message: "Planned order not found" });
    const { planned } = row;
    if (planned.status === "converted") {
      throw new HTTPException(409, {
        message:
          "This planned order is already a real order. Change that order instead.",
      });
    }
    const now = new Date();
    const set: Partial<typeof plannedOrderTable.$inferInsert> = {
      updatedAt: now,
    };
    if (patch.quantity !== undefined) {
      if (!(Number(patch.quantity) > 0)) {
        throw new HTTPException(400, {
          message: "Enter a quantity above zero",
        });
      }
      assertQuantityFitsUnit(patch.quantity, {
        code: row.unitCode,
        decimals: row.unitDecimals,
      });
      set.quantity = patch.quantity;
    }
    if (patch.dueDate !== undefined) {
      if (!isDay(patch.dueDate)) {
        throw new HTTPException(400, { message: "Enter a valid date" });
      }
      // The order still takes as long: the release moves with the due date.
      const lead = daysBetween(planned.releaseDate, planned.dueDate);
      set.dueDate = patch.dueDate;
      set.releaseDate = new Date(
        Date.parse(`${patch.dueDate}T00:00:00Z`) - lead * 86_400_000,
      )
        .toISOString()
        .slice(0, 10);
    }
    if (patch.supplierId !== undefined) {
      if (planned.kind !== "buy" && patch.supplierId !== null) {
        throw new HTTPException(400, {
          message: "Only a bought item has a supplier",
        });
      }
      if (patch.supplierId) {
        const [supplier] = await tx
          .select({ id: supplierTable.id, status: supplierTable.status })
          .from(supplierTable)
          .where(
            and(
              eq(supplierTable.workspaceId, workspaceId),
              eq(supplierTable.id, patch.supplierId),
            ),
          )
          .limit(1);
        if (!supplier)
          throw new HTTPException(404, { message: "Supplier not found" });
        if (supplier.status !== "active") {
          throw new HTTPException(409, {
            message: "This supplier is not active",
          });
        }
      }
      set.supplierId = patch.supplierId;
    }
    const edited =
      patch.quantity !== undefined ||
      patch.dueDate !== undefined ||
      patch.supplierId !== undefined;
    const firm = patch.firm ?? (edited ? true : undefined);
    if (firm === true && planned.status !== "firm") {
      set.status = "firm";
      set.firmedBy = userId;
      set.firmedAt = now;
    } else if (firm === false) {
      set.status = "planned";
      set.firmedBy = null;
      set.firmedAt = null;
    }
    await tx
      .update(plannedOrderTable)
      .set(set)
      .where(eq(plannedOrderTable.id, id));
    // What the worklist said about it is out of date until the next run.
    if (set.quantity !== undefined || set.dueDate !== undefined) {
      await tx
        .update(planningActionTable)
        .set({
          ...(set.quantity !== undefined ? { quantity: set.quantity } : {}),
          ...(set.dueDate !== undefined ? { suggestedDate: set.dueDate } : {}),
          updatedAt: now,
        })
        .where(
          and(
            eq(planningActionTable.plannedOrderId, id),
            inArray(planningActionTable.kind, ["order", "make"]),
            eq(planningActionTable.status, "open"),
          ),
        );
    }
  });
  await publishPlanningChange({
    workspaceId,
    recordType: "planned_order",
    recordId: id,
  });
}

export async function deletePlanned(input: {
  workspaceId: string;
  id: string;
}) {
  const { workspaceId, id } = input;
  await inPlanningTransaction(workspaceId, async ({ tx }) => {
    const [planned] = await tx
      .select({ status: plannedOrderTable.status })
      .from(plannedOrderTable)
      .where(
        and(
          eq(plannedOrderTable.workspaceId, workspaceId),
          eq(plannedOrderTable.id, id),
        ),
      )
      .for("update");
    if (!planned)
      throw new HTTPException(404, { message: "Planned order not found" });
    if (planned.status === "converted") {
      throw new HTTPException(409, {
        message:
          "This planned order is already a real order. Change that order instead.",
      });
    }
    await tx.delete(plannedOrderTable).where(eq(plannedOrderTable.id, id));
  });
  await publishPlanningChange({
    workspaceId,
    recordType: "planned_order",
    recordId: id,
  });
}
