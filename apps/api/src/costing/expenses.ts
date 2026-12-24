import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertSelfApproval,
  auditSelfApproval,
  SELF_NEEDS_SESSION_MESSAGE,
  type SelfApproved,
  selfApproval,
  writeSelfApproval,
} from "../approval-policy/self-approval";
import db from "../database";
import {
  costEntryTable,
  expenseTable,
  projectTable,
  taskTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { assertExpenseWithinBudget } from "../finance/budget";
import { withUnreadTasks } from "../project/visibility";
import type { Transaction } from "./db";
import { receiptCounts } from "./expense-records";
import {
  assertOpen,
  emptyChange,
  type LedgerChange,
  postCostEntry,
  publishLedgerChange,
  reverseCostEntry,
} from "./ledger";
import { getCostingSettings } from "./settings";

// Expense claims. Submitting records the claim only; approving posts it to
// the cost ledger, voiding posts the reversal. Every step locks the claim
// row in its transaction and checks its state, so a repeated click, a
// replay or two approvers at once post at most once.

export const EXPENSE_NOT_FOUND = "Expense not found";
type ExpenseStatus = (typeof expenseTable.$inferSelect)["status"];

const submitter = userTable;

function expenseSelect() {
  return db
    .select({
      id: expenseTable.id,
      workspaceId: expenseTable.workspaceId,
      projectId: expenseTable.projectId,
      projectName: projectTable.name,
      taskId: expenseTable.taskId,
      taskTitle: taskTable.title,
      taskProjectId: taskTable.projectId,
      kind: expenseTable.kind,
      description: expenseTable.description,
      amountMinor: expenseTable.amountMinor,
      entryDate: expenseTable.entryDate,
      billable: expenseTable.billable,
      status: expenseTable.status,
      submittedBy: expenseTable.submittedBy,
      submittedByName: submitter.name,
      submittedAt: expenseTable.submittedAt,
      decidedBy: expenseTable.decidedBy,
      decidedAt: expenseTable.decidedAt,
      decisionNote: expenseTable.decisionNote,
    })
    .from(expenseTable)
    .leftJoin(projectTable, eq(projectTable.id, expenseTable.projectId))
    .leftJoin(taskTable, eq(taskTable.id, expenseTable.taskId))
    .leftJoin(submitter, eq(submitter.id, expenseTable.submittedBy));
}

type ExpenseSelectRow = Awaited<ReturnType<typeof expenseSelect>>[number];

/**
 * The claim as the API answers it. The claim stays in its project, but a
 * task since moved to a project the caller can't see loses its title.
 */
function toExpense(
  { taskProjectId, ...row }: ExpenseSelectRow,
  hidden: readonly string[],
  receipts: ReadonlyMap<string, number>,
) {
  const taskHidden = taskProjectId !== null && hidden.includes(taskProjectId);
  return {
    ...row,
    taskTitle: taskHidden ? null : row.taskTitle,
    amountMinor: Number(row.amountMinor),
    receiptCount: receipts.get(row.id) ?? 0,
  };
}

async function expenseView(id: string, hidden: readonly string[]) {
  const [row] = await expenseSelect().where(eq(expenseTable.id, id)).limit(1);
  if (!row) throw new HTTPException(404, { message: EXPENSE_NOT_FOUND });
  return toExpense(
    row,
    await withUnreadTasks(hidden),
    await receiptCounts(row.workspaceId, [id]),
  );
}

export async function loadExpenseScope(id: string) {
  const [row] = await db
    .select({
      id: expenseTable.id,
      workspaceId: expenseTable.workspaceId,
      projectId: expenseTable.projectId,
      submittedBy: expenseTable.submittedBy,
    })
    .from(expenseTable)
    .where(eq(expenseTable.id, id))
    .limit(1);
  return row ?? null;
}

export async function createExpense(input: {
  workspaceId: string;
  projectId: string;
  userId: string;
  taskId?: string | null;
  kind?: "expense" | "material";
  description: string;
  amountMinor: number;
  entryDate: string;
  billable?: boolean;
  hiddenProjectIds: readonly string[];
  acknowledgedWarnings?: readonly string[];
}) {
  if (input.taskId) {
    const [task] = await db
      .select({
        projectId: taskTable.projectId,
        deletedAt: taskTable.deletedAt,
      })
      .from(taskTable)
      .where(eq(taskTable.id, input.taskId))
      .limit(1);
    if (!task || task.deletedAt || task.projectId !== input.projectId) {
      throw new HTTPException(400, {
        message: "taskId: Not a task of this project",
      });
    }
  }
  const { lockDate } = await getCostingSettings(input.workspaceId);
  assertOpen(input.entryDate, lockDate);
  // Over the project's budget warns or blocks, as the setting says.
  await assertExpenseWithinBudget({ ...input, kind: input.kind ?? "expense" });

  const id = createId();
  await db.insert(expenseTable).values({
    id,
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    taskId: input.taskId ?? null,
    kind: input.kind ?? "expense",
    description: input.description.trim(),
    amountMinor: input.amountMinor,
    entryDate: input.entryDate,
    billable: input.billable ?? false,
    submittedBy: input.userId,
  });
  await publishExpense(
    "costing.expense_submitted",
    input.workspaceId,
    input.projectId,
    id,
    input.userId,
  );
  return expenseView(id, input.hiddenProjectIds);
}

export async function listExpenses(input: {
  workspaceId: string;
  userId: string;
  /** Holders of expense:read see everyone's; others only their own. */
  everyone: boolean;
  excludedProjectIds: readonly string[];
  hiddenProjectIds: readonly string[];
  status?: ExpenseStatus;
  projectId?: string;
  mine?: boolean;
}) {
  const { currency } = await getCostingSettings(input.workspaceId);
  const rows = await expenseSelect()
    .where(
      and(
        eq(expenseTable.workspaceId, input.workspaceId),
        input.everyone && !input.mine
          ? undefined
          : eq(expenseTable.submittedBy, input.userId),
        input.status ? eq(expenseTable.status, input.status) : undefined,
        input.projectId
          ? eq(expenseTable.projectId, input.projectId)
          : undefined,
        input.excludedProjectIds.length
          ? notInArray(expenseTable.projectId, [...input.excludedProjectIds])
          : undefined,
      ),
    )
    .orderBy(desc(expenseTable.submittedAt))
    .limit(500);
  const receipts = await receiptCounts(
    input.workspaceId,
    rows.map((row) => row.id),
  );
  const own = rows.some(
    (row) =>
      row.submittedBy === input.userId &&
      (row.status === "submitted" || row.status === "approved"),
  );
  const unread = await withUnreadTasks(input.hiddenProjectIds);
  return {
    currency,
    selfApproval: own
      ? await selfApproval(db, {
          workspaceId: input.workspaceId,
          userId: input.userId,
          ...DECIDE_EXPENSES,
        })
      : null,
    expenses: rows.map((row) => toExpense(row, unread, receipts)),
  };
}

async function lockExpense(tx: Transaction, id: string) {
  const [row] = await tx
    .select()
    .from(expenseTable)
    .where(eq(expenseTable.id, id))
    .for("update")
    .limit(1);
  if (!row) throw new HTTPException(404, { message: EXPENSE_NOT_FOUND });
  return row;
}

function assertStatus(
  current: ExpenseStatus,
  allowed: ExpenseStatus[],
  verb: string,
) {
  if (!allowed.includes(current)) {
    throw new HTTPException(409, {
      message: `This expense is ${current}, so it can't be ${verb}`,
    });
  }
}

/** The submitter takes back a claim nobody has decided yet. */
export async function withdrawExpense(
  id: string,
  userId: string,
  hidden: readonly string[],
) {
  const row = await db.transaction(async (tx) => {
    const expense = await lockExpense(tx, id);
    if (expense.submittedBy !== userId) {
      throw new HTTPException(403, {
        message: "Only the person who submitted this expense can withdraw it",
      });
    }
    assertStatus(expense.status, ["submitted"], "withdrawn");
    await tx
      .update(expenseTable)
      .set({ status: "withdrawn", decidedBy: userId, decidedAt: new Date() })
      .where(eq(expenseTable.id, id));
    return expense;
  });
  await publishExpense(
    "costing.expense_withdrawn",
    row.workspaceId,
    row.projectId,
    id,
    userId,
  );
  return expenseView(id, hidden);
}

export const SELF_APPROVAL_MESSAGE =
  "Ask someone else: you can't approve your own expense.";

export const SELF_VOID_MESSAGE =
  "Ask someone else: you can't void your own expense.";

const DECIDE_EXPENSES = { needed: { expense: ["approve"] } } as const;

const claimOf = (row: {
  id: string;
  workspaceId: string;
  projectId: string;
}): SelfApproved => ({
  workspaceId: row.workspaceId,
  projectId: row.projectId,
  recordType: "expense",
  recordId: row.id,
  label: null,
});

/** One's own claim: only signed in, and only while nobody else may. */
async function assertDecideOwn(
  tx: Transaction,
  row: { workspaceId: string },
  userId: string,
  userSession: boolean,
  refusal: string,
) {
  await assertSelfApproval(tx, {
    workspaceId: row.workspaceId,
    userId,
    ...DECIDE_EXPENSES,
    refusal,
  });
  if (!userSession) {
    throw new HTTPException(403, { message: SELF_NEEDS_SESSION_MESSAGE });
  }
}

export async function approveExpense(
  id: string,
  userId: string,
  note: string | undefined,
  hidden: readonly string[],
  acknowledgedWarnings: readonly string[] | undefined,
  userSession: boolean,
) {
  let change: LedgerChange | null = null;
  let alone = false;
  const row = await db.transaction(async (tx) => {
    const expense = await lockExpense(tx, id);
    assertStatus(expense.status, ["submitted"], "approved");
    // Checked again, since the budget may have been spent meanwhile.
    await assertExpenseWithinBudget({
      ...expense,
      amountMinor: Number(expense.amountMinor),
      acknowledgedWarnings,
      executor: tx,
    });
    // Four eyes: the person who claims the money can't sign it off, the same
    // rule task approvals follow, unless nobody else may.
    if (expense.submittedBy === userId) {
      await assertDecideOwn(
        tx,
        expense,
        userId,
        userSession,
        SELF_APPROVAL_MESSAGE,
      );
      await writeSelfApproval(tx, claimOf(expense), userId);
      alone = true;
    }
    const { lockDate } = await getCostingSettings(expense.workspaceId, tx);
    const ledger = emptyChange(expense.workspaceId);
    const posted = await postCostEntry(
      tx,
      {
        workspaceId: expense.workspaceId,
        projectId: expense.projectId,
        taskId: expense.taskId,
        kind: expense.kind,
        sourceType: "expense",
        sourceId: expense.id,
        userId: expense.submittedBy,
        entryDate: expense.entryDate,
        seconds: null,
        rateMinor: null,
        rateId: null,
        amountMinor: Number(expense.amountMinor),
        billable: expense.billable,
        billRateMinor: null,
        billRateId: null,
        billAmountMinor: expense.billable ? Number(expense.amountMinor) : null,
        description: expense.description,
        createdBy: userId,
      },
      ledger,
      lockDate,
    );
    await tx
      .update(expenseTable)
      .set({
        status: "approved",
        decidedBy: userId,
        decidedAt: new Date(),
        decisionNote: note?.trim() || null,
        costEntryId: posted.id,
      })
      .where(eq(expenseTable.id, id));
    change = ledger;
    return expense;
  });
  await publishLedgerChange(change, userId);
  if (alone) await auditSelfApproval(claimOf(row), userId);
  await publishExpense(
    "costing.expense_approved",
    row.workspaceId,
    row.projectId,
    id,
    userId,
  );
  return expenseView(id, hidden);
}

export async function rejectExpense(
  id: string,
  userId: string,
  note: string | undefined,
  hidden: readonly string[],
) {
  const row = await db.transaction(async (tx) => {
    const expense = await lockExpense(tx, id);
    assertStatus(expense.status, ["submitted"], "rejected");
    await tx
      .update(expenseTable)
      .set({
        status: "rejected",
        decidedBy: userId,
        decidedAt: new Date(),
        decisionNote: note?.trim() || null,
      })
      .where(eq(expenseTable.id, id));
    return expense;
  });
  await publishExpense(
    "costing.expense_rejected",
    row.workspaceId,
    row.projectId,
    id,
    userId,
  );
  return expenseView(id, hidden);
}

/** Takes back an approved expense: its cost row is reversed on its own day. */
export async function voidExpense(
  id: string,
  userId: string,
  note: string | undefined,
  hidden: readonly string[],
  userSession: boolean,
) {
  let change: LedgerChange | null = null;
  let alone = false;
  const row = await db.transaction(async (tx) => {
    const expense = await lockExpense(tx, id);
    assertStatus(expense.status, ["approved"], "voided");
    // Four eyes again: voiding moves the ledger, so the claimant can't take
    // back their own approved claim (rejecting a pending one is withdrawing).
    if (expense.submittedBy === userId) {
      await assertDecideOwn(
        tx,
        expense,
        userId,
        userSession,
        SELF_VOID_MESSAGE,
      );
      await writeSelfApproval(tx, claimOf(expense), userId, "self_voided");
      alone = true;
    }
    const { lockDate } = await getCostingSettings(expense.workspaceId, tx);
    const ledger = emptyChange(expense.workspaceId);
    if (expense.costEntryId) {
      const [posted] = await tx
        .select()
        .from(costEntryTable)
        .where(eq(costEntryTable.id, expense.costEntryId))
        .limit(1);
      if (posted) await reverseCostEntry(tx, posted, userId, ledger, lockDate);
    }
    await tx
      .update(expenseTable)
      .set({
        status: "voided",
        decidedBy: userId,
        decidedAt: new Date(),
        decisionNote: note?.trim() || expense.decisionNote,
      })
      .where(eq(expenseTable.id, id));
    change = ledger;
    return expense;
  });
  await publishLedgerChange(change, userId);
  if (alone) await auditSelfApproval(claimOf(row), userId, "self_voided");
  await publishExpense(
    "costing.expense_voided",
    row.workspaceId,
    row.projectId,
    id,
    userId,
  );
  return expenseView(id, hidden);
}

async function publishExpense(
  type: string,
  workspaceId: string,
  projectId: string,
  expenseId: string,
  userId: string,
) {
  // Ids only, never the amount or description.
  await publishEvent(type, { workspaceId, projectId, expenseId, userId });
}
