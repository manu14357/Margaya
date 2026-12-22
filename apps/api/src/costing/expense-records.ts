import { and, count, eq, inArray } from "drizzle-orm";
import { currentRequestApiKey } from "../api-key/scope";
import { registerAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  expenseTable,
  recordAttachmentTable,
  workspaceUserTable,
} from "../database/schema";
import {
  builtInRoleStatements,
  customRoleStatements,
} from "../utils/require-workspace-permission";

// Expense claims for the shared file service: the receipt, a photo or a PDF.
// Its claimant adds it while the claim waits; the claimant and holders of
// expense:read see it. Summaries carry the description only, never the
// amount, and the type is not searchable.

export const EXPENSE_RECORD_TYPE = "expense";
const READ_EVERYONE = { expense: ["read"] };

/** Whether the person may see everyone's claims: expense:read, in the key too. */
async function readsEveryClaim(
  workspaceId: string,
  userId: string,
): Promise<boolean> {
  const key = currentRequestApiKey();
  if (key?.permissions && !key.permissions.expense?.includes("read")) {
    return false;
  }
  const [member] = await db
    .select({ role: workspaceUserTable.role })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  if (!member?.role) return false;
  const statements =
    (await customRoleStatements(workspaceId, member.role)) ??
    builtInRoleStatements(member.role);
  return statements?.expense?.includes("read") === true;
}

registerAppRecordType({
  type: EXPENSE_RECORD_TYPE,
  appKey: "costing",
  icon: "receipt",
  permissions: {
    // Any expense right lets the request in; canView then keeps it to the
    // claimant and holders of expense:read.
    read: { expense: [] },
    update: { expense: ["create"] },
  },
  fileTypes: ["image/*", "application/pdf"],
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        id: expenseTable.id,
        description: expenseTable.description,
        status: expenseTable.status,
        projectId: expenseTable.projectId,
        submittedAt: expenseTable.submittedAt,
      })
      .from(expenseTable)
      .where(
        and(
          eq(expenseTable.workspaceId, workspaceId),
          inArray(expenseTable.id, [...ids]),
        ),
      );
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          number: null,
          title: row.description,
          status: row.status,
          path: "costing?tab=expenses",
          archived: ["rejected", "withdrawn", "voided"].includes(row.status),
          createdAt: row.submittedAt,
          projectId: row.projectId,
        },
      ]),
    );
  },
  canView: async (viewer, ids) => {
    if (ids.length === 0) return new Set();
    const [everyone, rows] = await Promise.all([
      readsEveryClaim(viewer.workspaceId, viewer.userId),
      db
        .select({
          id: expenseTable.id,
          projectId: expenseTable.projectId,
          submittedBy: expenseTable.submittedBy,
        })
        .from(expenseTable)
        .where(
          and(
            eq(expenseTable.workspaceId, viewer.workspaceId),
            inArray(expenseTable.id, [...ids]),
          ),
        ),
    ]);
    // A project role that withholds expense:read keeps others' claims there.
    const capped = everyone
      ? await viewer.cappedProjectIds?.(READ_EVERYONE)
      : undefined;
    return new Set(
      rows
        .filter(
          (row) =>
            row.submittedBy === viewer.userId ||
            (everyone && !capped?.has(row.projectId)),
        )
        .map((row) => row.id),
    );
  },
  // The receipt is part of the claim: it changes only while the claim waits,
  // and only by the person who made it.
  canEdit: async (viewer, recordId) => {
    const [row] = await db
      .select({
        status: expenseTable.status,
        submittedBy: expenseTable.submittedBy,
      })
      .from(expenseTable)
      .where(
        and(
          eq(expenseTable.id, recordId),
          eq(expenseTable.workspaceId, viewer.workspaceId),
        ),
      )
      .limit(1);
    return row?.status === "submitted" && row.submittedBy === viewer.userId;
  },
});

/** How many receipt files each claim has. */
export async function receiptCounts(
  workspaceId: string,
  expenseIds: readonly string[],
): Promise<Map<string, number>> {
  if (expenseIds.length === 0) return new Map();
  const rows = await db
    .select({ recordId: recordAttachmentTable.recordId, files: count() })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.workspaceId, workspaceId),
        eq(recordAttachmentTable.recordType, EXPENSE_RECORD_TYPE),
        inArray(recordAttachmentTable.recordId, [...expenseIds]),
        eq(recordAttachmentTable.kind, "file"),
      ),
    )
    .groupBy(recordAttachmentTable.recordId);
  return new Map(rows.map((row) => [row.recordId, Number(row.files)]));
}
