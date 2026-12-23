import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestTable,
  columnTable,
  inspectionChecklistTable,
  inspectionRunTable,
  projectTable,
  qualityActionTable,
  qualityIssueLineTable,
  qualityIssueLinkTable,
  qualityIssueTable,
  qualityIssueTypeTable,
  recordTaskLinkTable,
  registerItemTable,
  taskAssigneeTable,
  taskTable,
  userTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { assigneeDetailsOfTasks } from "../task/assignees";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { ISSUE_NOT_FOUND } from "./access";
import { lineSteps } from "./carry-out";
import { suggestedHoldLines } from "./issue-lots";
import { RECORD_TYPE } from "./platform";
import { closeFindings, deriveContainment } from "./rules";
import { qualitySettings } from "./settings";
import type { ActionKind, ContainmentState } from "./types";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Reader = Pick<Transaction, "select">;

// Reads of the Quality app. They join the NCR to its task for the title and
// key, but never the other way round: task and board reads stay untouched.

/** Live containment actions of an issue: not trashed, not cancelled. */
const containmentSql = sql<ContainmentState>`(
  select case
    when count(*) = 0 then 'not_needed'
    when bool_or(t.completed_at is null) then 'uncontained'
    else 'contained'
  end
  from ${qualityActionTable} qa
  join ${taskTable} t on t.id = qa.task_id
  left join ${columnTable} col on col.id = t.column_id
  where qa.issue_id = ${qualityIssueTable.id}
    and qa.kind = 'containment'
    and t.deleted_at is null
    and coalesce(col.status_group, '') <> 'cancelled'
)`;

const lineTotalSql = sql<number>`(
  select count(*)::int from ${qualityIssueLineTable} l
  where l.issue_id = ${qualityIssueTable.id}
)`;

const linePendingSql = sql<number>`(
  select count(*)::int from ${qualityIssueLineTable} l
  where l.issue_id = ${qualityIssueTable.id} and l.disposition = 'pending'
)`;

export function selectIssueSummaries(
  where: SQL | undefined,
  reader: Reader = db,
) {
  return reader
    .select({
      issue: qualityIssueTable,
      taskTitle: taskTable.title,
      taskNumber: taskTable.number,
      taskStatus: taskTable.status,
      taskDueDate: taskTable.dueDate,
      taskProjectId: taskTable.projectId,
      slug: projectTable.slug,
      typeName: qualityIssueTypeTable.name,
      containment: containmentSql,
      lineTotal: lineTotalSql,
      linePending: linePendingSql,
    })
    .from(qualityIssueTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      qualityIssueTypeTable,
      eq(qualityIssueTypeTable.id, qualityIssueTable.issueTypeId),
    )
    .where(and(isNull(taskTable.deletedAt), where));
}

type SummaryRow = Awaited<ReturnType<typeof selectIssueSummaries>>[number];

type Assignees = Awaited<ReturnType<typeof assigneeDetailsOfTasks>>;

/** Summaries with their tasks' owners, read in one query for the page. */
export async function toIssueSummaries(
  rows: readonly SummaryRow[],
  reader: Reader = db,
) {
  const owners = await assigneeDetailsOfTasks(
    rows.map((row) => row.issue.taskId),
    reader,
  );
  return rows.map((row) => toIssueSummary(row, owners));
}

function toIssueSummary(row: SummaryRow, owners: Assignees) {
  const { issue } = row;
  return {
    id: issue.id,
    number: issue.number,
    workspaceId: issue.workspaceId,
    // The task's current project: the stored copy trails a moved task.
    projectId: row.taskProjectId,
    task: {
      id: issue.taskId,
      key: formatTaskKey(row.slug, row.taskNumber),
      title: row.taskTitle,
      projectId: row.taskProjectId,
      status: row.taskStatus,
      dueDate: row.taskDueDate,
      assignees: owners.get(issue.taskId) ?? [],
    },
    source: issue.source,
    severity: issue.severity,
    issueType:
      issue.issueTypeId && row.typeName !== null
        ? { id: issue.issueTypeId, name: row.typeName }
        : null,
    quantity: issue.quantity,
    // The id only; the supplier's name is read through the
    // supplier routes (supplier:read).
    supplierId: issue.supplierId ?? null,
    containment: row.containment ?? "not_needed",
    lines: { total: row.lineTotal ?? 0, pending: row.linePending ?? 0 },
    closedAt: issue.closedAt,
    createdAt: issue.createdAt,
  };
}

// --- Cursor ----------------------------------------------------------------

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [stamp, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const createdAt = new Date(stamp ?? "");
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw new HTTPException(400, { message: "Invalid cursor" });
  }
  return { createdAt, id };
}

export type ListIssuesFilter = {
  status?: "open" | "closed";
  severity?: string;
  source?: string;
  issueTypeId?: string;
  supplierId?: string;
  projectId?: string;
  itemId?: string;
  recordType?: string;
  recordId?: string;
  containment?: ContainmentState;
  /** Only NCRs whose task is assigned to this person. */
  assigneeId?: string;
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
};

/**
 * The list's filters as SQL (cursor and limit aside), shared by the list
 * and its CSV export so the file always matches the screen.
 */
export function issueListConditions(
  workspaceId: string,
  filter: Omit<ListIssuesFilter, "limit" | "cursor">,
  hidden: readonly string[],
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [
    eq(qualityIssueTable.workspaceId, workspaceId),
    notHiddenProject(taskTable.projectId, hidden),
  ];
  if (filter.status === "open")
    conditions.push(isNull(qualityIssueTable.closedAt));
  if (filter.status === "closed") {
    conditions.push(sql`${qualityIssueTable.closedAt} is not null`);
  }
  if (filter.severity) {
    conditions.push(eq(qualityIssueTable.severity, filter.severity as never));
  }
  if (filter.source) {
    conditions.push(eq(qualityIssueTable.source, filter.source as never));
  }
  if (filter.issueTypeId) {
    conditions.push(eq(qualityIssueTable.issueTypeId, filter.issueTypeId));
  }
  if (filter.projectId) {
    conditions.push(eq(taskTable.projectId, filter.projectId));
  }
  if (filter.itemId) {
    conditions.push(sql`exists (
      select 1 from ${qualityIssueLineTable} l
      where l.issue_id = ${qualityIssueTable.id} and l.item_id = ${filter.itemId}
    )`);
  }
  if (filter.supplierId) {
    conditions.push(eq(qualityIssueTable.supplierId, filter.supplierId));
  }
  if (filter.recordType && filter.recordId) {
    conditions.push(sql`exists (
      select 1 from ${qualityIssueLinkTable} k
      where k.issue_id = ${qualityIssueTable.id}
        and k.record_type = ${filter.recordType}
        and k.record_id = ${filter.recordId}
    )`);
  }
  if (filter.containment) {
    conditions.push(sql`${containmentSql} = ${filter.containment}`);
  }
  if (filter.assigneeId) {
    conditions.push(sql`exists (
      select 1 from ${taskAssigneeTable} ta
      where ta.task_id = ${qualityIssueTable.taskId}
        and ta.user_id = ${filter.assigneeId}
    )`);
  }
  if (filter.from) {
    conditions.push(
      sql`${qualityIssueTable.createdAt} >= ${new Date(`${filter.from}T00:00:00Z`)}`,
    );
  }
  if (filter.to) {
    conditions.push(
      sql`${qualityIssueTable.createdAt} < ${new Date(`${filter.to}T00:00:00Z`)}::timestamptz + interval '1 day'`,
    );
  }
  if (filter.q) {
    const pattern = `%${filter.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push(
      or(
        sql`${qualityIssueTable.number} ilike ${pattern}`,
        sql`${taskTable.title} ilike ${pattern}`,
      ),
    );
  }
  return conditions;
}

/**
 * The workspace's NCRs, newest first, without hidden projects. Visibility
 * and the project filter go by the task's current project.
 */
export async function listIssues(
  workspaceId: string,
  filter: ListIssuesFilter,
  hidden: readonly string[],
) {
  const limit = filter.limit ?? 50;
  const conditions = issueListConditions(workspaceId, filter, hidden);
  if (filter.cursor) {
    const cursor = decodeCursor(filter.cursor);
    conditions.push(
      or(
        lt(qualityIssueTable.createdAt, cursor.createdAt),
        and(
          eq(qualityIssueTable.createdAt, cursor.createdAt),
          lt(qualityIssueTable.id, cursor.id),
        ),
      ),
    );
  }
  const rows = await selectIssueSummaries(and(...conditions))
    .orderBy(desc(qualityIssueTable.createdAt), desc(qualityIssueTable.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    issues: await toIssueSummaries(page),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(last.issue.createdAt, last.issue.id)
        : null,
  };
}

// --- Detail ----------------------------------------------------------------

async function peopleById(
  ids: readonly (string | null)[],
  reader: Reader = db,
) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0)
    return new Map<
      string,
      { id: string; name: string; image: string | null }
    >();
  const rows = await reader
    .select({ id: userTable.id, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(inArray(userTable.id, wanted));
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * The NCR's own task inside action reads (the plain task join is the
 * action's sub-task). Its current project decides who sees the NCR.
 */
export const issueTaskTable = alias(taskTable, "quality_issue_task");

/** An action still to do: neither done nor cancelled. */
export const openActionSql = and(
  isNull(taskTable.completedAt),
  sql`coalesce(${columnTable.group}, '') <> 'cancelled'`,
);

/** Actions of the given issues, with their task's state and owners. */
export async function loadActions(
  where: SQL | undefined,
  reader: Reader = db,
  options: { byDueDate?: boolean; limit?: number } = {},
) {
  const query = reader
    .select({
      taskId: qualityActionTable.taskId,
      issueId: qualityActionTable.issueId,
      issueNumber: qualityIssueTable.number,
      kind: qualityActionTable.kind,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      status: taskTable.status,
      slug: projectTable.slug,
      completedAt: taskTable.completedAt,
      dueDate: taskTable.dueDate,
      group: columnTable.group,
    })
    .from(qualityActionTable)
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, qualityActionTable.issueId),
    )
    .innerJoin(issueTaskTable, eq(issueTaskTable.id, qualityIssueTable.taskId))
    .innerJoin(taskTable, eq(taskTable.id, qualityActionTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(and(isNull(taskTable.deletedAt), where))
    .orderBy(
      ...(options.byDueDate ? [sql`${taskTable.dueDate} asc nulls last`] : []),
      asc(qualityActionTable.createdAt),
    );
  const rows = await (options.limit ? query.limit(options.limit) : query);
  const owners = await assigneeDetailsOfTasks(
    rows.map((row) => row.taskId),
    reader,
  );
  return rows.map((row) => ({
    taskId: row.taskId,
    key: formatTaskKey(row.slug, row.number),
    title: row.title,
    kind: row.kind as ActionKind,
    done: row.completedAt !== null,
    cancelled: row.group === "cancelled",
    dueDate: row.dueDate,
    projectId: row.projectId,
    status: row.status,
    assignees: owners.get(row.taskId) ?? [],
    issue: { id: row.issueId, number: row.issueNumber },
  }));
}

export type ActionRow = Awaited<ReturnType<typeof loadActions>>[number];

/** The action states the rules read: cancelled actions drop out. */
export function actionStates(actions: readonly ActionRow[]) {
  return actions
    .filter((action) => !action.cancelled)
    .map((action) => ({ kind: action.kind, done: action.done }));
}

export async function loadLines(issueId: string, reader: Reader = db) {
  return reader
    .select()
    .from(qualityIssueLineTable)
    .where(eq(qualityIssueLineTable.issueId, issueId))
    .orderBy(
      asc(qualityIssueLineTable.createdAt),
      asc(qualityIssueLineTable.id),
    );
}

async function loadLinks(
  issueId: string,
  hidden: ReadonlySet<string>,
  reader: Reader = db,
) {
  const rows = await reader
    .select({
      link: qualityIssueLinkTable,
      projectName: projectTable.name,
      itemCode: registerItemTable.code,
      itemName: registerItemTable.name,
      runProjectId: inspectionRunTable.projectId,
      runChecklist: inspectionChecklistTable.name,
      runCompletedAt: inspectionRunTable.completedAt,
    })
    .from(qualityIssueLinkTable)
    .leftJoin(
      projectTable,
      eq(projectTable.id, qualityIssueLinkTable.projectId),
    )
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, qualityIssueLinkTable.registerItemId),
    )
    .leftJoin(
      inspectionRunTable,
      eq(inspectionRunTable.id, qualityIssueLinkTable.inspectionRunId),
    )
    .leftJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, inspectionRunTable.checklistId),
    )
    .where(eq(qualityIssueLinkTable.issueId, issueId))
    .orderBy(asc(qualityIssueLinkTable.createdAt));
  return rows.map((row) => {
    const { link } = row;
    const projectOf =
      link.targetType === "project"
        ? link.projectId
        : link.targetType === "inspection_run"
          ? row.runProjectId
          : null;
    const isHidden = projectOf !== null && hidden.has(projectOf);
    const targetId =
      link.projectId ??
      link.registerItemId ??
      link.inspectionRunId ??
      link.recordId ??
      null;
    let label: string | null = null;
    if (!isHidden) {
      if (link.targetType === "project") label = row.projectName;
      else if (link.targetType === "asset" && row.itemCode !== null) {
        label = `${row.itemCode} · ${row.itemName}`;
      } else if (link.targetType === "inspection_run") {
        label = row.runChecklist;
      }
    }
    return {
      id: link.id,
      targetType: link.targetType,
      targetId: isHidden ? null : targetId,
      label,
      hidden: isHidden,
      projectId:
        link.targetType === "inspection_run" && !isHidden
          ? row.runProjectId
          : null,
      recordType: link.recordType,
      referenceKind: link.referenceKind,
      referenceText: link.referenceText,
      createdAt: link.createdAt,
    };
  });
}

/**
 * The change requests whose task links to the NCR (started from it, or
 * linked later), oldest first. Those in a project the caller can't see stay
 * out.
 */
async function changeRequestsOfIssue(
  issueId: string,
  hidden: readonly string[],
  reader: Reader,
) {
  const rows = await reader
    .select({
      id: changeRequestTable.id,
      number: changeRequestTable.number,
      stage: changeRequestTable.stage,
      taskId: changeRequestTable.taskId,
      projectId: taskTable.projectId,
    })
    .from(recordTaskLinkTable)
    .innerJoin(
      changeRequestTable,
      eq(changeRequestTable.taskId, recordTaskLinkTable.taskId),
    )
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(
      and(
        eq(recordTaskLinkTable.recordType, RECORD_TYPE.issue),
        eq(recordTaskLinkTable.recordId, issueId),
        isNull(taskTable.deletedAt),
      ),
    )
    .orderBy(asc(changeRequestTable.createdAt));
  return rows.filter((row) => !hidden.includes(row.projectId));
}

/** The full NCR as the API answers it. */
export async function issueDetail(
  issueId: string,
  hidden: readonly string[],
  reader: Reader = db,
) {
  const [row] = await selectIssueSummaries(
    eq(qualityIssueTable.id, issueId),
    reader,
  ).limit(1);
  if (!row) throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
  const [lines, links, actions, settings, changeRequests] = await Promise.all([
    loadLines(issueId, reader),
    loadLinks(issueId, new Set(hidden), reader),
    loadActions(eq(qualityActionTable.issueId, issueId), reader),
    qualitySettings(row.issue.workspaceId, reader),
    changeRequestsOfIssue(issueId, hidden, reader),
  ]);
  const people = await peopleById(
    [
      row.issue.closedBy,
      row.issue.createdBy,
      ...lines.map((line) => line.decidedBy),
    ],
    reader,
  );
  const personOf = (id: string | null) =>
    id ? (people.get(id) ?? null) : null;
  const states = actionStates(actions);
  const [summary] = await toIssueSummaries([row], reader);
  if (!summary) throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
  const suggested = await suggestedHoldLines(reader, row.issue, lines);
  const steps = await lineSteps(row.issue, lines, reader);
  return {
    ...summary,
    containment: deriveContainment(states),
    closedBy: personOf(row.issue.closedBy),
    createdBy: personOf(row.issue.createdBy),
    lineItems: lines.map((line) => ({
      id: line.id,
      itemId: line.itemId,
      lotId: line.lotId,
      description: line.description,
      lotOrSerial: line.lotOrSerial,
      quantity: line.quantity,
      disposition: line.disposition,
      decidedBy: personOf(line.decidedBy),
      decidedAt: line.decidedAt,
      reworkDoneAt: line.reworkDoneAt,
      note: line.note,
      holdSuggested: suggested.has(line.id),
      carryOut: steps.get(line.id) ?? null,
      createdAt: line.createdAt,
    })),
    links,
    changeRequests,
    // Containment and the close checks read every action; the rows of a
    // project the caller can't see stay out.
    actions: actions.filter((action) => !hidden.includes(action.projectId)),
    closeFindings: row.issue.closedAt
      ? []
      : closeFindings({
          lines: lines.map((line) => ({
            ...line,
            carryOut: steps.get(line.id)?.state ?? null,
          })),
          actions: states,
          closeRequiresVerification: settings.closeRequiresVerification,
        }),
  };
}

export type IssueDetail = Awaited<ReturnType<typeof issueDetail>>;
