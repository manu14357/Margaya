import { and, count, desc, eq, gte, lt, or, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionAnswerTable,
  inspectionRunTable,
  projectTable,
  taskTable,
} from "../database/schema";
import type { z } from "../openapi";
import { canSeeProject } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import {
  loadRun,
  runSections,
  selectRunSummaries,
  toRunSummary,
} from "./queries";
import { listTaskRuns } from "./runs";
import type { exportRunsQuery, listRunsQuery } from "./schema";

export const MAX_EXPORT_ROWS = 10_000;

type Filters = z.infer<typeof exportRunsQuery>;

function dayStart(day: string) {
  return new Date(`${day}T00:00:00.000Z`);
}

function filterCondition(projectId: string, filters: Filters): SQL {
  const conditions: (SQL | undefined)[] = [
    eq(inspectionRunTable.projectId, projectId),
    // A trashed task's runs read as gone with it.
    sql`${taskTable.deletedAt} is null`,
  ];
  if (filters.from) {
    conditions.push(gte(inspectionRunTable.createdAt, dayStart(filters.from)));
  }
  if (filters.to) {
    const next = dayStart(filters.to);
    next.setUTCDate(next.getUTCDate() + 1);
    conditions.push(lt(inspectionRunTable.createdAt, next));
  }
  if (filters.checklistId) {
    conditions.push(eq(inspectionRunTable.checklistId, filters.checklistId));
  }
  if (filters.outcome) {
    conditions.push(eq(inspectionRunTable.outcome, filters.outcome));
  }
  if (filters.status) {
    conditions.push(eq(inspectionRunTable.status, filters.status));
  }
  if (filters.performerId) {
    conditions.push(eq(inspectionRunTable.performedBy, filters.performerId));
  }
  return and(...conditions) as SQL;
}

function encodeCursor(row: { createdAt: Date; id: string }) {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString(
    "base64url",
  );
}

function decodeCursor(cursor: string) {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const date = at ? new Date(at) : null;
  if (!date || Number.isNaN(date.getTime()) || !id) {
    throw new HTTPException(400, { message: "Invalid cursor" });
  }
  return { date, id };
}

/** A page of the project's runs, newest first, with totals for the filters. */
export async function listProjectRuns(
  projectId: string,
  query: z.infer<typeof listRunsQuery>,
  access: { assets: boolean },
) {
  const limit = query.limit ?? 50;
  const where = filterCondition(projectId, query);
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  const page = await selectRunSummaries(
    after
      ? and(
          where,
          or(
            lt(inspectionRunTable.createdAt, after.date),
            and(
              eq(inspectionRunTable.createdAt, after.date),
              lt(inspectionRunTable.id, after.id),
            ),
          ),
        )
      : where,
  )
    .orderBy(desc(inspectionRunTable.createdAt), desc(inspectionRunTable.id))
    .limit(limit + 1);

  const [totals] = await db
    .select({
      total: count(),
      completed:
        sql<number>`count(*) filter (where ${inspectionRunTable.status} = 'completed')`.mapWith(
          Number,
        ),
      passed:
        sql<number>`count(*) filter (where ${inspectionRunTable.outcome} = 'pass')`.mapWith(
          Number,
        ),
      failed:
        sql<number>`count(*) filter (where ${inspectionRunTable.outcome} = 'fail')`.mapWith(
          Number,
        ),
    })
    .from(inspectionRunTable)
    .innerJoin(taskTable, eq(taskTable.id, inspectionRunTable.taskId))
    .where(where);

  const rows = page.slice(0, limit);
  const last = rows.at(-1);
  const completed = totals?.completed ?? 0;
  const failed = totals?.failed ?? 0;
  return {
    runs: rows.map((row) => toRunSummary(row, access)),
    summary: {
      total: Number(totals?.total ?? 0),
      completed,
      passed: totals?.passed ?? 0,
      failed,
      failRate: completed > 0 ? failed / completed : null,
    },
    nextCursor:
      page.length > limit && last
        ? encodeCursor({ createdAt: last.run.createdAt, id: last.run.id })
        : null,
  };
}

const CSV_HEADER = [
  "Inspection",
  "Task",
  "Task title",
  "Checklist",
  "Version",
  "Status",
  "Asset or location",
  "Performed by",
  "Started at",
  "Completed at",
  "Score",
  "Outcome",
  "Critical failure",
  "Failed items",
  "Sign-off",
  "Amended at",
];

/** The filtered runs as CSV text (one row per run), newest first. */
export async function exportProjectRunsCsv(
  projectId: string,
  filters: Filters,
  access: { assets: boolean },
) {
  const rows = await selectRunSummaries(filterCondition(projectId, filters))
    .orderBy(desc(inspectionRunTable.createdAt), desc(inspectionRunTable.id))
    .limit(MAX_EXPORT_ROWS);
  const iso = (date: Date | null) => (date ? date.toISOString() : "");
  let out = CSV_BOM + csvLine(CSV_HEADER);
  for (const row of rows) {
    const summary = toRunSummary(row, access);
    out += csvLine([
      summary.id,
      summary.task.key,
      summary.task.title,
      summary.checklistName,
      summary.version ?? "",
      summary.status,
      [
        summary.asset ? `${summary.asset.code} ${summary.asset.name}` : "",
        summary.location ?? "",
      ]
        .filter(Boolean)
        .join(" / "),
      summary.performer?.name ?? "",
      iso(summary.startedAt),
      iso(summary.completedAt),
      summary.score ?? "",
      summary.outcome ?? "",
      summary.criticalFailed ? "yes" : "no",
      summary.failedCount,
      row.run.signOffStatement ?? "",
      iso(summary.amendedAt),
    ]);
  }
  return out;
}

/**
 * The task's runs, plus where it came from when it is a follow-up of a
 * failed item in a project the caller can see.
 */
export async function taskInspections(
  taskId: string,
  userId: string,
  access: { assets: boolean },
) {
  const runs = await listTaskRuns(taskId, access);
  const [origin] = await db
    .select({
      runId: inspectionAnswerTable.runId,
      itemId: inspectionAnswerTable.itemId,
    })
    .from(inspectionAnswerTable)
    .where(eq(inspectionAnswerTable.followUpTaskId, taskId))
    .limit(1);
  let followUpOf = null;
  if (origin) {
    const { run, checklist } = await loadRun(origin.runId);
    if (await canSeeProject(userId, run.projectId)) {
      const { sections } = await runSections(run);
      const item = sections
        .flatMap((section) => section.items)
        .find((entry) => entry.id === origin.itemId);
      const [task] = await db
        .select({
          title: taskTable.title,
          number: taskTable.number,
          projectId: taskTable.projectId,
          slug: projectTable.slug,
          deletedAt: taskTable.deletedAt,
        })
        .from(taskTable)
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(eq(taskTable.id, run.taskId))
        .limit(1);
      if (task && !task.deletedAt) {
        followUpOf = {
          runId: run.id,
          itemId: origin.itemId,
          itemLabel: item?.label ?? "",
          checklistName: checklist.name,
          task: {
            id: run.taskId,
            key: formatTaskKey(task.slug, task.number),
            title: task.title,
            projectId: task.projectId,
          },
        };
      }
    }
  }
  return { runs, followUpOf };
}
