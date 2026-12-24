import { addDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { isClosedGroup } from "../column/groups";
import db from "../database";
import {
  columnTable,
  inspectionChecklistTable,
  inspectionRunTable,
  inventoryDocumentTable,
  projectTable,
  qualityActionTable,
  qualityIssueLineTable,
  qualityIssueLinkTable,
  qualityIssueTable,
  qualityIssueTypeTable,
  registerItemTable,
  taskRelationTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { TaskCreateProbe } from "../inspection/follow-up";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { notHiddenProject } from "../project/visibility";
import type { SigningStep } from "../signature/service";
import { archivedTaskLanding } from "../task/archive";
import { hasAnyAssignee } from "../task/assignees";
import createTask from "../task/controllers/create-task";
import updateTaskStatus from "../task/controllers/update-task-status";
import reopenLockedTask from "../task-approval/controllers/reopen-task";
import { assertTaskUnlocked, lockedTaskIds } from "../task-approval/guards";
import { assertQuantityFitsItem } from "../unit/service";
import { acknowledgementChanges } from "../utils/posting/preflight";
import {
  type PostingContext,
  withSafePosting,
} from "../utils/posting/safe-posting";
import { ISSUE_NOT_FOUND, type IssueRow } from "./access";
import { lineSteps } from "./carry-out";
import { fillLots, holdSuggestedLots, settleIssueLots } from "./issue-lots";
import {
  nextNumber,
  RECORD_TYPE,
  removeRecordPlatformData,
  SEQUENCE,
  writeHistory,
} from "./platform";
import {
  actionStates,
  issueDetail,
  issueTaskTable,
  loadActions,
  loadLines,
  openActionSql,
  type Transaction,
} from "./queries";
import { assertFindingsCleared, closeFindings } from "./rules";
import { qualitySettings } from "./settings";
import type {
  ActionKind,
  Disposition,
  IssueSeverity,
  IssueSource,
  LinkRecordType,
  ReferenceKind,
} from "./types";

// NCR writes. Each one runs the same checks whoever calls it (web, floor
// device, API key, MCP, AI agent).

export type IssueCaller = {
  userId: string;
  hidden: readonly string[];
  /** lot:hold. Without it, naming a lot only suggests its hold. */
  mayHoldLots?: boolean;
};

/**
 * The unique index a write ran into, or null for any other error. Drizzle
 * wraps the driver's error, so the Postgres code sits on `cause`.
 */
export function uniqueViolation(error: unknown): { constraint: string } | null {
  for (const candidate of [error, (error as { cause?: unknown })?.cause]) {
    const pg = candidate as { code?: string; constraint?: string } | null;
    if (pg?.code === "23505") return { constraint: String(pg.constraint) };
  }
  return null;
}

const CLOSED_MESSAGE = "This NCR is closed. Reopen it before changing it.";

/** Refuses writes to a closed NCR or one whose task is locked. */
export async function assertIssueOpen(
  issue: Pick<IssueRow, "closedAt" | "taskId">,
) {
  if (issue.closedAt) throw new HTTPException(409, { message: CLOSED_MESSAGE });
  await assertTaskUnlocked(issue.taskId);
}

/**
 * Inside a write's transaction: holds the NCR's row and refuses once it is
 * closed. Every write to its material, links and actions takes this lock, so
 * none can slip in while a close decides that nothing is left open.
 */
export async function lockOpenIssue(tx: Transaction, issueId: string) {
  const [row] = await tx
    .select({ closedAt: qualityIssueTable.closedAt })
    .from(qualityIssueTable)
    .where(eq(qualityIssueTable.id, issueId))
    .for("update");
  if (!row) throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
  if (row.closedAt) throw new HTTPException(409, { message: CLOSED_MESSAGE });
}

/**
 * One write to an open NCR's material: the NCR's row first, then the lots it
 * names, with their events after the commit.
 */
function writeIssue(
  issue: Pick<IssueRow, "id" | "workspaceId">,
  caller: IssueCaller,
  scope: string,
  run: (context: PostingContext) => Promise<void>,
) {
  return withSafePosting(
    {
      workspaceId: issue.workspaceId,
      userId: caller.userId,
      scope,
      recordType: RECORD_TYPE.issue,
      recordId: issue.id,
      lock: async (tx) => {
        await lockOpenIssue(tx, issue.id);
        return issue;
      },
    },
    (_row, context) => run(context),
  );
}

/** Every item of the Items app named on a line belongs to the workspace. */
/**
 * The items named are the workspace's, and each quantity is one its item's
 * unit can have: half a piece could never be reworked, scrapped or sent back.
 */
async function assertMaterial(
  workspaceId: string,
  lines: readonly { itemId?: string | null; quantity?: number | null }[],
  executor: Executor = db,
) {
  const items = await loadStockItems(
    executor,
    workspaceId,
    lines.flatMap(({ itemId }) => itemId ?? []),
  );
  for (const { itemId, quantity } of lines) {
    if (!itemId) continue;
    const item = items.get(itemId);
    if (!item) throw new HTTPException(404, { message: "Item not found" });
    if (quantity === null || quantity === undefined) continue;
    // Six decimals, as stock quantities.
    assertQuantityFitsItem(addDecimal(quantity.toFixed(6), "0"), item);
  }
}

/** An NCR event: ids, number and the changed field names; never values. */
export function publishIssue(
  type: string,
  issue: Pick<
    IssueRow,
    "id" | "workspaceId" | "projectId" | "taskId" | "number"
  >,
  userId: string,
  extra: Record<string, unknown> = {},
) {
  return publishEvent(type, {
    workspaceId: issue.workspaceId,
    projectId: issue.projectId,
    taskId: issue.taskId,
    issueId: issue.id,
    number: issue.number,
    userId,
    ...extra,
  });
}

export function history(
  tx: Transaction,
  issue: Pick<IssueRow, "id" | "workspaceId">,
  action: string,
  actorId: string,
  changes?: Record<string, unknown> | null,
) {
  return writeHistory(tx, {
    workspaceId: issue.workspaceId,
    recordType: RECORD_TYPE.issue,
    recordId: issue.id,
    action,
    actorId,
    changes,
  });
}

/** A live NCR type of the workspace (an archived one only when unchanged). */
async function assertIssueType(
  workspaceId: string,
  typeId: string | null | undefined,
  current?: string | null,
) {
  if (!typeId || typeId === current) return;
  const [type] = await db
    .select({
      workspaceId: qualityIssueTypeTable.workspaceId,
      archivedAt: qualityIssueTypeTable.archivedAt,
    })
    .from(qualityIssueTypeTable)
    .where(eq(qualityIssueTypeTable.id, typeId))
    .limit(1);
  if (!type || type.workspaceId !== workspaceId) {
    throw new HTTPException(400, { message: "Unknown NCR type" });
  }
  if (type.archivedAt) {
    throw new HTTPException(400, { message: "The NCR type is archived" });
  }
}

async function taskOf(taskId: string) {
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
      deletedAt: taskTable.deletedAt,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  return task ?? null;
}

/** Project for a new task: in the workspace, visible, task:create, live. */
async function assertTaskProject(
  projectId: string,
  workspaceId: string,
  probe: TaskCreateProbe,
) {
  const [project] = await db
    .select({
      workspaceId: projectTable.workspaceId,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (!project || project.workspaceId !== workspaceId || project.deletedAt) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  const answer = await probe(projectId);
  if (answer === "hidden") {
    throw new HTTPException(404, { message: "Project not found" });
  }
  if (answer === "forbidden") {
    throw new HTTPException(403, {
      message: "Missing task:create permission in the project",
    });
  }
  if (project.archivedAt) {
    throw new HTTPException(400, { message: "The project is archived" });
  }
}

type LineInput = {
  itemId?: string | null;
  /** A lot of the Lots app; its item and number go on the line. */
  lotId?: string | null;
  description?: string;
  lotOrSerial?: string | null;
  quantity?: number | null;
  note?: string | null;
};
type NewLine = LineInput & { description: string };

type IssueFields = {
  source?: IssueSource;
  severity?: IssueSeverity;
  issueTypeId?: string | null;
  quantity?: number | null;
};

async function insertIssue(
  input: {
    workspaceId: string;
    projectId: string;
    taskId: string;
    userId: string;
    mayHoldLots?: boolean;
  } & IssueFields,
  lines: readonly NewLine[] = [],
  links: Omit<typeof qualityIssueLinkTable.$inferInsert, "issueId">[] = [],
) {
  const posting = {
    workspaceId: input.workspaceId,
    userId: input.userId,
    scope: "quality.issue_create",
    recordType: RECORD_TYPE.issue,
    recordId: input.taskId,
    lock: async () => input,
  };
  try {
    const { result } = await withSafePosting(posting, async (_row, context) => {
      const { tx } = context;
      const number = await nextNumber(tx, input.workspaceId, SEQUENCE.issue);
      const [issue] = await tx
        .insert(qualityIssueTable)
        .values({
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          taskId: input.taskId,
          number,
          source: input.source ?? "internal",
          severity: input.severity ?? "minor",
          issueTypeId: input.issueTypeId ?? null,
          quantity: input.quantity ?? null,
          createdBy: input.userId,
        })
        .returning();
      if (!issue) throw new HTTPException(500, { message: "Failed to create" });
      if (lines.length > 0) {
        // Lines are listed by their time: these keep the order they came in.
        const now = Date.now();
        await tx.insert(qualityIssueLineTable).values(
          lines.map((line, index) => ({
            issueId: issue.id,
            workspaceId: issue.workspaceId,
            itemId: line.itemId ?? null,
            lotId: line.lotId ?? null,
            description: line.description,
            lotOrSerial: line.lotOrSerial || null,
            quantity: line.quantity ?? null,
            createdBy: input.userId,
            createdAt: new Date(now + index),
          })),
        );
        await settleIssueLots(context, {
          issue,
          userId: input.userId,
          lotIds: lines.map((line) => line.lotId),
          mayHold: input.mayHoldLots,
        });
      }
      if (links.length > 0) {
        await tx
          .insert(qualityIssueLinkTable)
          .values(links.map((link) => ({ ...link, issueId: issue.id })));
      }
      await history(tx, issue, "created", input.userId, {
        source: issue.source,
        severity: issue.severity,
      });
      return issue;
    });
    return result;
  } catch (error) {
    if (uniqueViolation(error)?.constraint === "quality_issue_taskId_unique") {
      throw new HTTPException(409, { message: "This task already has an NCR" });
    }
    throw error;
  }
}

/**
 * Opens an NCR: on an existing task of the workspace (one NCR per task), or
 * on a new task in a project where the caller may create tasks. Affected
 * material and required actions can come with it.
 */
export async function createIssue(input: {
  workspaceId: string;
  caller: IssueCaller;
  probe: TaskCreateProbe;
  body: {
    taskId?: string;
    projectId?: string;
    title?: string;
    description?: string;
    assigneeIds?: string[];
    dueDate?: string;
    lines?: NewLine[];
    actions?: { kind: ActionKind; title: string; dueDate?: string }[];
  } & IssueFields;
  /** Records it comes from, checked by the caller: the way back to them. */
  records?: { recordType: LinkRecordType; recordId: string }[];
}) {
  const { workspaceId, caller, body } = input;
  await assertIssueType(workspaceId, body.issueTypeId);
  const lines = await fillLots(workspaceId, body.lines ?? []);
  await assertMaterial(workspaceId, lines);
  if (body.taskId && (body.assigneeIds || body.dueDate)) {
    throw new HTTPException(400, {
      message: "assigneeIds and dueDate are for a new task only",
    });
  }
  let taskId = body.taskId;
  let projectId: string;
  if (taskId) {
    const task = await taskOf(taskId);
    if (
      !task ||
      task.deletedAt ||
      task.workspaceId !== workspaceId ||
      caller.hidden.includes(task.projectId)
    ) {
      throw new HTTPException(404, { message: "Task not found" });
    }
    await assertTaskUnlocked(taskId);
    projectId = task.projectId;
    if (body.actions?.length && (await input.probe(projectId)) !== "ok") {
      throw new HTTPException(403, {
        message: "Missing task:create permission in the task's project",
      });
    }
  } else {
    if (!body.projectId || !body.title) {
      throw new HTTPException(400, {
        message: "Give a taskId, or a projectId and a title for a new task",
      });
    }
    await assertTaskProject(body.projectId, workspaceId, input.probe);
    projectId = body.projectId;
    const landing = await archivedTaskLanding(db, projectId, "entry");
    const task = await createTask({
      projectId,
      currentUserId: caller.userId,
      title: body.title,
      status: landing.status,
      description: body.description ?? "",
      priority: body.severity === "critical" ? "urgent" : "high",
      assigneeIds: body.assigneeIds,
      dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
    });
    taskId = task.id;
  }
  const issue = await insertIssue(
    {
      workspaceId,
      projectId,
      taskId,
      userId: caller.userId,
      mayHoldLots: caller.mayHoldLots,
      source: body.source,
      severity: body.severity,
      issueTypeId: body.issueTypeId,
      quantity: body.quantity,
    },
    lines,
    input.records?.map((record) => ({
      workspaceId,
      targetType: "record" as const,
      ...record,
      createdBy: caller.userId,
    })),
  );
  await publishIssue("quality.issue_created", issue, caller.userId, {
    severity: issue.severity,
    source: issue.source,
  });
  // One at a time, so the sub-tasks keep the order they were asked in.
  for (const action of body.actions ?? []) {
    await typeAction(issue, caller, {
      ...action,
      taskId: await openActionTask(issue, caller, projectId, action),
    });
  }
  return issueDetail(issue.id, caller.hidden);
}

/**
 * The NCR of a failed inspection: one per inspection. The task opens in the
 * checklist's follow-up project (else the inspection's), with one affected
 * material line per failed item and links to the inspection and its asset.
 * When the inspection already has its NCR, that one is returned.
 */
export async function createIssueFromInspection(input: {
  workspaceId: string;
  caller: IssueCaller;
  probe: TaskCreateProbe;
  runId: string;
  projectId?: string;
  issueTypeId?: string | null;
  /** Labels and values of the failed items, from the inspection module. */
  failedItems: (run: {
    id: string;
  }) => Promise<{ label: string; detail: string | null }[]>;
}) {
  const { workspaceId, caller } = input;
  const [run] = await db
    .select({
      id: inspectionRunTable.id,
      workspaceId: inspectionRunTable.workspaceId,
      projectId: inspectionRunTable.projectId,
      status: inspectionRunTable.status,
      outcome: inspectionRunTable.outcome,
      criticalFailed: inspectionRunTable.criticalFailed,
      failedCount: inspectionRunTable.failedCount,
      assetId: inspectionRunTable.assetId,
      checklistId: inspectionRunTable.checklistId,
    })
    .from(inspectionRunTable)
    .where(eq(inspectionRunTable.id, input.runId))
    .limit(1);
  if (
    !run ||
    run.workspaceId !== workspaceId ||
    caller.hidden.includes(run.projectId)
  ) {
    throw new HTTPException(404, { message: "Inspection not found" });
  }
  const [existing] = await db
    .select({
      issueId: qualityIssueLinkTable.issueId,
      projectId: taskTable.projectId,
    })
    .from(qualityIssueLinkTable)
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, qualityIssueLinkTable.issueId),
    )
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(eq(qualityIssueLinkTable.inspectionRunId, run.id))
    .orderBy(asc(qualityIssueLinkTable.createdAt))
    .limit(1);
  if (existing) {
    // The NCR may sit in a project the caller can't see: say only that one
    // exists, never which.
    if (caller.hidden.includes(existing.projectId)) {
      throw new HTTPException(409, {
        message: "This inspection already has an NCR",
      });
    }
    return {
      issue: await issueDetail(existing.issueId, caller.hidden),
      created: false,
    };
  }
  if (run.status !== "completed" || run.failedCount === 0) {
    throw new HTTPException(400, {
      message: "Only a completed inspection with failed items opens an NCR",
    });
  }
  await assertIssueType(workspaceId, input.issueTypeId);
  const items = await input.failedItems(run);
  const { checklistName, followUpProjectId } = await checklistOf(
    run.checklistId,
  );
  const projectId = input.projectId ?? followUpProjectId ?? run.projectId;
  await assertTaskProject(projectId, workspaceId, input.probe);
  const landing = await archivedTaskLanding(db, projectId, "entry");
  const title = `${checklistName}: ${items.map((item) => item.label).join(", ")}`;
  const task = await createTask({
    projectId,
    currentUserId: caller.userId,
    title: title.length > 200 ? `${title.slice(0, 199)}…` : title,
    status: landing.status,
    priority: run.criticalFailed ? "urgent" : "high",
    description: items
      .map((item) => `- ${item.label}${item.detail ? `: ${item.detail}` : ""}`)
      .join("\n"),
  });
  const links: (typeof qualityIssueLinkTable.$inferInsert)[] = [
    {
      issueId: "",
      workspaceId,
      targetType: "inspection_run",
      inspectionRunId: run.id,
      createdBy: caller.userId,
    },
  ];
  if (run.assetId) {
    links.push({
      issueId: "",
      workspaceId,
      targetType: "asset",
      registerItemId: run.assetId,
      createdBy: caller.userId,
    });
  }
  const issue = await insertIssue(
    {
      workspaceId,
      projectId,
      taskId: task.id,
      userId: caller.userId,
      source: "internal",
      severity: run.criticalFailed ? "critical" : "major",
      issueTypeId: input.issueTypeId,
    },
    items.map((item) => ({
      description: (item.detail
        ? `${item.label}: ${item.detail}`
        : item.label
      ).slice(0, 200),
    })),
    links,
  );
  await publishIssue("quality.issue_created", issue, caller.userId, {
    severity: issue.severity,
    source: issue.source,
    inspectionRunId: run.id,
  });
  return { issue: await issueDetail(issue.id, caller.hidden), created: true };
}

async function checklistOf(checklistId: string) {
  const [row] = await db
    .select({
      checklistName: inspectionChecklistTable.name,
      followUpProjectId: inspectionChecklistTable.followUpProjectId,
    })
    .from(inspectionChecklistTable)
    .where(eq(inspectionChecklistTable.id, checklistId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Checklist not found" });
  return row;
}

export async function updateIssue(
  issue: IssueRow,
  caller: IssueCaller,
  body: IssueFields,
) {
  await assertIssueOpen(issue);
  await assertIssueType(issue.workspaceId, body.issueTypeId, issue.issueTypeId);
  const changes: Partial<typeof qualityIssueTable.$inferInsert> = {};
  if (body.source !== undefined && body.source !== issue.source) {
    changes.source = body.source;
  }
  if (body.severity !== undefined && body.severity !== issue.severity) {
    changes.severity = body.severity;
  }
  if (
    body.issueTypeId !== undefined &&
    body.issueTypeId !== issue.issueTypeId
  ) {
    changes.issueTypeId = body.issueTypeId;
  }
  if (body.quantity !== undefined && body.quantity !== issue.quantity) {
    changes.quantity = body.quantity;
  }
  const changed = Object.keys(changes);
  if (changed.length > 0) {
    await db.transaction(async (tx) => {
      await lockOpenIssue(tx, issue.id);
      await tx
        .update(qualityIssueTable)
        .set(changes)
        .where(eq(qualityIssueTable.id, issue.id));
      await history(tx, issue, "updated", caller.userId, changes);
    });
    await publishIssue("quality.issue_updated", issue, caller.userId, {
      changed,
    });
  }
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Deletes the NCR record (the task stays): only while nothing was decided
 * on it, nothing links from it and it has no typed actions. Its number is
 * never given out again.
 */
export async function deleteIssue(issue: IssueRow, caller: IssueCaller) {
  await assertIssueOpen(issue);
  const [lines, links, actions] = await Promise.all([
    loadLines(issue.id),
    db
      .select({ id: qualityIssueLinkTable.id })
      .from(qualityIssueLinkTable)
      .where(eq(qualityIssueLinkTable.issueId, issue.id))
      .limit(1),
    db
      .select({ taskId: qualityActionTable.taskId })
      .from(qualityActionTable)
      .where(eq(qualityActionTable.issueId, issue.id))
      .limit(1),
  ]);
  if (lines.some((line) => line.disposition !== "pending")) {
    throw new HTTPException(409, {
      message: "An NCR with decided material cannot be deleted",
    });
  }
  if (links.length > 0 || actions.length > 0) {
    throw new HTTPException(409, {
      message: "Remove the NCR's links and actions before deleting it",
    });
  }
  await writeIssue(issue, caller, "quality.issue_delete", async (context) => {
    const { tx } = context;
    const lotIds = lines.map((line) => line.lotId);
    await tx
      .delete(qualityIssueLineTable)
      .where(eq(qualityIssueLineTable.issueId, issue.id));
    await settleIssueLots(context, {
      issue,
      userId: caller.userId,
      lotIds,
      mayHold: caller.mayHoldLots,
    });
    await tx
      .delete(qualityIssueTable)
      .where(eq(qualityIssueTable.id, issue.id));
    // Its links, history, favourites and recent visits go with it; only the
    // "deleted" entry below stays.
    await removeRecordPlatformData(tx, {
      workspaceId: issue.workspaceId,
      recordType: RECORD_TYPE.issue,
      recordId: issue.id,
    });
    await history(tx, issue, "deleted", caller.userId, {
      number: issue.number,
    });
  });
  await publishIssue("quality.issue_deleted", issue, caller.userId);
  return { id: issue.id };
}

/** The project's column a closed NCR moves to: completed, locking first. */
async function closingColumn(projectId: string) {
  const columns = await db
    .select({
      slug: columnTable.slug,
      group: columnTable.group,
      locksTasks: columnTable.locksTasks,
      position: columnTable.position,
    })
    .from(columnTable)
    .where(eq(columnTable.projectId, projectId))
    .orderBy(asc(columnTable.position));
  const completed = columns.filter((column) => column.group === "completed");
  return completed.find((column) => column.locksTasks) ?? completed[0] ?? null;
}

/**
 * Closes the NCR: refuses while a line is undecided (and the other blocks),
 * answers 409 until its warnings are acknowledged, stamps the close and moves
 * the task into the project's closed column (whose approval gate and lock
 * apply; a refused move takes the stamp back). The checks run under the
 * NCR's row lock, so material or an action added meanwhile is not missed.
 * Closing a closed NCR changes nothing.
 */
export async function closeIssue(
  issue: IssueRow,
  caller: IssueCaller,
  acknowledged: readonly string[] = [],
  sign?: SigningStep,
) {
  if (issue.closedAt) return issueDetail(issue.id, caller.hidden);
  const [settings, column] = await Promise.all([
    qualitySettings(issue.workspaceId),
    closingColumn(issue.projectId),
  ]);
  const findingsOf = async (reader?: Transaction) => {
    const lines = await loadLines(issue.id, reader);
    const steps = await lineSteps(issue, lines, reader);
    return closeFindings({
      lines: lines.map((line) => ({
        ...line,
        carryOut: steps.get(line.id)?.state ?? null,
      })),
      actions: actionStates(
        await loadActions(eq(qualityActionTable.issueId, issue.id), reader),
      ),
      closeRequiresVerification: settings.closeRequiresVerification,
    });
  };
  assertFindingsCleared(await findingsOf(), acknowledged);
  if (!column) {
    throw new HTTPException(409, {
      message: "The NCR's project has no completed column to close it into",
    });
  }
  // Signed once the close is cleared, and stored with its history entry
  // after the task really moved, so no refused close keeps a signature.
  await sign?.check({ issue: issue.number, closing: true });
  const closedAt = new Date();
  const closed = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ closedAt: qualityIssueTable.closedAt })
      .from(qualityIssueTable)
      .where(eq(qualityIssueTable.id, issue.id))
      .for("update");
    if (!row) throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
    // A repeated close is a no-op.
    if (row.closedAt) return null;
    const accepted = assertFindingsCleared(await findingsOf(tx), acknowledged);
    await tx
      .update(qualityIssueTable)
      .set({ closedAt, closedBy: caller.userId })
      .where(eq(qualityIssueTable.id, issue.id));
    return { accepted };
  });
  if (!closed) return issueDetail(issue.id, caller.hidden);
  // The task move runs the approval gate of the closed column (MRB).
  try {
    if ((await lockedTaskIds([issue.taskId])).size === 0) {
      await updateTaskStatus({
        id: issue.taskId,
        status: column.slug,
        currentUserId: caller.userId,
      });
    }
  } catch (error) {
    await db
      .update(qualityIssueTable)
      .set({ closedAt: null, closedBy: null })
      .where(
        and(
          eq(qualityIssueTable.id, issue.id),
          eq(qualityIssueTable.closedAt, closedAt),
        ),
      );
    throw error;
  }
  await db.transaction(async (tx) => {
    if (closed.accepted.length > 0) {
      await history(
        tx,
        issue,
        "warnings_acknowledged",
        caller.userId,
        acknowledgementChanges(closed.accepted),
      );
    }
    await history(tx, issue, "closed", caller.userId, {});
    await sign?.save(tx, {
      issue: issue.number,
      closedAt,
      closedBy: caller.userId,
      lines: (await loadLines(issue.id, tx)).map((line) => ({
        id: line.id,
        description: line.description,
        quantity: line.quantity,
        disposition: line.disposition,
      })),
    });
  });
  await publishIssue("quality.issue_closed", issue, caller.userId);
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Reopens a closed NCR with a reason. A locked task leaves its column
 * through the locked-task reopen (the route also checks
 * locked_task:reopen); otherwise it moves to the target open column.
 */
export async function reopenIssue(
  issue: IssueRow,
  caller: IssueCaller,
  input: { reason: string; status?: string },
) {
  if (!issue.closedAt) {
    throw new HTTPException(409, { message: "This NCR is not closed" });
  }
  const status = input.status ?? (await reopenColumn(issue.projectId));
  if (!status) {
    throw new HTTPException(409, {
      message: "The NCR's project has no open column to reopen it into",
    });
  }
  const [target] = await db
    .select({ group: columnTable.group })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, issue.projectId),
        eq(columnTable.slug, status),
      ),
    )
    .limit(1);
  if (!target || isClosedGroup(target.group) || target.group === "triage") {
    throw new HTTPException(400, {
      message: "Reopen the NCR into an open column of its project",
    });
  }
  const locked = (await lockedTaskIds([issue.taskId])).size > 0;
  if (locked) {
    await reopenLockedTask({
      taskId: issue.taskId,
      userId: caller.userId,
      status,
      reason: input.reason,
    });
  } else {
    await updateTaskStatus({
      id: issue.taskId,
      status,
      currentUserId: caller.userId,
    });
  }
  await db.transaction(async (tx) => {
    await tx
      .update(qualityIssueTable)
      .set({ closedAt: null, closedBy: null })
      .where(eq(qualityIssueTable.id, issue.id));
    await history(tx, issue, "reopened", caller.userId, {
      reason: input.reason,
    });
  });
  await publishIssue("quality.issue_reopened", issue, caller.userId);
  return issueDetail(issue.id, caller.hidden);
}

async function reopenColumn(projectId: string): Promise<string | null> {
  const columns = await db
    .select({ slug: columnTable.slug, group: columnTable.group })
    .from(columnTable)
    .where(eq(columnTable.projectId, projectId))
    .orderBy(asc(columnTable.position));
  return (
    columns.find((column) => column.group === "started")?.slug ??
    columns.find((column) => column.group === "unstarted")?.slug ??
    null
  );
}

// --- Lines -------------------------------------------------------------------

export async function lineOf(issue: IssueRow, lineId: string) {
  const [line] = await db
    .select()
    .from(qualityIssueLineTable)
    .where(
      and(
        eq(qualityIssueLineTable.id, lineId),
        eq(qualityIssueLineTable.issueId, issue.id),
      ),
    )
    .limit(1);
  if (!line) throw new HTTPException(404, { message: "Line not found" });
  return line;
}

export async function addLine(
  issue: IssueRow,
  caller: IssueCaller,
  input: NewLine,
) {
  await assertIssueOpen(issue);
  const [body = input] = await fillLots(issue.workspaceId, [input]);
  await assertMaterial(issue.workspaceId, [body]);
  await writeIssue(issue, caller, "quality.line_add", async (context) => {
    const { tx } = context;
    const [line] = await tx
      .insert(qualityIssueLineTable)
      .values({
        issueId: issue.id,
        workspaceId: issue.workspaceId,
        itemId: body.itemId ?? null,
        lotId: body.lotId ?? null,
        description: body.description,
        lotOrSerial: body.lotOrSerial || null,
        quantity: body.quantity ?? null,
        note: body.note || null,
        createdBy: caller.userId,
      })
      .returning({ id: qualityIssueLineTable.id });
    await history(tx, issue, "line_added", caller.userId, {
      lineId: line?.id ?? null,
      description: body.description,
    });
    await settleIssueLots(context, {
      issue,
      userId: caller.userId,
      lotIds: [body.lotId],
      mayHold: caller.mayHoldLots,
    });
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

/** Edits a line; a decided line keeps its decision but can't change material. */
export async function updateLine(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
  input: LineInput,
) {
  await assertIssueOpen(issue);
  const line = await lineOf(issue, lineId);
  const [body = input] = await fillLots(issue.workspaceId, [input]);
  // Another item or a number typed by hand no longer means this lot.
  if (
    body.lotId === undefined &&
    line.lotId &&
    ((body.itemId !== undefined && body.itemId !== line.itemId) ||
      (body.lotOrSerial !== undefined &&
        (body.lotOrSerial || null) !== line.lotOrSerial))
  ) {
    body.lotId = null;
  }
  const materialChanges =
    (body.lotId !== undefined && body.lotId !== line.lotId) ||
    (body.description !== undefined && body.description !== line.description) ||
    (body.lotOrSerial !== undefined &&
      (body.lotOrSerial || null) !== line.lotOrSerial) ||
    (body.quantity !== undefined && body.quantity !== line.quantity) ||
    (body.itemId !== undefined && body.itemId !== line.itemId);
  if (materialChanges && line.disposition !== "pending") {
    throw new HTTPException(409, {
      message:
        "This material has a disposition. Set it back to pending before changing what it covers.",
    });
  }
  const itemId = body.itemId === undefined ? line.itemId : body.itemId;
  const quantity = body.quantity === undefined ? line.quantity : body.quantity;
  if (itemId !== line.itemId || quantity !== line.quantity) {
    await assertMaterial(issue.workspaceId, [{ itemId, quantity }]);
  }
  const changes: Partial<typeof qualityIssueLineTable.$inferInsert> = {};
  if (body.itemId !== undefined) changes.itemId = body.itemId;
  if (body.lotId !== undefined) changes.lotId = body.lotId;
  if (body.description !== undefined) changes.description = body.description;
  if (body.lotOrSerial !== undefined)
    changes.lotOrSerial = body.lotOrSerial || null;
  if (body.quantity !== undefined) changes.quantity = body.quantity;
  if (body.note !== undefined) changes.note = body.note || null;
  if (Object.keys(changes).length === 0)
    return issueDetail(issue.id, caller.hidden);
  await writeIssue(issue, caller, "quality.line_update", async (context) => {
    const { tx } = context;
    await tx
      .update(qualityIssueLineTable)
      .set(changes)
      .where(eq(qualityIssueLineTable.id, line.id));
    await history(tx, issue, "line_updated", caller.userId, {
      lineId: line.id,
      description: line.description,
      ...changes,
    });
    if (materialChanges) {
      await settleIssueLots(context, {
        issue,
        userId: caller.userId,
        lotIds: [line.lotId, changes.lotId],
        mayHold: caller.mayHoldLots,
      });
    }
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

export async function deleteLine(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
) {
  await assertIssueOpen(issue);
  const line = await lineOf(issue, lineId);
  if (line.disposition !== "pending") {
    throw new HTTPException(409, {
      message:
        "Set the disposition back to pending before removing this material",
    });
  }
  await writeIssue(issue, caller, "quality.line_delete", async (context) => {
    const { tx } = context;
    await tx
      .delete(qualityIssueLineTable)
      .where(eq(qualityIssueLineTable.id, line.id));
    await history(tx, issue, "line_removed", caller.userId, {
      lineId: line.id,
      description: line.description,
    });
    await settleIssueLots(context, {
      issue,
      userId: caller.userId,
      lotIds: [line.lotId],
      mayHold: caller.mayHoldLots,
    });
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Splits part of an undecided line off into a new line with the same item,
 * lot and description, so each part can get its own disposition. The parts
 * add up to the line's quantity; the lot stays on hold.
 */
export async function splitLine(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
  body: { quantity: number; note?: string | null },
) {
  await assertIssueOpen(issue);
  await lineOf(issue, lineId);
  let newLineId: string | null = null;
  await writeIssue(issue, caller, "quality.line_split", async ({ tx }) => {
    // Read again under the NCR's lock, so two splits can't both take the
    // same quantity.
    const [line] = await tx
      .select()
      .from(qualityIssueLineTable)
      .where(eq(qualityIssueLineTable.id, lineId));
    if (!line) throw new HTTPException(404, { message: "Line not found" });
    if (line.disposition !== "pending") {
      throw new HTTPException(409, {
        message:
          "Set the disposition back to pending before splitting this line",
      });
    }
    // Six decimals, as stock quantities, so the parts add up exactly.
    const part = Math.round(body.quantity * 1e6) / 1e6;
    const rest = Math.round(((line.quantity ?? 0) - part) * 1e6) / 1e6;
    if (!(part > 0) || !(rest > 0)) {
      throw new HTTPException(400, {
        message:
          "The part split off must be above zero and below the line's quantity",
      });
    }
    await assertMaterial(
      issue.workspaceId,
      [part, rest].map((quantity) => ({ itemId: line.itemId, quantity })),
      tx,
    );
    await tx
      .update(qualityIssueLineTable)
      .set({ quantity: rest })
      .where(eq(qualityIssueLineTable.id, line.id));
    const [added] = await tx
      .insert(qualityIssueLineTable)
      .values({
        issueId: issue.id,
        workspaceId: issue.workspaceId,
        itemId: line.itemId,
        lotId: line.lotId,
        description: line.description,
        lotOrSerial: line.lotOrSerial,
        quantity: part,
        note: body.note === undefined ? line.note : body.note || null,
        createdBy: caller.userId,
      })
      .returning({ id: qualityIssueLineTable.id });
    newLineId = added?.id ?? null;
    await history(tx, issue, "line_split", caller.userId, {
      lineId: line.id,
      newLineId,
      description: line.description,
      quantity: part,
      rest,
    });
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Records a disposition (the MRB decision) on one line, or takes it back
 * with pending. No stock moves; a lot the line names is released or rejected.
 */
export async function setDisposition(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
  body: { disposition: Disposition; note?: string | null },
  sign?: SigningStep,
) {
  await assertIssueOpen(issue);
  const line = await lineOf(issue, lineId);
  if (line.disposition === body.disposition && body.note === undefined) {
    return issueDetail(issue.id, caller.hidden);
  }
  if (body.disposition !== line.disposition && line.stockDocumentId) {
    const [step] = await db
      .select({ status: inventoryDocumentTable.status })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, line.stockDocumentId));
    if (step && step.status !== "voided") {
      throw new HTTPException(409, {
        message:
          "This decision was carried out in stock. Void its stock document before changing it.",
      });
    }
  }
  // An MRB decision is signed when the workspace asks; taking one back to
  // pending, or only changing its note, is not a decision.
  const signs =
    body.disposition !== "pending" && body.disposition !== line.disposition;
  const noteAfter = body.note === undefined ? line.note : body.note || null;
  const signed = (note: string | null) => ({
    issue: issue.number,
    lineId: line.id,
    description: line.description,
    quantity: line.quantity,
    from: line.disposition,
    to: body.disposition,
    note,
  });
  if (signs) await sign?.check(signed(noteAfter));
  const decided = body.disposition !== "pending";
  await writeIssue(issue, caller, "quality.disposition", async (context) => {
    const { tx } = context;
    await tx
      .update(qualityIssueLineTable)
      .set({
        disposition: body.disposition,
        decidedBy: decided ? caller.userId : null,
        decidedAt: decided ? new Date() : null,
        ...(body.disposition !== line.disposition
          ? { reworkDoneAt: null, reworkDoneBy: null, stockDocumentId: null }
          : {}),
        ...(body.note !== undefined ? { note: body.note || null } : {}),
      })
      .where(eq(qualityIssueLineTable.id, line.id));
    await history(tx, issue, "disposition_set", caller.userId, {
      lineId: line.id,
      description: line.description,
      from: line.disposition,
      to: body.disposition,
    });
    if (signs) {
      await sign?.save(tx, signed(noteAfter));
    }
    if (body.disposition !== line.disposition) {
      await settleIssueLots(context, {
        issue,
        userId: caller.userId,
        lotIds: [line.lotId],
        mayHold: caller.mayHoldLots,
      });
    }
  });
  await publishIssue("quality.disposition_set", issue, caller.userId, {
    lineId: line.id,
    disposition: body.disposition,
    previousDisposition: line.disposition,
  });
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Marks the rework or repair of one line done, which releases its lot, or
 * takes that back, which holds the lot again. Only for those dispositions.
 */
export async function setReworkDone(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
  done: boolean,
) {
  await assertIssueOpen(issue);
  const line = await lineOf(issue, lineId);
  if (line.disposition !== "rework" && line.disposition !== "repair") {
    throw new HTTPException(409, {
      message: "Only rework or repair is marked done",
    });
  }
  if (Boolean(line.reworkDoneAt) === done) {
    return issueDetail(issue.id, caller.hidden);
  }
  await writeIssue(issue, caller, "quality.rework_done", async (context) => {
    const { tx } = context;
    await tx
      .update(qualityIssueLineTable)
      .set({
        reworkDoneAt: done ? new Date() : null,
        reworkDoneBy: done ? caller.userId : null,
      })
      .where(eq(qualityIssueLineTable.id, line.id));
    await history(
      tx,
      issue,
      done ? "rework_done" : "rework_reopened",
      caller.userId,
      { lineId: line.id, description: line.description },
    );
    await settleIssueLots(context, {
      issue,
      userId: caller.userId,
      lotIds: [line.lotId],
      mayHold: caller.mayHoldLots,
    });
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Holds the lots the NCR suggests holding: what its lines named while the
 * writer couldn't hold lots. The route checked lot:hold.
 */
export async function holdIssueLots(issue: IssueRow, caller: IssueCaller) {
  await assertIssueOpen(issue);
  await writeIssue(issue, caller, "quality.hold_lots", async (context) => {
    await holdSuggestedLots(context, { issue, userId: caller.userId });
    await history(context.tx, issue, "lots_held", caller.userId);
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

// --- Links -------------------------------------------------------------------

export type LinkInput =
  | { targetType: "project"; projectId: string }
  | { targetType: "asset"; registerItemId: string }
  | { targetType: "inspection_run"; runId: string }
  | { targetType: "record"; recordType: LinkRecordType; recordId: string }
  | {
      targetType: "reference";
      referenceKind: ReferenceKind;
      referenceText: string;
    };

async function linkValues(
  issue: IssueRow,
  caller: IssueCaller,
  body: LinkInput,
): Promise<typeof qualityIssueLinkTable.$inferInsert> {
  const base = {
    issueId: issue.id,
    workspaceId: issue.workspaceId,
    createdBy: caller.userId,
  };
  switch (body.targetType) {
    case "project": {
      const [project] = await db
        .select({
          workspaceId: projectTable.workspaceId,
          deletedAt: projectTable.deletedAt,
        })
        .from(projectTable)
        .where(eq(projectTable.id, body.projectId))
        .limit(1);
      if (
        !project ||
        project.deletedAt ||
        project.workspaceId !== issue.workspaceId ||
        caller.hidden.includes(body.projectId)
      ) {
        throw new HTTPException(404, { message: "Project not found" });
      }
      return { ...base, targetType: "project", projectId: body.projectId };
    }
    case "asset": {
      const [item] = await db
        .select({ workspaceId: registerItemTable.workspaceId })
        .from(registerItemTable)
        .where(eq(registerItemTable.id, body.registerItemId))
        .limit(1);
      if (!item || item.workspaceId !== issue.workspaceId) {
        throw new HTTPException(404, {
          message: "Asset or location not found",
        });
      }
      return {
        ...base,
        targetType: "asset",
        registerItemId: body.registerItemId,
      };
    }
    case "inspection_run": {
      const [run] = await db
        .select({
          workspaceId: inspectionRunTable.workspaceId,
          projectId: inspectionRunTable.projectId,
        })
        .from(inspectionRunTable)
        .where(eq(inspectionRunTable.id, body.runId))
        .limit(1);
      if (
        !run ||
        run.workspaceId !== issue.workspaceId ||
        caller.hidden.includes(run.projectId)
      ) {
        throw new HTTPException(404, { message: "Inspection not found" });
      }
      return {
        ...base,
        targetType: "inspection_run",
        inspectionRunId: body.runId,
      };
    }
    // Whether the caller can read the record is checked by the route, with
    // the record's own app and permission.
    case "record":
      return {
        ...base,
        targetType: "record",
        recordType: body.recordType,
        recordId: body.recordId,
      };
    case "reference":
      return {
        ...base,
        targetType: "reference",
        referenceKind: body.referenceKind,
        referenceText: body.referenceText,
      };
  }
}

export async function addLink(
  issue: IssueRow,
  caller: IssueCaller,
  body: LinkInput,
) {
  await assertIssueOpen(issue);
  const values = await linkValues(issue, caller, body);
  try {
    await db.transaction(async (tx) => {
      await lockOpenIssue(tx, issue.id);
      await tx.insert(qualityIssueLinkTable).values(values);
      await history(tx, issue, "link_added", caller.userId, {
        targetType: values.targetType,
        targetId:
          values.projectId ??
          values.registerItemId ??
          values.inspectionRunId ??
          values.recordId ??
          null,
        recordType: values.recordType ?? null,
        reference: values.referenceText ?? null,
      });
    });
  } catch (error) {
    if (uniqueViolation(error)) {
      throw new HTTPException(409, { message: "This link already exists" });
    }
    throw error;
  }
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["links"],
  });
  return issueDetail(issue.id, caller.hidden);
}

export async function removeLink(
  issue: IssueRow,
  caller: IssueCaller,
  linkId: string,
) {
  await assertIssueOpen(issue);
  await db.transaction(async (tx) => {
    await lockOpenIssue(tx, issue.id);
    const [removed] = await tx
      .delete(qualityIssueLinkTable)
      .where(
        and(
          eq(qualityIssueLinkTable.id, linkId),
          eq(qualityIssueLinkTable.issueId, issue.id),
        ),
      )
      .returning();
    if (!removed) throw new HTTPException(404, { message: "Link not found" });
    await history(tx, issue, "link_removed", caller.userId, {
      targetType: removed.targetType,
    });
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["links"],
  });
  return issueDetail(issue.id, caller.hidden);
}

// --- Typed actions (CAPA) ------------------------------------------------------

type ActionTask = {
  title: string;
  assigneeIds?: string[];
  dueDate?: string;
};

/** Opens the sub-task an action stands on, next to the NCR's task. */
async function openActionTask(
  issue: Pick<IssueRow, "taskId">,
  caller: IssueCaller,
  projectId: string,
  input: ActionTask,
) {
  const landing = await archivedTaskLanding(db, projectId, "entry");
  const task = await createTask({
    projectId,
    currentUserId: caller.userId,
    title: input.title,
    status: landing.status,
    parentId: issue.taskId,
    assigneeIds: input.assigneeIds,
    dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
  });
  return task.id;
}

/** Gives a sub-task its action kind. */
async function typeAction(
  issue: Pick<
    IssueRow,
    "id" | "workspaceId" | "projectId" | "taskId" | "number"
  >,
  caller: IssueCaller,
  input: { taskId: string; kind: ActionKind; title: string },
) {
  try {
    await db.transaction(async (tx) => {
      await lockOpenIssue(tx, issue.id);
      await tx.insert(qualityActionTable).values({
        taskId: input.taskId,
        issueId: issue.id,
        workspaceId: issue.workspaceId,
        kind: input.kind,
        createdBy: caller.userId,
      });
      await history(tx, issue, "action_added", caller.userId, {
        taskId: input.taskId,
        kind: input.kind,
        title: input.title,
      });
    });
  } catch (error) {
    if (uniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "This sub-task is already an action",
      });
    }
    throw error;
  }
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["actions"],
  });
}

/**
 * Types a sub-task of the NCR's task as a CAPA action, or opens a new
 * sub-task with that kind. Only sub-tasks of the NCR's own task qualify.
 */
export async function addAction(
  issue: IssueRow,
  caller: IssueCaller,
  probe: TaskCreateProbe,
  body: { kind: ActionKind; taskId?: string } & Partial<ActionTask>,
) {
  await assertIssueOpen(issue);
  let taskId = body.taskId;
  let title = body.title ?? "";
  if (taskId) {
    const [relation] = await db
      .select({ title: taskTable.title })
      .from(taskRelationTable)
      .innerJoin(taskTable, eq(taskTable.id, taskRelationTable.targetTaskId))
      .where(
        and(
          eq(taskRelationTable.sourceTaskId, issue.taskId),
          eq(taskRelationTable.targetTaskId, taskId),
          eq(taskRelationTable.relationType, "subtask"),
          isNull(taskTable.deletedAt),
        ),
      )
      .limit(1);
    if (!relation) {
      throw new HTTPException(400, {
        message: "An action must be a sub-task of the NCR's task",
      });
    }
    title = relation.title;
  } else {
    if (!body.title) {
      throw new HTTPException(400, {
        message: "Give a taskId, or a title for a new sub-task",
      });
    }
    // The sub-task opens next to its parent, in the project the NCR's task
    // is in now (the stored copy may trail a move).
    const parent = await taskOf(issue.taskId);
    if (!parent || parent.deletedAt) {
      throw new HTTPException(404, { message: "Task not found" });
    }
    const answer = await probe(parent.projectId);
    if (answer !== "ok") {
      throw new HTTPException(403, {
        message: "Missing task:create permission in the NCR's project",
      });
    }
    taskId = await openActionTask(issue, caller, parent.projectId, {
      title: body.title,
      assigneeIds: body.assigneeIds,
      dueDate: body.dueDate,
    });
  }
  await typeAction(issue, caller, { taskId, kind: body.kind, title });
  return issueDetail(issue.id, caller.hidden);
}

async function actionOf(issue: IssueRow, taskId: string) {
  const [action] = await db
    .select({ kind: qualityActionTable.kind, title: taskTable.title })
    .from(qualityActionTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityActionTable.taskId))
    .where(
      and(
        eq(qualityActionTable.taskId, taskId),
        eq(qualityActionTable.issueId, issue.id),
      ),
    )
    .limit(1);
  if (!action) throw new HTTPException(404, { message: "Action not found" });
  return action;
}

export async function updateAction(
  issue: IssueRow,
  caller: IssueCaller,
  taskId: string,
  kind: ActionKind,
) {
  await assertIssueOpen(issue);
  const action = await actionOf(issue, taskId);
  if (action.kind !== kind) {
    await db.transaction(async (tx) => {
      await lockOpenIssue(tx, issue.id);
      await tx
        .update(qualityActionTable)
        .set({ kind })
        .where(eq(qualityActionTable.taskId, taskId));
      await history(tx, issue, "action_updated", caller.userId, {
        taskId,
        title: action.title,
        from: action.kind,
        to: kind,
      });
    });
    await publishIssue("quality.issue_updated", issue, caller.userId, {
      changed: ["actions"],
    });
  }
  return issueDetail(issue.id, caller.hidden);
}

/** Takes the action kind off a sub-task; the sub-task and its work stay. */
export async function removeAction(
  issue: IssueRow,
  caller: IssueCaller,
  taskId: string,
) {
  await assertIssueOpen(issue);
  const action = await actionOf(issue, taskId);
  await db.transaction(async (tx) => {
    await lockOpenIssue(tx, issue.id);
    await tx
      .delete(qualityActionTable)
      .where(eq(qualityActionTable.taskId, taskId));
    await history(tx, issue, "action_removed", caller.userId, {
      taskId,
      title: action.title,
      kind: action.kind,
    });
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["actions"],
  });
  return issueDetail(issue.id, caller.hidden);
}

/**
 * The cross-issue actions list: typed actions across visible NCRs, the
 * soonest due first (those without a due date last, oldest first).
 */
export async function listWorkspaceActions(
  workspaceId: string,
  hidden: readonly string[],
  filter: {
    kind?: ActionKind;
    state?: "open" | "done" | "all";
    assigneeId?: string;
    limit?: number;
  },
  callerId?: string,
) {
  const state = filter.state ?? "open";
  const assigneeId = filter.assigneeId === "me" ? callerId : filter.assigneeId;
  const actions = await loadActions(
    and(
      eq(qualityActionTable.workspaceId, workspaceId),
      // The NCR's task's current project, and the action's own task's.
      notHiddenProject(issueTaskTable.projectId, hidden),
      notHiddenProject(taskTable.projectId, hidden),
      filter.kind ? eq(qualityActionTable.kind, filter.kind) : undefined,
      state === "done" ? isNotNull(taskTable.completedAt) : undefined,
      state === "open" ? openActionSql : undefined,
      assigneeId ? hasAnyAssignee([assigneeId]) : undefined,
    ),
    db,
    { byDueDate: true, limit: filter.limit ?? 100 },
  );
  return { actions };
}

/** The NCR of a task, if it has one and the app is on. */
export async function issueIdForTask(taskId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: qualityIssueTable.id })
    .from(qualityIssueTable)
    .where(eq(qualityIssueTable.taskId, taskId))
    .limit(1);
  return row?.id ?? null;
}
