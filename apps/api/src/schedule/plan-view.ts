import { roundDecimal } from "@margaya/apps";
import {
  aliasedTable,
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCalendars, windowsOf, workCenterHours } from "../calendar/service";
import { joinWindows } from "../calendar/windows";
import db from "../database";
import {
  itemTable,
  processTable,
  projectTable,
  type ScheduleDelay,
  scheduleOperationTable,
  scheduleOrderTable,
  scheduleReservationTable,
  scheduleRunTable,
  siteTable,
  taskTable,
  unitTable,
  userTable,
  type WorkOrderStatus,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { loadClosures } from "./closures";
import type { RunTrigger, StaleReason } from "./codes";
import { zoneOf } from "./compute";
import { isPlanWaiting } from "./debounce";
import { group, inChunks } from "./group";
import { loadOperations, loadScheduleSettings } from "./load";

// What the plan's screens read. Orders of projects the reader can't see are
// left out; their work shows as "busy", so a work center never looks free
// when it isn't.

export type PlanReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** May read maintenance orders, so a closure may name its own. */
  maintenance: boolean;
};

const orders = workOrderTable;
const operations = workOrderOperationTable;
const plans = scheduleOrderTable;
const planned = scheduleOperationTable;
const bars = scheduleReservationTable;

const OPEN_ORDERS: WorkOrderStatus[] = [
  "draft",
  "released",
  "in_progress",
  "paused",
];
const MAX_ORDERS = 2000;
const MAX_OPERATIONS = 5000;
const DAY_MS = 86_400_000;
const RUNNING_MS = 10 * 60_000;

export const SITE_NOT_FOUND = "Site not found";

/** How fresh the plan is. */
export async function planState(workspaceId: string) {
  const runs = scheduleRunTable;
  const [settings, [run], [going], [stale]] = await Promise.all([
    loadScheduleSettings(db, workspaceId),
    db
      .select({
        id: runs.id,
        outcome: runs.outcome,
        trigger: sql<RunTrigger>`${runs.trigger}`,
        startedAt: runs.startedAt,
        finishedAt: runs.finishedAt,
        orders: runs.orders,
        operations: runs.operations,
        late: runs.late,
      })
      .from(runs)
      .where(and(eq(runs.workspaceId, workspaceId), eq(runs.outcome, "done")))
      .orderBy(desc(runs.startedAt))
      .limit(1),
    db
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          eq(runs.workspaceId, workspaceId),
          eq(runs.outcome, "running"),
          gt(runs.startedAt, new Date(Date.now() - RUNNING_MS)),
        ),
      )
      .limit(1),
    db
      .select({ value: count() })
      .from(plans)
      .where(and(eq(plans.workspaceId, workspaceId), isNotNull(plans.staleAt))),
  ]);
  const staleOrders = stale?.value ?? 0;
  return {
    planning:
      going !== undefined ||
      (settings.autoPlan && (staleOrders > 0 || isPlanWaiting(workspaceId))),
    run: run ?? null,
    staleOrders,
    autoPlan: settings.autoPlan,
  };
}

const orderColumns = {
  id: orders.id,
  number: orders.number,
  item: {
    id: itemTable.id,
    number: itemTable.number,
    name: itemTable.name,
    unit: unitTable.code,
  },
  quantity: orders.quantity,
  completedQuantity: orders.completedQuantity,
  status: orders.status,
  priority: orders.priority,
  site: { id: siteTable.id, name: siteTable.name },
  project: { id: projectTable.id, name: projectTable.name },
  taskId: orders.taskId,
  customerName: orders.customerName,
  startDate: orders.startDate,
  dueDate: orders.dueDate,
  deadline: plans.deadline,
  projectedStart: plans.projectedStartAt,
  projectedEnd: plans.projectedEndAt,
  lateSince: plans.lateSince,
  staleAt: plans.staleAt,
  staleReason: sql<StaleReason | null>`${plans.staleReason}`,
};

const orderRows = () =>
  db
    .select(orderColumns)
    .from(orders)
    .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
    .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(siteTable, eq(siteTable.id, orders.siteId))
    .leftJoin(plans, eq(plans.workOrderId, orders.id));

const isLive = and(isNull(taskTable.deletedAt), isNull(projectTable.deletedAt));

type OrderRow = Awaited<ReturnType<typeof orderRows>>[number];

const shapeOrder = ({ staleAt, deadline, lateSince, ...row }: OrderRow) => ({
  ...row,
  quantity: roundDecimal(row.quantity),
  completedQuantity: roundDecimal(row.completedQuantity),
  deadline: deadline ?? ("soft" as const),
  late: lateSince !== null,
  lateSince,
  stale: staleAt !== null,
  staleReason: staleAt ? row.staleReason : null,
});

const assignee = aliasedTable(userTable, "plan_assignee");

const operationRows = () =>
  db
    .select({
      row: operations,
      plan: planned,
      process: { id: processTable.id, name: processTable.name },
      assignee: { id: assignee.id, name: assignee.name },
    })
    .from(operations)
    .leftJoin(planned, eq(planned.operationId, operations.id))
    .leftJoin(processTable, eq(processTable.id, operations.processId))
    .leftJoin(assignee, eq(assignee.id, operations.assigneeId));

type OperationRow = Awaited<ReturnType<typeof operationRows>>[number];

/** Puts the stored delays into names; what the reader can't see stays out. */
export async function nameDelays(
  reader: PlanReader,
  rows: readonly {
    delay: ScheduleDelay | null;
    delayParams: Record<string, string> | null;
  }[],
) {
  const named = (key: string) => [
    ...new Set(rows.flatMap(({ delayParams }) => delayParams?.[key] ?? [])),
  ];
  const centerIds = named("workCenterId");
  const [steps, centers] = [
    await inChunks(named("operationId"), (ids) =>
      db
        .select({
          id: operations.id,
          name: operations.name,
          order: { id: orders.id, number: orders.number },
        })
        .from(operations)
        .innerJoin(orders, eq(orders.id, operations.workOrderId))
        .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(
          and(
            inArray(operations.id, ids),
            eq(orders.workspaceId, reader.workspaceId),
            isLive,
            notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
          ),
        ),
    ),
    centerIds.length > 0
      ? await db
          .select({ id: workCenterTable.id, name: workCenterTable.name })
          .from(workCenterTable)
          .where(
            and(
              inArray(workCenterTable.id, centerIds),
              eq(workCenterTable.workspaceId, reader.workspaceId),
            ),
          )
      : [],
  ];
  const step = new Map(steps.map((one) => [one.id, one]));
  const center = new Map(centers.map((one) => [one.id, one]));
  return rows.map(({ delay, delayParams }) => {
    if (!delay) return null;
    const params = delayParams ?? {};
    const other = step.get(params.operationId ?? "");
    return {
      code: delay,
      until: params.until ? new Date(params.until) : null,
      order: other?.order ?? null,
      operation: other ? { id: other.id, name: other.name } : null,
      workCenter: center.get(params.workCenterId ?? "") ?? null,
      count: params.count ? Number(params.count) : null,
    };
  });
}

/** Operations as the screens draw them, with their bars. */
export async function shapeOperations(
  reader: PlanReader,
  rows: readonly OperationRow[],
  now: number,
) {
  const ids = rows.map(({ row }) => row.id);
  const orderIds = [...new Set(rows.map(({ row }) => row.workOrderId))];
  const quantities = await inChunks(orderIds, (chunk) =>
    db
      .select({ id: orders.id, quantity: orders.quantity })
      .from(orders)
      .where(inArray(orders.id, chunk)),
  );
  const facts = new Map(
    (await loadOperations(db, quantities, now)).map((one) => [one.id, one]),
  );
  const parts = group(
    await inChunks(ids, (chunk) =>
      db
        .select({
          operationId: bars.operationId,
          start: bars.startAt,
          end: bars.endAt,
          userId: bars.userId,
        })
        .from(bars)
        .where(inArray(bars.operationId, chunk))
        .orderBy(asc(bars.startAt)),
    ),
    ({ operationId }) => operationId,
  );
  const delays = await nameDelays(
    reader,
    rows.map(({ plan }) => ({
      delay: plan?.delay ?? null,
      delayParams: plan?.delayParams ?? null,
    })),
  );
  return rows.map(({ row, plan, ...names }, index) => {
    const fact = facts.get(row.id);
    const end = plan?.projectedEndAt ?? null;
    const needBy = plan?.needBy ?? null;
    return {
      id: row.id,
      orderId: row.workOrderId,
      name: row.name,
      position: row.position,
      status: row.status,
      process: names.process,
      workCenterId: plan?.workCenterId ?? row.workCenterId,
      ownWorkCenterId: row.workCenterId,
      assignee: names.assignee,
      dependsOn: fact?.dependsOn ?? [],
      start: plan?.projectedStartAt ?? null,
      end,
      remainingMinutes: Math.round(
        ((fact?.setup ?? 0) + (fact?.run ?? 0)) / 60_000,
      ),
      needBy,
      needByPinned: plan?.needByPinned ?? false,
      behindTarget: end !== null && needBy !== null && end > needBy,
      pinnedStart: plan?.pinnedStartAt ?? null,
      delay: delays[index] ?? null,
      rank: row.dispatchRank,
      suggestedRank: plan?.suggestedRank ?? null,
      bars: (parts.get(row.id) ?? []).map(({ start, end, userId }) => ({
        start,
        end,
        userId,
      })),
    };
  });
}

/** One order as the plan shows it, or undefined. */
export async function planOrder(workspaceId: string, orderId: string) {
  const [row] = await orderRows()
    .where(and(eq(orders.workspaceId, workspaceId), eq(orders.id, orderId)))
    .limit(1);
  return row && shapeOrder(row);
}

export async function operationRow(workspaceId: string, operationId: string) {
  const [row] = await operationRows()
    .where(
      and(
        eq(operations.workspaceId, workspaceId),
        eq(operations.id, operationId),
      ),
    )
    .limit(1);
  return row;
}

/** Work center hours in a stretch of time, for one site or all. */
export async function placesIn(
  workspaceId: string,
  input: { siteId?: string; from: Date; to: Date },
) {
  const calendars = await loadCalendars(db, workspaceId);
  if (input.siteId && !calendars.sites.has(input.siteId)) {
    throw new HTTPException(404, { message: SITE_NOT_FOUND });
  }
  const active = new Set(
    (
      await db
        .select({ id: workCenterTable.id })
        .from(workCenterTable)
        .where(
          and(
            eq(workCenterTable.workspaceId, workspaceId),
            eq(workCenterTable.active, true),
          ),
        )
    ).map(({ id }) => id),
  );
  const all = await workCenterHours(db, { workspaceId, calendars });
  const centers = new Map(
    [...all].filter(
      ([id, center]) =>
        active.has(id) &&
        // One without a site works for every site.
        (!input.siteId || !center.siteId || center.siteId === input.siteId),
    ),
  );
  return {
    calendars,
    centers,
    windows: windowsOf(centers, input.from, input.to),
    timeZone: zoneOf({ calendars }, input.siteId ?? null),
    siteOf(siteId: string | null) {
      const site = siteId ? calendars.sites.get(siteId) : undefined;
      return site ? { id: site.id, name: site.name } : null;
    },
  };
}

/** Work booked in a stretch of time; hidden says its order can't be seen. */
export async function bookedBars(
  reader: Pick<PlanReader, "workspaceId" | "hiddenProjectIds">,
  from: Date,
  to: Date,
) {
  const hidden = new Set(reader.hiddenProjectIds);
  const rows = await db
    .select({
      workCenterId: bars.workCenterId,
      start: bars.startAt,
      end: bars.endAt,
      projectId: taskTable.projectId,
    })
    .from(bars)
    .innerJoin(orders, eq(orders.id, bars.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .where(
      and(
        eq(bars.workspaceId, reader.workspaceId),
        lt(bars.startAt, to),
        gt(bars.endAt, from),
      ),
    )
    .orderBy(asc(bars.startAt));
  return rows.map(({ projectId, ...row }) => ({
    ...row,
    hidden: hidden.has(projectId),
  }));
}

export async function readPlan(
  reader: PlanReader,
  query: { siteId?: string; from: Date; to: Date },
) {
  const { workspaceId, hiddenProjectIds } = reader;
  const { siteId, from, to } = query;
  const now = new Date();
  const places = await placesIn(workspaceId, query);
  const list = await orderRows()
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        inArray(orders.status, OPEN_ORDERS),
        isLive,
        notHiddenProject(taskTable.projectId, hiddenProjectIds),
        siteId ? eq(orders.siteId, siteId) : undefined,
      ),
    )
    .orderBy(sql`${orders.dueDate} asc nulls last`, asc(orders.number))
    .limit(MAX_ORDERS + 1);
  const shown = list.slice(0, MAX_ORDERS);
  const rows = await inChunks(
    // Nobody works on a draft yet.
    shown.filter(({ status }) => status !== "draft").map(({ id }) => id),
    (ids) =>
      operationRows()
        .where(
          and(
            inArray(operations.workOrderId, ids),
            inArray(operations.status, [
              "waiting",
              "ready",
              "in_progress",
              "paused",
            ]),
            sql`(${planned.projectedStartAt} is null or (${planned.projectedStartAt} < ${to} and ${planned.projectedEndAt} >= ${from}))`,
          ),
        )
        .orderBy(
          asc(planned.projectedStartAt),
          asc(operations.workOrderId),
          asc(operations.position),
          asc(operations.id),
        )
        .limit(MAX_OPERATIONS + 1),
  );
  const steps = await shapeOperations(
    reader,
    rows.slice(0, MAX_OPERATIONS),
    now.getTime(),
  );
  const horizon = Math.max(to.getTime(), now.getTime() + DAY_MS);
  const closures = await loadClosures(db, {
    workspaceId,
    now: now.getTime(),
    horizon,
  });
  const busy = group(
    (await bookedBars(reader, from, to)).filter((bar) => bar.hidden),
    ({ workCenterId }) => workCenterId,
  );
  const hidden = new Set(hiddenProjectIds);
  const userIds = [
    ...new Set(
      steps.flatMap((step) => step.bars.flatMap(({ userId }) => userId ?? [])),
    ),
  ];
  return {
    ...(await planState(workspaceId)),
    timeZone: places.timeZone,
    now,
    workCenters: [...places.centers].map(([id, center]) => {
      const closed = (closures.get(id) ?? []).filter(
        ({ start, end }) => start < to.getTime() && end > from.getTime(),
      );
      return {
        id,
        name: center.name,
        site: places.siteOf(center.siteId),
        timeZone: center.timezone,
        down: (closures.get(id) ?? []).some(({ kind }) => kind === "down"),
        hoursFrom: center.from,
        windows: places.windows.get(id) ?? [],
        closures: closed.map((one) => ({
          start: new Date(one.start),
          end: new Date(one.end),
          kind: one.kind,
          openEnded: one.openEnded,
          order:
            one.orderId && reader.maintenance && !hidden.has(one.projectId)
              ? { id: one.orderId, number: one.number }
              : null,
        })),
        busy: joinWindows(
          (busy.get(id) ?? []).map(({ start, end }) => ({ start, end })),
        ),
      };
    }),
    orders: shown.map(shapeOrder),
    operations: steps,
    people:
      userIds.length > 0
        ? await db
            .select({ id: userTable.id, name: userTable.name })
            .from(userTable)
            .where(inArray(userTable.id, userIds))
            .orderBy(asc(userTable.name))
        : [],
    truncated: list.length > MAX_ORDERS || rows.length > MAX_OPERATIONS,
  };
}
