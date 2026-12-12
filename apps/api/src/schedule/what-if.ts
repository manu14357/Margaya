import { asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  taskTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { computePlan } from "./compute";
import { inChunks } from "./group";
import { loadScheduleFacts } from "./load";
import { nameDelays, type PlanReader, planOrder } from "./plan-view";

// "What is the best we can do?" The same plan made twice in memory, once as
// it is and once with this order first. Nothing is written, so it also
// answers for a draft nobody has promised yet.

const date = (at: number | null | undefined) =>
  at === null || at === undefined ? null : new Date(at);

export async function whatIf(reader: PlanReader, orderId: string) {
  const { workspaceId } = reader;
  const order = await planOrder(workspaceId, orderId);
  if (!order) throw new HTTPException(404, { message: "Work order not found" });
  if (["completed", "closed", "cancelled"].includes(order.status)) {
    throw new HTTPException(409, { message: "This order is finished." });
  }
  const now = Date.now();
  const facts = await loadScheduleFacts(db, {
    workspaceId,
    now,
    alsoOrderId: orderId,
  });
  const inPlan = order.status === "released" || order.status === "in_progress";
  const usual = computePlan(
    inPlan
      ? facts
      : {
          ...facts,
          orders: facts.orders.filter(({ id }) => id !== orderId),
          operations: facts.operations.filter((one) => one.orderId !== orderId),
        },
  );
  const asked = computePlan(facts, orderId);
  const answer = asked.orders.get(orderId);

  const moved = [...asked.orders].flatMap(([id, after]) => {
    const before = usual.orders.get(id);
    if (id === orderId || !before || before.end === null) return [];
    if (after.end !== null && after.end <= before.end) return [];
    return [{ id, before, after }];
  });
  const hidden = new Set(reader.hiddenProjectIds);
  const rows = await inChunks(
    moved.map(({ id }) => id),
    (ids) =>
      db
        .select({
          id: workOrderTable.id,
          number: workOrderTable.number,
          dueDate: workOrderTable.dueDate,
          projectId: taskTable.projectId,
        })
        .from(workOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
        .where(inArray(workOrderTable.id, ids)),
  );
  const known = new Map(rows.map((row) => [row.id, row]));
  const seen = moved.flatMap((one) => {
    const row = known.get(one.id);
    return row && !hidden.has(row.projectId) ? [{ ...one, row }] : [];
  });

  const steps = await db
    .select({
      id: workOrderOperationTable.id,
      name: workOrderOperationTable.name,
    })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, orderId))
    .orderBy(
      asc(workOrderOperationTable.position),
      asc(workOrderOperationTable.id),
    );
  const placed = steps.flatMap((step) => {
    const row = asked.operations.get(step.id);
    return row ? [{ ...step, row }] : [];
  });
  const centerIds = [
    ...new Set(placed.flatMap(({ row }) => row.centerId ?? [])),
  ];
  const centers = new Map(
    (centerIds.length > 0
      ? await db
          .select({ id: workCenterTable.id, name: workCenterTable.name })
          .from(workCenterTable)
          .where(inArray(workCenterTable.id, centerIds))
      : []
    ).map((row) => [row.id, row]),
  );
  const delays = await nameDelays(
    reader,
    placed.map(({ row }) => ({
      delay: row.delay?.code ?? null,
      delayParams: row.delay?.params ?? null,
    })),
  );
  return {
    start: date(answer?.start),
    finish: date(answer?.end),
    currentFinish: date(usual.orders.get(orderId)?.end),
    dueDate: order.dueDate,
    late: answer?.late ?? false,
    operations: placed.map(({ id, name, row }, index) => ({
      id,
      name,
      workCenter: (row.centerId && centers.get(row.centerId)) || null,
      start: date(row.start),
      end: date(row.end),
      delay: delays[index] ?? null,
    })),
    displaced: seen
      .sort(
        (a, b) =>
          Number(b.after.late && !b.before.late) -
            Number(a.after.late && !a.before.late) ||
          a.row.number.localeCompare(b.row.number),
      )
      .map(({ id, before, after, row }) => ({
        orderId: id,
        number: row.number,
        dueDate: row.dueDate,
        from: date(before.end),
        to: date(after.end),
        late: after.late,
        becomesLate: after.late && !before.late,
      })),
    hiddenDisplaced: moved.length - seen.length,
  };
}
