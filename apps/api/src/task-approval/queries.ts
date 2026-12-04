import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  projectTable,
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  taskTable,
  userTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { taskFingerprints } from "./fingerprint";
import { isLockingColumn } from "./guards";
import {
  type ApprovalDecision,
  type ApprovalStatus,
  approversWhoseTurn,
  changedParts,
  fingerprintToken,
  type TaskFingerprint,
} from "./state";

export type RequestRow = Awaited<ReturnType<typeof selectRequests>>[number];
export type ApproverRow = Awaited<ReturnType<typeof selectApprovers>>[number];

function selectRequests(taskIds: readonly string[]) {
  return db
    .select({
      id: taskApprovalRequestTable.id,
      taskId: taskApprovalRequestTable.taskId,
      status: taskApprovalRequestTable.status,
      reason: taskApprovalRequestTable.reason,
      requiredCount: taskApprovalRequestTable.requiredCount,
      ordered: taskApprovalRequestTable.ordered,
      requestedBy: taskApprovalRequestTable.requestedBy,
      requesterName: userTable.name,
      requesterImage: userTable.image,
      cancelledBy: taskApprovalRequestTable.cancelledBy,
      createdAt: taskApprovalRequestTable.createdAt,
      resolvedAt: taskApprovalRequestTable.resolvedAt,
      approvedFingerprint: taskApprovalRequestTable.approvedFingerprint,
    })
    .from(taskApprovalRequestTable)
    .leftJoin(userTable, eq(userTable.id, taskApprovalRequestTable.requestedBy))
    .where(inArray(taskApprovalRequestTable.taskId, [...taskIds]))
    .orderBy(
      desc(taskApprovalRequestTable.createdAt),
      desc(taskApprovalRequestTable.id),
    );
}

export function selectApprovers(requestIds: readonly string[]) {
  return db
    .select({
      id: taskApprovalApproverTable.id,
      requestId: taskApprovalApproverTable.requestId,
      userId: taskApprovalApproverTable.userId,
      userName: taskApprovalApproverTable.userName,
      liveName: userTable.name,
      image: userTable.image,
      position: taskApprovalApproverTable.position,
      decision: taskApprovalApproverTable.decision,
      comment: taskApprovalApproverTable.comment,
      decidedAt: taskApprovalApproverTable.decidedAt,
      fingerprint: taskApprovalApproverTable.fingerprint,
      statusName: taskApprovalApproverTable.statusName,
    })
    .from(taskApprovalApproverTable)
    .leftJoin(userTable, eq(userTable.id, taskApprovalApproverTable.userId))
    .where(inArray(taskApprovalApproverTable.requestId, [...requestIds]))
    .orderBy(asc(taskApprovalApproverTable.position));
}

function serializeRequest(
  request: RequestRow,
  approvers: readonly ApproverRow[],
  current: TaskFingerprint | null,
) {
  const status = request.status as ApprovalStatus;
  const turn = new Set(
    status === "pending"
      ? approversWhoseTurn(
          approvers.map((approver) => ({
            ...approver,
            decision: approver.decision as ApprovalDecision | null,
          })),
          request.ordered,
        ).map((approver) => approver.id)
      : [],
  );
  return {
    id: request.id,
    taskId: request.taskId,
    status,
    reason: request.reason,
    requiredCount: request.requiredCount,
    ordered: request.ordered,
    requestedBy: request.requestedBy
      ? {
          id: request.requestedBy,
          name: request.requesterName ?? "",
          image: request.requesterImage ?? null,
        }
      : null,
    cancelledBy: request.cancelledBy,
    createdAt: request.createdAt,
    resolvedAt: request.resolvedAt,
    approvedCount: approvers.filter(
      (approver) => approver.decision === "approved",
    ).length,
    approvers: approvers.map((approver) => ({
      id: approver.id,
      userId: approver.userId,
      name: approver.liveName ?? approver.userName,
      image: approver.image ?? null,
      position: approver.position,
      decision: approver.decision as ApprovalDecision | null,
      comment: approver.comment,
      decidedAt: approver.decidedAt,
      statusName: approver.statusName,
      isTurn: turn.has(approver.id),
      changedSinceDecision:
        approver.decision === "approved"
          ? changedParts(approver.fingerprint, current)
          : [],
    })),
    changedSinceApproval:
      status === "approved"
        ? changedParts(request.approvedFingerprint, current)
        : [],
  };
}

export type SerializedRequest = ReturnType<typeof serializeRequest>;

/** Whether the task sits in a locking column, and that column's name. */
export async function taskLockState(taskId: string) {
  const [row] = await db
    .select({
      projectId: taskTable.projectId,
      columnId: taskTable.columnId,
      columnName: columnTable.name,
      locksTasks: columnTable.locksTasks,
      group: columnTable.group,
    })
    .from(taskTable)
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row) return null;
  const locked = isLockingColumn(
    row.locksTasks === null || row.group === null
      ? null
      : { locksTasks: row.locksTasks, group: row.group },
  );
  return {
    projectId: row.projectId,
    locked,
    columnName: row.columnName ?? null,
  };
}

/** Every request of the task, newest first, plus the current one. */
export async function loadTaskApprovalView(taskId: string) {
  const requests = await selectRequests([taskId]);
  const approvers = requests.length
    ? await selectApprovers(requests.map((request) => request.id))
    : [];
  const current = (await taskFingerprints([taskId])).get(taskId) ?? null;
  const serialized = requests.map((request) =>
    serializeRequest(
      request,
      approvers.filter((approver) => approver.requestId === request.id),
      current,
    ),
  );
  const currentRequest =
    serialized.find((request) => request.status !== "cancelled") ?? null;
  return {
    taskId,
    state: currentRequest
      ? (currentRequest.status as Exclude<ApprovalStatus, "cancelled">)
      : ("none" as const),
    changedSinceApproval: currentRequest?.changedSinceApproval ?? [],
    fingerprint: current ? fingerprintToken(current) : null,
    current: currentRequest,
    requests: serialized,
  };
}

/**
 * The approval state of every task in the project that has one (cancelled
 * requests aside), for card badges: one row per task, in three statements.
 */
export async function projectApprovalSummary(
  projectId: string,
  userId: string,
) {
  const newest = await db
    .selectDistinctOn([taskApprovalRequestTable.taskId], {
      id: taskApprovalRequestTable.id,
      taskId: taskApprovalRequestTable.taskId,
      status: taskApprovalRequestTable.status,
      ordered: taskApprovalRequestTable.ordered,
      approvedFingerprint: taskApprovalRequestTable.approvedFingerprint,
    })
    .from(taskApprovalRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, taskApprovalRequestTable.taskId))
    .where(
      and(
        eq(taskTable.projectId, projectId),
        isNull(taskTable.deletedAt),
        ne(taskApprovalRequestTable.status, "cancelled"),
      ),
    )
    .orderBy(
      taskApprovalRequestTable.taskId,
      desc(taskApprovalRequestTable.createdAt),
      desc(taskApprovalRequestTable.id),
    );
  if (newest.length === 0) return [];

  const pendingIds = newest
    .filter((row) => row.status === "pending")
    .map((row) => row.id);
  const approvers = pendingIds.length
    ? await db
        .select({
          id: taskApprovalApproverTable.id,
          requestId: taskApprovalApproverTable.requestId,
          userId: taskApprovalApproverTable.userId,
          position: taskApprovalApproverTable.position,
          decision: taskApprovalApproverTable.decision,
        })
        .from(taskApprovalApproverTable)
        .where(inArray(taskApprovalApproverTable.requestId, pendingIds))
    : [];
  const fingerprints = await taskFingerprints(
    newest.filter((row) => row.status === "approved").map((row) => row.taskId),
  );

  return newest.map((row) => {
    const status = row.status as Exclude<ApprovalStatus, "cancelled">;
    const awaitingMe =
      status === "pending" &&
      approversWhoseTurn(
        approvers
          .filter((approver) => approver.requestId === row.id)
          .map((approver) => ({
            ...approver,
            decision: approver.decision as ApprovalDecision | null,
          })),
        row.ordered,
      ).some((approver) => approver.userId === userId);
    return {
      taskId: row.taskId,
      state: status,
      changedSinceApproval:
        status === "approved" &&
        changedParts(row.approvedFingerprint, fingerprints.get(row.taskId))
          .length > 0,
      awaitingMe,
    };
  });
}

/**
 * Pending requests in the workspace that wait on `userId` ("awaiting", only
 * where it is their turn) or that they asked for ("requested"), newest
 * first, leaving out trashed tasks and hidden projects.
 */
export async function myApprovals(input: {
  userId: string;
  workspaceId: string;
  filter: "awaiting" | "requested";
  hiddenProjectIds: readonly string[];
}) {
  const base = and(
    eq(projectTable.workspaceId, input.workspaceId),
    isNull(projectTable.deletedAt),
    isNull(taskTable.deletedAt),
    eq(taskApprovalRequestTable.status, "pending"),
    notHiddenProject(taskTable.projectId, input.hiddenProjectIds),
  );
  const ownership =
    input.filter === "requested"
      ? eq(taskApprovalRequestTable.requestedBy, input.userId)
      : inArray(
          taskApprovalRequestTable.id,
          db
            .select({ id: taskApprovalApproverTable.requestId })
            .from(taskApprovalApproverTable)
            .where(
              and(
                eq(taskApprovalApproverTable.userId, input.userId),
                isNull(taskApprovalApproverTable.decision),
              ),
            ),
        );
  const rows = await db
    .select({
      requestId: taskApprovalRequestTable.id,
      taskId: taskTable.id,
      number: taskTable.number,
      taskTitle: taskTable.title,
      projectId: projectTable.id,
      projectName: projectTable.name,
      slug: projectTable.slug,
      reason: taskApprovalRequestTable.reason,
      requestedByName: userTable.name,
      createdAt: taskApprovalRequestTable.createdAt,
      ordered: taskApprovalRequestTable.ordered,
      requiredCount: taskApprovalRequestTable.requiredCount,
    })
    .from(taskApprovalRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, taskApprovalRequestTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(userTable, eq(userTable.id, taskApprovalRequestTable.requestedBy))
    .where(and(base, ownership))
    .orderBy(desc(taskApprovalRequestTable.createdAt))
    .limit(200);
  const visible = rows;
  if (visible.length === 0) return [];

  const approvers = await db
    .select({
      requestId: taskApprovalApproverTable.requestId,
      userId: taskApprovalApproverTable.userId,
      position: taskApprovalApproverTable.position,
      decision: taskApprovalApproverTable.decision,
    })
    .from(taskApprovalApproverTable)
    .where(
      inArray(
        taskApprovalApproverTable.requestId,
        visible.map((row) => row.requestId),
      ),
    );

  const out = visible.map((row) => {
    const own = approvers
      .filter((approver) => approver.requestId === row.requestId)
      .map((approver) => ({
        ...approver,
        decision: approver.decision as ApprovalDecision | null,
      }));
    return {
      requestId: row.requestId,
      taskId: row.taskId,
      taskKey: formatTaskKey(row.slug, row.number),
      taskTitle: row.taskTitle,
      projectId: row.projectId,
      projectName: row.projectName,
      reason: row.reason,
      requestedByName: row.requestedByName ?? null,
      createdAt: row.createdAt,
      isTurn: approversWhoseTurn(own, row.ordered).some(
        (approver) => approver.userId === input.userId,
      ),
      approvedCount: own.filter((approver) => approver.decision === "approved")
        .length,
      requiredCount: row.requiredCount,
    };
  });
  return input.filter === "awaiting" ? out.filter((row) => row.isTurn) : out;
}
