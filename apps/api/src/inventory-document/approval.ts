import { and, desc, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  NO_ELIGIBLE_APPROVER_MESSAGE,
  registerApprovalRecordType,
  requestRecordApproval,
  requiredApprovalsFor,
} from "../approval-policy/service";
import db from "../database";
import {
  inventoryDocumentTable,
  projectTable,
  recordTaskLinkTable,
  taskApprovalRequestTable,
  taskTable,
} from "../database/schema";
import { loadStockSettings } from "../inventory/catalog";
import { checkStock } from "../inventory/ledger";
import {
  ADJUSTMENT_APPROVAL_TYPE,
  INVENTORY_APP_KEY,
  STOCK_DOCUMENT_RECORD_TYPE,
} from "../inventory/types";
import { createTaskFromRecord } from "../record-link/service";
import { eligibleApprovers } from "../task-approval/approvers";
import cancelApproval from "../task-approval/controllers/cancel-approval";
import { lockedTaskIds } from "../task-approval/guards";
import {
  assertPreflight,
  assertTransition,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { lineEntries } from "./entries";
import { lineLotProblems } from "./line-lots";
import { type DocumentRow, loadLines } from "./lines";
import { block, type DocumentRef, type PostCall, refOf } from "./post";
import { documentProblems, loadReasonKinds } from "./rules";
import { documentMachine } from "./status";
import {
  changedAfterCommit,
  findDocument,
  lockDocument,
  setDocument,
  writeHistory,
} from "./store";
import { DOCUMENT_NOT_FOUND } from "./types";

// Approval of an adjustment. A policy names the approvers; the approval
// itself runs on a task, which needs a project to live in. While it runs the
// document is locked; once approved, somebody with stock:adjust posts it.
// Nothing posts by itself: stock may have changed since, and the person who
// posts sees and answers the checks.

registerApprovalRecordType({
  type: ADJUSTMENT_APPROVAL_TYPE,
  appKey: INVENTORY_APP_KEY,
  hasAmount: false,
});

async function usableProject(workspaceId: string, projectId: string | null) {
  if (!projectId) return null;
  const [project] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.archivedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  return project?.id ?? null;
}

/**
 * The approval task of an earlier round, while it can still carry one. Only
 * a task this document opened, never one a person linked to it.
 */
async function earlierTask(
  document: DocumentRow,
  projectId: string,
): Promise<string | null> {
  const [task] = await db
    .select({ id: taskTable.id })
    .from(recordTaskLinkTable)
    .innerJoin(taskTable, eq(taskTable.id, recordTaskLinkTable.taskId))
    .where(
      and(
        eq(recordTaskLinkTable.workspaceId, document.workspaceId),
        eq(recordTaskLinkTable.recordType, STOCK_DOCUMENT_RECORD_TYPE),
        eq(recordTaskLinkTable.recordId, document.id),
        eq(recordTaskLinkTable.role, "created_from"),
        eq(taskTable.projectId, projectId),
        isNull(taskTable.deletedAt),
      ),
    )
    .orderBy(desc(recordTaskLinkTable.createdAt))
    .limit(1);
  if (!task) return null;
  const locked = await lockedTaskIds([task.id]);
  return locked.has(task.id) ? null : task.id;
}

async function withdrawRequest(requestId: string | null, userId: string) {
  if (!requestId) return;
  const [request] = await db
    .select({ taskId: taskApprovalRequestTable.taskId })
    .from(taskApprovalRequestTable)
    .where(
      and(
        eq(taskApprovalRequestTable.id, requestId),
        eq(taskApprovalRequestTable.status, "pending"),
      ),
    )
    .limit(1);
  if (!request) return;
  try {
    await cancelApproval({
      taskId: request.taskId,
      requestId,
      userId,
      // Taking the document back was allowed; its approval ends with it.
      canManage: async () => true,
    });
  } catch (error) {
    // Decided or withdrawn in between: there is nothing left to take back.
    if (!(error instanceof HTTPException)) throw error;
  }
}

/**
 * Sends a draft adjustment for approval. The checks of a posting run first,
 * so nobody approves what can't post. 422 when no project is set for
 * approval tasks, 409 when the policy names nobody who may approve.
 */
export async function submitDocument(
  call: Omit<PostCall, "idempotencyKey">,
): Promise<DocumentRef> {
  const { workspaceId, documentId, userId } = call;
  const document = await findDocument(db, workspaceId, documentId);
  if (!document) {
    throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  }
  assertTransition(documentMachine, document.status, "submit");
  const required =
    document.kind === "adjustment"
      ? await requiredApprovalsFor(db, {
          workspaceId,
          recordType: ADJUSTMENT_APPROVAL_TYPE,
        })
      : null;
  if (!required) {
    throw new HTTPException(409, {
      message: "No approval policy covers this document. Post it directly.",
    });
  }
  const settings = await loadStockSettings(db, workspaceId);
  const projectId = await usableProject(
    workspaceId,
    settings.approvalProjectId,
  );
  const lines = await loadLines(db, documentId);
  const today = await workspaceToday(workspaceId);
  const problems = await documentProblems(db, {
    document,
    lines,
    postingDate: today,
    today,
  });
  problems.push(...(await lineLotProblems(db, document, lines)));
  if (!projectId) {
    problems.push(
      block(
        "approval_project_missing",
        "Adjustments need approval, but no project is set for the approval tasks. An admin sets one in the Inventory settings.",
      ),
    );
  }
  const reasonKinds = await loadReasonKinds(db, workspaceId, lines);
  const { acknowledged } = assertPreflight(
    await checkStock(db, {
      workspaceId,
      userId,
      postingDate: today,
      entries: lines.flatMap((line) =>
        lineEntries(document, line, reasonKinds),
      ),
      shortStock: "refuse",
      problems,
    }),
    call.acknowledgedWarnings,
  );
  if (!projectId) throw new Error("unreachable: the preflight blocked");

  // Before the task exists, so a policy that names nobody leaves none behind.
  const candidates = required.approverIds.filter((id) => id !== userId);
  if ((await eligibleApprovers(projectId, candidates)).size === 0) {
    throw new HTTPException(409, { message: NO_ELIGIBLE_APPROVER_MESSAGE });
  }
  const title = `Approve stock adjustment ${document.number}`;
  const taskId =
    (await earlierTask(document, projectId)) ??
    (
      await createTaskFromRecord({
        workspaceId,
        recordType: STOCK_DOCUMENT_RECORD_TYPE,
        recordId: documentId,
        projectId,
        userId,
        title,
        description: document.notes ?? undefined,
      })
    ).id;
  const approval = await requestRecordApproval({
    workspaceId,
    recordType: ADJUSTMENT_APPROVAL_TYPE,
    recordId: documentId,
    taskId,
    requestedBy: userId,
    reason: title,
  });
  if (!approval.required) {
    throw new HTTPException(409, {
      message: "No approval policy covers this document. Post it directly.",
    });
  }
  try {
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "inventory.document_submit",
        recordType: STOCK_DOCUMENT_RECORD_TYPE,
        recordId: documentId,
        lock: lockDocument(workspaceId, documentId),
        notFoundMessage: DOCUMENT_NOT_FOUND,
      },
      async (locked, context) => {
        assertTransition(documentMachine, locked.status, "submit");
        // What the approvers were asked about is what was checked.
        if (locked.updatedAt.getTime() !== document.updatedAt.getTime()) {
          throw new HTTPException(409, {
            message: "The document changed meanwhile. Look again and resend.",
          });
        }
        await setDocument(context.tx, locked, {
          status: "in_approval",
          approvalRequestId: approval.requestId,
        });
        await writeHistory(context.tx, locked, userId, "submitted", {
          policy: required.policyName,
          warnings: acknowledged.map((problem) => problem.code),
        });
        changedAfterCommit(context, workspaceId);
        return refOf(locked);
      },
    );
    return result;
  } catch (error) {
    await withdrawRequest(approval.requestId, userId);
    throw error;
  }
}

async function backToDraft(input: {
  workspaceId: string;
  documentId: string;
  userId: string | null;
  action: string;
  /** Only while this request is the document's own. */
  requestId?: string;
}): Promise<DocumentRow | null> {
  const { result } = await withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "inventory.document_withdraw",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: input.documentId,
      lock: lockDocument(input.workspaceId, input.documentId),
      notFoundMessage: DOCUMENT_NOT_FOUND,
    },
    async (document, context) => {
      if (input.requestId && document.approvalRequestId !== input.requestId) {
        return null;
      }
      if (input.requestId && document.status !== "in_approval") return null;
      assertTransition(documentMachine, document.status, "withdraw");
      // The link to the request goes: a later edit must ask again.
      await setDocument(context.tx, document, {
        status: "draft",
        approvalRequestId: null,
      });
      await writeHistory(context.tx, document, input.userId, input.action);
      changedAfterCommit(context, input.workspaceId);
      return document;
    },
  );
  return result;
}

/** Takes a document back from approval, decided or not, to change it. */
export async function withdrawDocument(input: {
  workspaceId: string;
  userId: string;
  documentId: string;
}): Promise<DocumentRef> {
  const before = await backToDraft({ ...input, action: "withdrawn" });
  if (!before) throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  await withdrawRequest(before.approvalRequestId, input.userId);
  return refOf(before);
}

/**
 * The approval ended. Approved: the document waits for somebody to post it.
 * Anything else sends it back to draft. Only the request the submit opened
 * counts, never another one on the same task.
 */
export async function onApprovalEnded(data: {
  requestId?: string;
  userId?: string;
  outcome: string;
}) {
  if (!data.requestId) return;
  const [document] = await db
    .select({
      id: inventoryDocumentTable.id,
      workspaceId: inventoryDocumentTable.workspaceId,
    })
    .from(inventoryDocumentTable)
    .where(eq(inventoryDocumentTable.approvalRequestId, data.requestId))
    .limit(1);
  if (!document) return;
  const userId = data.userId ?? null;
  if (data.outcome !== "approved") {
    await backToDraft({
      workspaceId: document.workspaceId,
      documentId: document.id,
      userId,
      action: `approval_${data.outcome}`,
      requestId: data.requestId,
    });
    return;
  }
  await withSafePosting(
    {
      workspaceId: document.workspaceId,
      userId,
      scope: "inventory.document_approved",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: document.id,
      lock: lockDocument(document.workspaceId, document.id),
    },
    async (row, context) => {
      await writeHistory(context.tx, row, userId, "approval_approved");
      changedAfterCommit(context, row.workspaceId);
      return null;
    },
  );
}
