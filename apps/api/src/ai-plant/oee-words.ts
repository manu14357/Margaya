import { and, desc, eq, gt, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { aiOnForApp } from "../ai/apps";
import { loadWorkspaceAiPolicy } from "../ai/workspace-settings";
import db from "../database";
import {
  productionReasonTable,
  projectTable,
  taskTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderStopTable,
  workOrderTable,
} from "../database/schema";
import { previousPeriod } from "../maintenance/kpis";
import { maintenanceOee } from "../maintenance/oee";
import { listOrders } from "../maintenance/orders";
import { isProductionAppOn } from "../production/platform";
import { PRODUCTION_APP_KEY } from "../production/types";
import { notHiddenProject } from "../project/visibility";
import { shiftDate } from "../utils/calendar-date";
import { getWorkspaceTimezone } from "../utils/timezone";
import { resolveTimezone, startOfLocalDayUtc } from "../utils/zoned-date";
import type { PlantReader } from "./ask";
import { explainFacts, type FactInput } from "./facts";
import { duration } from "./numbers";
import { restrictedOrderProjects } from "./restricted";

// OEE in words: the figures of the OEE page, the period before, the machines
// that lost most and what stopped them. Every figure is the page's own.

const INSTRUCTIONS = `You explain OEE to a plant manager in plain words.
Say how the period went against the one before, which of availability, performance or quality lost most, and at which machines. "next" lists where to look first.
Availability is lost to stops and downtime, performance to slow running, quality to scrap. Do not call a figure good or bad: compare it.`;

const percent = (ratio: number | null) =>
  ratio === null ? null : Number((ratio * 100).toFixed(1));
const shown = (value: number | null) =>
  value === null ? "unknown" : `${value}%`;

type Figures = {
  oee: number | null;
  availability: number | null;
  performance: number | null;
  quality: number | null;
};

const figures = (row: Figures) => ({
  oee: percent(row.oee),
  availability: percent(row.availability),
  performance: percent(row.performance),
  quality: percent(row.quality),
});
const inText = (values: ReturnType<typeof figures>) =>
  `OEE ${shown(values.oee)}, availability ${shown(values.availability)}, performance ${shown(values.performance)}, quality ${shown(values.quality)}`;

export async function explainOee(
  reader: PlantReader,
  input: {
    from?: string;
    to?: string;
    workCenterId?: string;
    siteId?: string;
    locale?: string;
  },
) {
  const { workspaceId, can } = reader;
  const hidden = await reader.leftOut({ maintenance: ["read"] });
  const { locale, ...query } = input;
  const now = await maintenanceOee(workspaceId, query, hidden);
  const earlier = previousPeriod(now.from, now.to);
  const before = await maintenanceOee(
    workspaceId,
    { ...query, ...earlier },
    hidden,
  );
  const facts: FactInput[] = [];
  if (now.total.plannedMinutes === 0) {
    return { from: now.from, to: now.to, explanation: null, facts: [] };
  }
  const total = figures(now.total);
  facts.push({
    key: "oee_total",
    values: { ...total, from: now.from, to: now.to },
    text: `${now.from} to ${now.to}, all machines shown: ${inText(total)}`,
  });
  if (before.total.plannedMinutes > 0) {
    const then = figures(before.total);
    facts.push({
      key: "oee_before",
      values: { ...then, from: earlier.from, to: earlier.to },
      text: `The period before, ${earlier.from} to ${earlier.to}: ${inText(then)}`,
    });
  }
  const worst = now.workCenters
    .filter((center) => center.plannedMinutes > 0)
    .sort(
      (a, b) => (a.oee ?? a.availability ?? 1) - (b.oee ?? b.availability ?? 1),
    )
    .slice(0, 6);
  const old = new Map(before.workCenters.map((center) => [center.id, center]));
  for (const center of worst) {
    const values = figures(center);
    const then = old.get(center.id);
    const previous = then && then.plannedMinutes > 0 ? percent(then.oee) : null;
    facts.push({
      key: "oee_center",
      values: {
        ...values,
        name: center.name,
        downMinutes: Math.round(center.downMinutes),
        stopMinutes: Math.round(center.stopMinutes),
        scrap: center.scrap,
        previous,
      },
      record: { type: "work_center", id: center.id, label: center.name },
      text: `Machine ${center.name}: ${inText(values)}; ${duration(center.downMinutes)} down for maintenance, ${duration(center.stopMinutes)} of recorded stops${center.scrap === null ? "" : `, ${center.scrap} pieces scrapped`}${previous === null ? "" : `; OEE before ${previous}%`}`,
    });
  }

  const tz = resolveTimezone(await getWorkspaceTimezone(workspaceId));
  const range = {
    from: startOfLocalDayUtc(now.from, tz),
    to: startOfLocalDayUtc(shiftDate(now.to, 1), tz),
  };
  const shownCenters = new Set(now.workCenters.map(({ id }) => id));
  const policy = await loadWorkspaceAiPolicy(workspaceId);
  if (
    can({ work_order: ["read"] }) &&
    aiOnForApp(policy, PRODUCTION_APP_KEY) &&
    (await isProductionAppOn(workspaceId))
  ) {
    const reason = sql<string>`coalesce(${productionReasonTable.name}, ${workOrderStopTable.reasonName})`;
    const minutes = sql<number>`round(sum(extract(epoch from least(coalesce(${workOrderStopTable.resumedAt}, now()), ${range.to.toISOString()}::timestamptz, now()) - greatest(${workOrderStopTable.stoppedAt}, ${range.from.toISOString()}::timestamptz))) / 60)::float8`;
    const rows = await db
      .select({
        reason,
        machine: workCenterTable.name,
        machineId: workCenterTable.id,
        minutes,
        stops: sql<number>`count(*)::int`,
      })
      .from(workOrderStopTable)
      .innerJoin(
        workCenterTable,
        eq(workCenterTable.id, workOrderStopTable.workCenterId),
      )
      .innerJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, workOrderStopTable.operationId),
      )
      .innerJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(
        productionReasonTable,
        eq(productionReasonTable.id, workOrderStopTable.reasonId),
      )
      .where(
        and(
          eq(workOrderStopTable.workspaceId, workspaceId),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
          notHiddenProject(
            taskTable.projectId,
            await reader.leftOut({ work_order: ["read"] }),
          ),
          isNotNull(reason),
          lt(workOrderStopTable.stoppedAt, range.to),
          or(
            isNull(workOrderStopTable.resumedAt),
            gt(workOrderStopTable.resumedAt, range.from),
          ),
        ),
      )
      .groupBy(reason, workCenterTable.id)
      .orderBy(desc(minutes))
      .limit(30);
    for (const row of rows
      .filter(({ machineId }) => shownCenters.has(machineId))
      .slice(0, 6)) {
      facts.push({
        key: "stop_reason",
        values: {
          reason: row.reason,
          machine: row.machine,
          minutes: row.minutes,
          stops: row.stops,
        },
        text: `Stop reason at ${row.machine}: ${row.reason}, ${row.stops} stops, ${duration(row.minutes)} in all`,
      });
    }
  }

  const down = await listOrders(
    workspaceId,
    {
      status: "all",
      impact: "down",
      workCenterId: input.workCenterId,
      limit: 50,
    },
    hidden,
    { update: false, delete: false },
  );
  for (const order of down.items
    .filter((row) => {
      const end =
        row.actualEnd ?? (row.status === "cancelled" ? null : range.to);
      const start = row.actualStart ?? row.createdAt;
      return (
        end !== null &&
        start < range.to &&
        end > range.from &&
        row.workCenter !== null &&
        shownCenters.has(row.workCenter.id)
      );
    })
    .slice(0, 6)) {
    facts.push({
      key: "downtime_order",
      values: {
        title: order.task.title,
        machine: order.workCenter?.name ?? null,
        status: order.status,
      },
      record: {
        type: "maintenance_order",
        id: order.id,
        label: order.number,
      },
      projectId: order.task.projectId,
      text: `Machine ${order.workCenter?.name} was held down by maintenance order ${order.number}: ${order.task.title} (${order.status})`,
    });
  }

  const result = await explainFacts(reader, {
    feature: "maintenance_assist",
    instructions: INSTRUCTIONS,
    request: "Explain these OEE figures.",
    facts,
    projectIds: await restrictedOrderProjects(reader),
    locale,
  });
  return { from: now.from, to: now.to, ...result };
}
