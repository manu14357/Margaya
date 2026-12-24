import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  isNull,
  lt,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import { aiOnForApp } from "../ai/apps";
import { loadWorkspaceAiPolicy } from "../ai/workspace-settings";
import { loadCalendars } from "../calendar/service";
import { addDays, hoursOn, localDay } from "../calendar/windows";
import db from "../database";
import {
  itemTable,
  materialRequestTable,
  productionReasonTable,
  projectTable,
  qualityIssueTable,
  taskTable,
  unitTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStopTable,
  workOrderTable,
} from "../database/schema";
import { listOrders } from "../maintenance/orders";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { notHiddenProject } from "../project/visibility";
import { QUALITY_APP } from "../quality/platform";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import type { PlantReader } from "./ask";
import { explainFacts, type FactInput } from "./facts";
import { nameScrubber } from "./names";
import { duration } from "./numbers";

// What the next shift needs to know, from what the floor recorded: pieces,
// stops, machines down, NCRs and material asked for. Who recorded something
// is never read, notes lose the names in them, and no figure is per person.

const INSTRUCTIONS = `You write a shift handover: what the next shift must know.
Start with what stops or endangers the work (machines down, open stops, missing material, new non-conformances), then output and scrap. "next" lists what is still open and should be looked at first.`;

const MAX_ROWS = 15;

const plain = (value: string | number | null) =>
  value === null ? 0 : Number(value);

type Window = { from: Date; to: Date; label: string | null };

/** The shift going on now, else the last one that started. */
async function shiftWindow(
  workspaceId: string,
  shiftId: string,
  now: Date,
): Promise<Window & { siteId: string | null }> {
  const calendars = await loadCalendars(db, workspaceId);
  const shift = calendars.shifts.find(({ id }) => id === shiftId);
  if (!shift) throw new HTTPException(404, { message: "Shift not found" });
  const timezone =
    (shift.siteId && calendars.sites.get(shift.siteId)?.timezone) ||
    calendars.workspace.timezone;
  const today = localDay(now, timezone);
  for (let back = 0; back <= 7; back++) {
    const day = addDays(today, -back);
    if (!shift.days.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) {
      continue;
    }
    const [window] = hoursOn({ ...shift, breakMinutes: 0 }, day, timezone);
    if (window && window.start <= now) {
      return {
        from: window.start,
        to: window.end < now ? window.end : now,
        label: shift.name,
        siteId: shift.siteId,
      };
    }
  }
  throw new HTTPException(409, { message: "This shift has not started yet" });
}

export async function handoverShifts(workspaceId: string) {
  const calendars = await loadCalendars(db, workspaceId);
  return calendars.shifts.map(({ id, name, start, end, siteId }) => ({
    id,
    name,
    start,
    end,
    site: (siteId && calendars.sites.get(siteId)?.name) || null,
  }));
}

export async function handoverFacts(
  reader: PlantReader,
  window: Window & { siteId: string | null },
): Promise<FactInput[]> {
  const { workspaceId } = reader;
  const { from, to } = window;
  const [scrub, policy, hiddenOrders] = await Promise.all([
    nameScrubber(workspaceId),
    loadWorkspaceAiPolicy(workspaceId),
    reader.leftOut({ work_order: ["read"] }),
  ]);
  const uses = async (app: "quality" | "maintenance") =>
    aiOnForApp(policy, app) &&
    (await isWorkspaceAppEnabled(
      workspaceId,
      app === "quality" ? QUALITY_APP : MAINTENANCE_APP_KEY,
    ));
  const mine = and(
    eq(workOrderTable.workspaceId, workspaceId),
    isNull(taskTable.deletedAt),
    isNull(projectTable.deletedAt),
    notHiddenProject(taskTable.projectId, hiddenOrders),
    window.siteId
      ? or(
          eq(workOrderTable.siteId, window.siteId),
          isNull(workOrderTable.siteId),
        )
      : undefined,
  );
  const reversal = alias(workOrderQuantityTable, "reversal");
  const stands = and(
    isNull(workOrderQuantityTable.reversesId),
    notExists(
      db
        .select({ id: reversal.id })
        .from(reversal)
        .where(eq(reversal.reversesId, workOrderQuantityTable.id)),
    ),
  );
  const during = and(
    gte(workOrderQuantityTable.recordedAt, from),
    lt(workOrderQuantityTable.recordedAt, to),
  );
  const amount = (kind: "good" | "scrap" | "rework") =>
    sql<string>`coalesce(sum(${workOrderQuantityTable.quantity}) filter (where ${workOrderQuantityTable.kind} = ${kind}), 0)`;

  const output = await db
    .select({
      orderId: workOrderTable.id,
      order: workOrderTable.number,
      projectId: taskTable.projectId,
      item: itemTable.name,
      unit: unitTable.code,
      operation: workOrderOperationTable.name,
      good: amount("good"),
      scrap: amount("scrap"),
      rework: amount("rework"),
      reasons: sql<
        string[]
      >`coalesce(array_agg(distinct ${productionReasonTable.name}) filter (where ${productionReasonTable.name} is not null), '{}')`,
      notes: sql<
        string[]
      >`coalesce(array_agg(distinct ${workOrderQuantityTable.note}) filter (where ${workOrderQuantityTable.note} is not null and ${workOrderQuantityTable.kind} <> 'good'), '{}')`,
    })
    .from(workOrderQuantityTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderQuantityTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, workOrderQuantityTable.operationId),
    )
    .leftJoin(
      productionReasonTable,
      eq(productionReasonTable.id, workOrderQuantityTable.reasonId),
    )
    .where(and(mine, stands, during))
    .groupBy(
      workOrderTable.id,
      taskTable.projectId,
      itemTable.id,
      unitTable.code,
      workOrderOperationTable.id,
    )
    .orderBy(desc(amount("scrap")), desc(amount("good")))
    .limit(MAX_ROWS);

  const stops = await db
    .select({
      orderId: workOrderTable.id,
      order: workOrderTable.number,
      projectId: taskTable.projectId,
      operation: workOrderOperationTable.name,
      workCenter: workCenterTable.name,
      reason: sql<
        string | null
      >`coalesce(${productionReasonTable.name}, ${workOrderStopTable.reasonName})`,
      note: workOrderStopTable.note,
      stoppedAt: workOrderStopTable.stoppedAt,
      resumedAt: workOrderStopTable.resumedAt,
    })
    .from(workOrderStopTable)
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
      workCenterTable,
      eq(workCenterTable.id, workOrderStopTable.workCenterId),
    )
    .leftJoin(
      productionReasonTable,
      eq(productionReasonTable.id, workOrderStopTable.reasonId),
    )
    .where(
      and(
        mine,
        lt(workOrderStopTable.stoppedAt, to),
        or(
          isNull(workOrderStopTable.resumedAt),
          gt(workOrderStopTable.resumedAt, from),
        ),
      ),
    )
    .orderBy(
      sql`${workOrderStopTable.resumedAt} is null desc`,
      desc(workOrderStopTable.stoppedAt),
    )
    .limit(MAX_ROWS);

  const finished = await db
    .select({
      orderId: workOrderTable.id,
      order: workOrderTable.number,
      projectId: taskTable.projectId,
      operation: workOrderOperationTable.name,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        mine,
        gte(workOrderOperationTable.finishedAt, from),
        lt(workOrderOperationTable.finishedAt, to),
      ),
    )
    .orderBy(asc(workOrderOperationTable.finishedAt))
    .limit(MAX_ROWS);

  const requests = await db
    .select({
      number: materialRequestTable.number,
      orderId: workOrderTable.id,
      order: workOrderTable.number,
      projectId: taskTable.projectId,
      item: itemTable.name,
      itemNumber: itemTable.number,
      unit: unitTable.code,
      quantity: materialRequestTable.quantity,
    })
    .from(materialRequestTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, materialRequestTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(itemTable, eq(itemTable.id, materialRequestTable.itemId))
    .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        mine,
        eq(materialRequestTable.status, "open"),
        lt(materialRequestTable.requestedAt, to),
      ),
    )
    .orderBy(asc(materialRequestTable.requestedAt))
    .limit(MAX_ROWS);

  const facts: FactInput[] = [];
  const order = (row: { orderId: string; order: string }) => ({
    type: "work_order" as const,
    id: row.orderId,
    label: row.order,
  });

  if (reader.can({ maintenance: ["read"] }) && (await uses("maintenance"))) {
    const hidden = await reader.leftOut({ maintenance: ["read"] });
    const rights = { update: false, delete: false };
    const [down, raised] = await Promise.all([
      listOrders(
        workspaceId,
        { status: "active", impact: "down", limit: MAX_ROWS },
        hidden,
        rights,
      ),
      listOrders(workspaceId, { status: "all", limit: 50 }, hidden, rights),
    ]);
    const listed = new Set<string>();
    for (const row of down.items) {
      const since = row.actualStart ?? row.createdAt;
      if (since >= to) continue;
      listed.add(row.id);
      const title = scrub(row.task.title) ?? "";
      const machine = row.workCenter?.name ?? row.asset?.name ?? null;
      facts.push({
        key: "machine_down",
        values: { machine, title, since: since.toISOString() },
        record: { type: "maintenance_order", id: row.id, label: row.number },
        projectId: row.task.projectId,
        text: `Machine down now: ${machine ?? "unnamed machine"}, since ${since.toISOString()}, maintenance order ${row.number}: ${title}`,
      });
    }
    for (const row of raised.items) {
      if (listed.has(row.id) || row.createdAt < from || row.createdAt >= to) {
        continue;
      }
      if (row.source !== "reactive") continue;
      const title = scrub(row.task.title) ?? "";
      const machine = row.workCenter?.name ?? row.asset?.name ?? null;
      facts.push({
        key: "order_raised",
        values: { machine, title, status: row.status },
        record: { type: "maintenance_order", id: row.id, label: row.number },
        projectId: row.task.projectId,
        text: `Maintenance order raised in the period: ${row.number} ${title}, machine ${machine ?? "not given"}, status ${row.status}`,
      });
    }
  }

  for (const row of stops) {
    const end = row.resumedAt && row.resumedAt < to ? row.resumedAt : to;
    const start = row.stoppedAt > from ? row.stoppedAt : from;
    const minutes = Math.max(0, Math.round((+end - +start) / 60_000));
    const open = !row.resumedAt || row.resumedAt >= to;
    const note = scrub(row.note);
    facts.push({
      key: "stop",
      values: {
        place: row.workCenter ?? row.operation,
        reason: row.reason,
        note,
        minutes,
        open: open ? 1 : 0,
      },
      record: order(row),
      projectId: row.projectId,
      text: `Work stopped at ${row.workCenter ?? row.operation} (${row.operation}, work order ${row.order}) for ${duration(minutes)} in the period, ${open ? "still stopped at the end" : "running again"}. Reason: ${row.reason ?? "not given"}.${note ? ` Note: ${note}` : ""}`,
    });
  }

  if (reader.can({ quality_issue: ["read"] }) && (await uses("quality"))) {
    const issues = await db
      .select({
        id: qualityIssueTable.id,
        number: qualityIssueTable.number,
        severity: qualityIssueTable.severity,
        title: taskTable.title,
        projectId: taskTable.projectId,
      })
      .from(qualityIssueTable)
      .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(qualityIssueTable.workspaceId, workspaceId),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
          notHiddenProject(
            taskTable.projectId,
            await reader.leftOut({ quality_issue: ["read"] }),
          ),
          gte(qualityIssueTable.createdAt, from),
          lt(qualityIssueTable.createdAt, to),
        ),
      )
      .orderBy(desc(qualityIssueTable.createdAt))
      .limit(MAX_ROWS);
    for (const row of issues) {
      const title = scrub(row.title) ?? "";
      facts.push({
        key: "ncr_opened",
        values: { title, severity: row.severity },
        record: { type: "quality_issue", id: row.id, label: row.number },
        projectId: row.projectId,
        text: `Non-conformance ${row.number} opened in the period (${row.severity}): ${title}`,
      });
    }
  }

  for (const row of requests) {
    facts.push({
      key: "request_open",
      values: {
        number: row.number,
        item: `${row.itemNumber} ${row.item}`,
        quantity: plain(row.quantity),
        unit: row.unit,
      },
      record: order(row),
      projectId: row.projectId,
      text: `Material request ${row.number} still open: ${plain(row.quantity)} ${row.unit ?? ""} of ${row.itemNumber} ${row.item} for work order ${row.order}`,
    });
  }

  for (const row of output) {
    const reasons = row.reasons.join(", ") || null;
    const notes = row.notes.slice(0, 3).flatMap((note) => scrub(note) ?? []);
    facts.push({
      key: "output",
      values: {
        operation: row.operation,
        item: row.item,
        good: plain(row.good),
        scrap: plain(row.scrap),
        rework: plain(row.rework),
        unit: row.unit,
        reasons,
      },
      record: order(row),
      projectId: row.projectId,
      text: `Work order ${row.order} (${row.item}), operation ${row.operation}: ${plain(row.good)} good, ${plain(row.scrap)} scrapped, ${plain(row.rework)} to rework, unit ${row.unit ?? "piece"}.${reasons ? ` Scrap reasons: ${reasons}.` : ""}${notes.length ? ` Notes: ${notes.join(" / ")}` : ""}`,
    });
  }

  for (const row of finished) {
    facts.push({
      key: "operation_finished",
      values: { operation: row.operation },
      record: order(row),
      projectId: row.projectId,
      text: `Operation ${row.operation} of work order ${row.order} was finished in the period`,
    });
  }
  return facts;
}

export async function shiftHandover(
  reader: PlantReader,
  input: { hours?: number; shiftId?: string; locale?: string },
  now = new Date(),
) {
  const window = input.shiftId
    ? await shiftWindow(reader.workspaceId, input.shiftId, now)
    : {
        from: new Date(+now - (input.hours ?? 8) * 3_600_000),
        to: now,
        label: null,
        siteId: null,
      };
  const facts = await handoverFacts(reader, window);
  const period = {
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    shift: window.label,
  };
  // Nothing happened: there is nothing to word, and no call to pay for.
  if (facts.length === 0) return { ...period, explanation: null, facts: [] };
  const result = await explainFacts(reader, {
    feature: "production_assist",
    instructions: INSTRUCTIONS,
    request: "Write the handover for the next shift.",
    facts,
    locale: input.locale,
  });
  return { ...period, ...result };
}
