import { and, desc, inArray } from "drizzle-orm";
import { pickListFilters } from "../app-record/export-filters";
import type { AppRecordExport } from "../app-record/registry";
import db from "../database";
import { projectTable, qualityIssueTable } from "../database/schema";
import { listGauges } from "./gauges";
import {
  issueListConditions,
  selectIssueSummaries,
  toIssueSummaries,
} from "./queries";
import { listGaugesQuery, listIssuesQuery } from "./schema";

// CSV exports of the Quality lists (Export CSV on the NCR and gauge lists).
// The query is the list's own filters, so the file matches the screen.
// Display values only: names, numbers, enums and dates; never notes or free
// text beyond the title, and nothing the list itself does not show.

const {
  limit: _limit,
  cursor: _cursor,
  ...issueFilterShape
} = listIssuesQuery.shape;

export const issueExport: AppRecordExport = {
  fileName: "quality-issues",
  columns: [
    "number",
    "title",
    "task",
    "project",
    "assignees",
    "due_date",
    "status",
    "severity",
    "source",
    "issue_type",
    "quantity",
    "containment",
    "lines",
    "lines_pending",
    "opened_at",
    "closed_at",
  ],
  rows: async (workspaceId, query, limit, viewer) => {
    const { mine, ...filter } = pickListFilters(issueFilterShape, query);
    const rows = await selectIssueSummaries(
      and(
        ...issueListConditions(
          workspaceId,
          mine === "true" ? { ...filter, assigneeId: viewer.userId } : filter,
          [...viewer.hiddenProjectIds],
        ),
      ),
    )
      .orderBy(desc(qualityIssueTable.createdAt), desc(qualityIssueTable.id))
      .limit(limit);
    const issues = await toIssueSummaries(rows);
    const projectIds = [...new Set(issues.map((issue) => issue.projectId))];
    const projects =
      projectIds.length === 0
        ? []
        : await db
            .select({ id: projectTable.id, name: projectTable.name })
            .from(projectTable)
            .where(inArray(projectTable.id, projectIds));
    const projectName = new Map(projects.map((row) => [row.id, row.name]));
    return issues.map((issue) => [
      issue.number,
      issue.task.title,
      issue.task.key,
      projectName.get(issue.projectId) ?? null,
      issue.task.assignees.map((person) => person.name).join(", ") || null,
      issue.task.dueDate,
      issue.closedAt ? "closed" : "open",
      issue.severity,
      issue.source,
      issue.issueType?.name ?? null,
      issue.quantity,
      issue.containment,
      issue.lines.total,
      issue.lines.pending,
      issue.createdAt,
      issue.closedAt,
    ]);
  },
};

export const gaugeExport: AppRecordExport = {
  fileName: "gauges",
  columns: [
    "number",
    "code",
    "name",
    "location",
    "status",
    "role",
    "calibration_interval_days",
    "last_calibrated_at",
    "last_result",
    "next_calibration_due",
    "owner",
    "gauge_type",
  ],
  // Gauges are workspace-level register items with no project, so the
  // viewer's hidden projects change nothing here.
  rows: async (workspaceId, query, limit) => {
    const filter = pickListFilters(listGaugesQuery.shape, query);
    const { gauges } = await listGauges(workspaceId, filter);
    return gauges
      .slice(0, limit)
      .map((gauge) => [
        gauge.number,
        gauge.code,
        gauge.name,
        gauge.location?.name ?? null,
        gauge.status,
        gauge.gaugeRole,
        gauge.calibrationIntervalDays,
        gauge.lastCalibratedAt,
        gauge.lastResult,
        gauge.nextCalibrationDue,
        gauge.owner?.name ?? null,
        gauge.gaugeType?.name ?? null,
      ]);
  },
};
