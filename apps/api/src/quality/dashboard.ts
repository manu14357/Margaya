import {
  and,
  countDistinct,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  inspectionLotTable,
  inspectionRunTable,
  qualityActionTable,
  qualityIssueTable,
  qualityIssueTypeTable,
  supplierTable,
  taskTable,
} from "../database/schema";
import { lotInView } from "../inspection-lot/project";
import { notHiddenProject } from "../project/visibility";
import {
  getWorkspaceTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/timezone";
import { listGauges } from "./gauges";
import { issueTaskTable, openActionSql } from "./queries";
import { ISSUE_SEVERITIES, ISSUE_SOURCES } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKS = 12;

/** Monday 00:00 UTC of the week holding `date`. */
export function weekStart(date: Date): Date {
  const day = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const offset = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - offset * DAY_MS);
}

/** Open NCR ages in the dashboard's buckets. */
export function ageBucket(days: number): "0-7" | "8-30" | "31-90" | "90+" {
  if (days <= 7) return "0-7";
  if (days <= 30) return "8-30";
  if (days <= 90) return "31-90";
  return "90+";
}

/**
 * Whether an NCR opened at `createdAt` falls in the days `from` to `to`
 * (UTC, both included; either may be left out).
 */
export function inPeriod(
  createdAt: Date,
  from: string | undefined,
  to: string | undefined,
): boolean {
  if (from && createdAt < new Date(`${from}T00:00:00Z`)) return false;
  if (to) {
    const end = new Date(`${to}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    if (createdAt >= end) return false;
  }
  return true;
}

/**
 * The Quality dashboard's numbers over the projects the caller can see.
 * One read right (quality_issue:read) covers every figure; gauges need
 * gauge:read and suppliers supplier:read, and are null without it. With a
 * period, the breakdowns count the NCRs opened in it; without one, the NCRs
 * open now.
 */
export async function qualityDashboard(input: {
  workspaceId: string;
  hidden: readonly string[];
  includeGauges: boolean;
  includeSuppliers?: boolean;
  from?: string;
  to?: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const period = Boolean(input.from || input.to);
  const visible = and(
    eq(qualityIssueTable.workspaceId, input.workspaceId),
    // The task's current project decides visibility (it may have moved).
    notHiddenProject(taskTable.projectId, input.hidden),
    isNull(taskTable.deletedAt),
  );
  const rows = await db
    .select({
      createdAt: qualityIssueTable.createdAt,
      closedAt: qualityIssueTable.closedAt,
      severity: qualityIssueTable.severity,
      source: qualityIssueTable.source,
      typeId: qualityIssueTable.issueTypeId,
      typeName: qualityIssueTypeTable.name,
      supplierId: qualityIssueTable.supplierId,
      supplierName: supplierTable.name,
    })
    .from(qualityIssueTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .leftJoin(
      qualityIssueTypeTable,
      eq(qualityIssueTypeTable.id, qualityIssueTable.issueTypeId),
    )
    .leftJoin(supplierTable, eq(supplierTable.id, qualityIssueTable.supplierId))
    .where(visible);

  const since30 = now.getTime() - 30 * DAY_MS;
  const since90 = now.getTime() - 90 * DAY_MS;
  const firstWeek = weekStart(
    new Date(now.getTime() - (WEEKS - 1) * 7 * DAY_MS),
  );
  const weekly = Array.from({ length: WEEKS }, (_, index) => ({
    weekStart: new Date(firstWeek.getTime() + index * 7 * DAY_MS)
      .toISOString()
      .slice(0, 10),
    opened: 0,
    closed: 0,
  }));
  const weekIndex = (date: Date) =>
    Math.floor(
      (weekStart(date).getTime() - firstWeek.getTime()) / (7 * DAY_MS),
    );

  let open = 0;
  let closedLast30Days = 0;
  let closeDays = 0;
  let closeCount = 0;
  const byType = new Map<string, { label: string; count: number }>();
  const bySeverity = new Map<string, number>(
    ISSUE_SEVERITIES.map((key) => [key, 0]),
  );
  const bySource = new Map<string, number>(
    ISSUE_SOURCES.map((key) => [key, 0]),
  );
  const ageing = new Map<string, number>(
    ["0-7", "8-30", "31-90", "90+"].map((key) => [key, 0]),
  );
  const bySupplier = new Map<string, { label: string; count: number }>();
  let periodOpened = 0;
  let periodClosed = 0;
  const breakdown = (row: (typeof rows)[number]) => {
    const typeKey = row.typeId ?? "";
    const type = byType.get(typeKey) ?? { label: row.typeName ?? "", count: 0 };
    type.count += 1;
    byType.set(typeKey, type);
    bySeverity.set(row.severity, (bySeverity.get(row.severity) ?? 0) + 1);
    bySource.set(row.source, (bySource.get(row.source) ?? 0) + 1);
    if (row.supplierId) {
      const supplier = bySupplier.get(row.supplierId) ?? {
        label: row.supplierName ?? "",
        count: 0,
      };
      supplier.count += 1;
      bySupplier.set(row.supplierId, supplier);
    }
  };

  for (const row of rows) {
    if (period) {
      if (inPeriod(row.createdAt, input.from, input.to)) {
        periodOpened += 1;
        breakdown(row);
      }
      if (row.closedAt && inPeriod(row.closedAt, input.from, input.to)) {
        periodClosed += 1;
      }
    }
    const openedWeek = weekly[weekIndex(row.createdAt)];
    if (openedWeek) openedWeek.opened += 1;
    if (row.closedAt) {
      const closedWeek = weekly[weekIndex(row.closedAt)];
      if (closedWeek) closedWeek.closed += 1;
      if (row.closedAt.getTime() >= since30) closedLast30Days += 1;
      if (row.closedAt.getTime() >= since90) {
        closeDays +=
          (row.closedAt.getTime() - row.createdAt.getTime()) / DAY_MS;
        closeCount += 1;
      }
      continue;
    }
    open += 1;
    if (!period) breakdown(row);
    const days = Math.floor((now.getTime() - row.createdAt.getTime()) / DAY_MS);
    const bucket = ageBucket(days);
    ageing.set(bucket, (ageing.get(bucket) ?? 0) + 1);
  }

  // Open actions of open NCRs: how many NCRs wait on containment, and how
  // many actions are past their due day.
  const openActions = and(
    eq(qualityIssueTable.workspaceId, input.workspaceId),
    isNull(qualityIssueTable.closedAt),
    isNull(issueTaskTable.deletedAt),
    isNull(taskTable.deletedAt),
    notHiddenProject(issueTaskTable.projectId, input.hidden),
    openActionSql,
  );
  const actionRows = () =>
    db
      .select({
        issues: countDistinct(qualityActionTable.issueId),
        actions: countDistinct(qualityActionTable.taskId),
      })
      .from(qualityActionTable)
      .innerJoin(
        qualityIssueTable,
        eq(qualityIssueTable.id, qualityActionTable.issueId),
      )
      .innerJoin(
        issueTaskTable,
        eq(issueTaskTable.id, qualityIssueTable.taskId),
      )
      .innerJoin(taskTable, eq(taskTable.id, qualityActionTable.taskId))
      .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId));
  const timezone = await getWorkspaceTimezone(input.workspaceId);
  const today = startOfLocalDayUtc(todayInTimezone(timezone, now), timezone);
  const [[uncontained], [overdue]] = await Promise.all([
    actionRows().where(
      and(openActions, eq(qualityActionTable.kind, "containment")),
    ),
    actionRows().where(
      and(
        openActions,
        notHiddenProject(taskTable.projectId, input.hidden),
        lt(taskTable.dueDate, today),
      ),
    ),
  ]);

  // Checklists signed off in projects and inspection lots decided here.
  const [[runs], [lots]] = await Promise.all([
    db
      .select({
        completed: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${inspectionRunTable.outcome} = 'fail')::int`,
      })
      .from(inspectionRunTable)
      .where(
        and(
          eq(inspectionRunTable.workspaceId, input.workspaceId),
          eq(inspectionRunTable.status, "completed"),
          sql`${inspectionRunTable.completedAt} >= ${new Date(since30)}`,
          notHiddenProject(inspectionRunTable.projectId, input.hidden),
        ),
      ),
    db
      .select({
        completed: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${inspectionLotTable.status} = 'rejected')::int`,
      })
      .from(inspectionLotTable)
      .where(
        and(
          eq(inspectionLotTable.workspaceId, input.workspaceId),
          inArray(inspectionLotTable.status, ["accepted", "rejected"]),
          gte(inspectionLotTable.decidedAt, new Date(since30)),
          lotInView(input.hidden),
        ),
      ),
  ]);

  const counts = (map: Map<string, number>) =>
    [...map.entries()].map(([key, count]) => ({ key, label: key, count }));

  return {
    open,
    uncontained: uncontained?.issues ?? 0,
    overdueActions: overdue?.actions ?? 0,
    closedLast30Days,
    averageDaysToClose:
      closeCount > 0 ? Math.round((closeDays / closeCount) * 10) / 10 : null,
    weekly,
    byType: [...byType.entries()]
      .map(([key, value]) => ({ key, label: value.label, count: value.count }))
      .sort((a, b) => b.count - a.count),
    bySeverity: counts(bySeverity),
    bySource: counts(bySource),
    bySupplier: input.includeSuppliers
      ? [...bySupplier.entries()]
          .map(([key, value]) => ({
            key,
            label: value.label,
            count: value.count,
          }))
          .sort((a, b) => b.count - a.count)
      : null,
    period: period
      ? {
          from: input.from ?? null,
          to: input.to ?? null,
          opened: periodOpened,
          closed: periodClosed,
        }
      : null,
    ageing: counts(ageing),
    inspections: {
      completed: (runs?.completed ?? 0) + (lots?.completed ?? 0),
      failed: (runs?.failed ?? 0) + (lots?.failed ?? 0),
    },
    gauges: input.includeGauges
      ? (await listGauges(input.workspaceId, {}, now)).counts
      : null,
  };
}
