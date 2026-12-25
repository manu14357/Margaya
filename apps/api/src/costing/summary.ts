import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  costEntryTable,
  projectBudgetTable,
  projectTable,
  taskTable,
  timeEntryCostTable,
  timeEntryTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  projectPurchases,
  purchasesByProject,
} from "../finance/project-purchases";
import { withUnreadTasks } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { notMachineTime } from "../time-entry/machine-time";
import type { BudgetKind, CostKind } from "./money";
import {
  productionByProject,
  projectProductionMinor,
  tasksProductionMinor,
} from "./production-costs";
import { getCostingSettings } from "./settings";

// Budget against actual. Every figure is an aggregate over the append-only
// ledger, so reversals net out and nothing is re-priced on read. Boards and
// task lists never call these: only the Costing screens and the task cost
// card, for callers with cost:read.

// The project a task sits in now, which may differ from the ledger row's.
const taskProject = alias(projectTable, "task_project");
const unpricedRow = alias(costEntryTable, "unpriced_row");

const sumMinor = (column: unknown) =>
  sql<string>`coalesce(sum(${column}), 0)::bigint`;
const toNumber = (value: string | number | null | undefined) =>
  Number(value ?? 0);

async function budgetsOf(projectId: string) {
  return db
    .select({
      kind: projectBudgetTable.kind,
      amountMinor: projectBudgetTable.amountMinor,
      minutes: projectBudgetTable.minutes,
      updatedAt: projectBudgetTable.updatedAt,
    })
    .from(projectBudgetTable)
    .where(eq(projectBudgetTable.projectId, projectId))
    .orderBy(asc(projectBudgetTable.kind));
}

/**
 * Finished time on the project's live tasks that no cost row carries, or
 * whose row has no cost rate (billable time shown as "No rate").
 */
async function unpricedSeconds(projectId: string): Promise<number> {
  const [row] = await db
    .select({ seconds: sumMinor(timeEntryTable.duration) })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .leftJoin(
      timeEntryCostTable,
      // A correction counts with its entry, which carries the cost of both.
      sql`${timeEntryCostTable.timeEntryId} = coalesce(${timeEntryTable.correctsId}, ${timeEntryTable.id})`,
    )
    .leftJoin(unpricedRow, eq(unpricedRow.id, timeEntryCostTable.costEntryId))
    .where(
      and(
        eq(taskTable.projectId, projectId),
        isNull(taskTable.deletedAt),
        isNotNull(timeEntryTable.endTime),
        or(isNull(timeEntryCostTable.costEntryId), isNull(unpricedRow.rateId)),
        notMachineTime,
        // Priced by the work order's own ledger, never here.
        isNull(timeEntryTable.operationId),
      ),
    );
  return toNumber(row?.seconds);
}

/**
 * What the caller may read beyond the totals. A task now in a project they
 * can't see keeps its cost rows (the ledger records where the cost fell)
 * but loses its title and number. Without cost_rate:read, per-person and
 * per-row time is withheld: next to the amount it would give away the
 * person's rate.
 */
export type CostView = {
  hiddenProjectIds: readonly string[];
  withRates: boolean;
  /** Budget:read; budgets are left out without it. */
  withBudgets?: boolean;
};

/**
 * A task's title, number and key (its current project's slug and number,
 * "MFG-7"), all blanked when that project is hidden.
 */
function taskLabel(
  row: {
    number: number | null;
    title: string | null;
    taskProjectId: string | null;
    taskProjectSlug: string | null;
  },
  hidden: ReadonlySet<string>,
) {
  if (row.taskProjectId !== null && hidden.has(row.taskProjectId)) {
    return { number: null, title: null, key: null };
  }
  return {
    number: row.number,
    title: row.title,
    key:
      row.taskProjectSlug && row.number !== null
        ? formatTaskKey(row.taskProjectSlug, row.number)
        : null,
  };
}

export async function projectCostSummary(
  projectId: string,
  workspaceId: string,
  view: CostView,
) {
  const hidden = new Set(await withUnreadTasks(view.hiddenProjectIds));
  const { currency } = await getCostingSettings(workspaceId);
  const inProject = eq(costEntryTable.projectId, projectId);
  const production = await projectProductionMinor(projectId, currency);
  // Released purchase orders of the project, beside the actual cost.
  const purchases = await projectPurchases(workspaceId, projectId, currency);

  const [totals] = await db
    .select({
      amount: sumMinor(costEntryTable.amountMinor),
      billable: sumMinor(costEntryTable.billAmountMinor),
      seconds: sumMinor(costEntryTable.seconds),
    })
    .from(costEntryTable)
    .where(inProject);

  const byKind = await db
    .select({
      kind: costEntryTable.kind,
      amount: sumMinor(costEntryTable.amountMinor),
      seconds: sumMinor(costEntryTable.seconds),
      entries: sql<number>`count(*) filter (where ${costEntryTable.reversesId} is null)::int`,
    })
    .from(costEntryTable)
    .where(inProject)
    .groupBy(costEntryTable.kind);

  const byPerson = await db
    .select({
      userId: costEntryTable.userId,
      name: userTable.name,
      amount: sumMinor(costEntryTable.amountMinor),
      seconds: sumMinor(costEntryTable.seconds),
    })
    .from(costEntryTable)
    .leftJoin(userTable, eq(userTable.id, costEntryTable.userId))
    .where(inProject)
    .groupBy(costEntryTable.userId, userTable.name)
    .orderBy(desc(sumMinor(costEntryTable.amountMinor)));

  const month = sql<string>`to_char(${costEntryTable.entryDate}, 'YYYY-MM')`;
  const byMonth = await db
    .select({
      month,
      amount: sumMinor(costEntryTable.amountMinor),
      seconds: sumMinor(costEntryTable.seconds),
    })
    .from(costEntryTable)
    .where(inProject)
    .groupBy(month)
    .orderBy(asc(month));

  const byTask = await db
    .select({
      taskId: costEntryTable.taskId,
      number: taskTable.number,
      title: taskTable.title,
      taskProjectId: taskTable.projectId,
      taskProjectSlug: taskProject.slug,
      amount: sumMinor(costEntryTable.amountMinor),
      seconds: sumMinor(costEntryTable.seconds),
    })
    .from(costEntryTable)
    .leftJoin(taskTable, eq(taskTable.id, costEntryTable.taskId))
    .leftJoin(taskProject, eq(taskProject.id, taskTable.projectId))
    .where(inProject)
    .groupBy(
      costEntryTable.taskId,
      taskTable.number,
      taskTable.title,
      taskTable.projectId,
      taskProject.slug,
    )
    .orderBy(desc(sumMinor(costEntryTable.amountMinor)))
    .limit(200);

  return {
    projectId,
    currency,
    totalMinor: toNumber(totals?.amount) + production,
    productionMinor: production,
    billableMinor: toNumber(totals?.billable),
    seconds: toNumber(totals?.seconds),
    unpricedSeconds: await unpricedSeconds(projectId),
    purchases,
    budgets: (view.withBudgets === false ? [] : await budgetsOf(projectId)).map(
      (budget) => ({
        ...budget,
        amountMinor:
          budget.amountMinor === null ? null : toNumber(budget.amountMinor),
      }),
    ),
    byKind: byKind.map((row) => ({
      kind: row.kind,
      amountMinor: toNumber(row.amount),
      seconds: toNumber(row.seconds),
      entries: row.entries,
    })),
    byPerson: byPerson.map((row) => ({
      userId: row.userId,
      name: row.name,
      amountMinor: toNumber(row.amount),
      seconds: view.withRates ? toNumber(row.seconds) : null,
    })),
    byMonth: byMonth.map((row) => ({
      month: row.month,
      amountMinor: toNumber(row.amount),
      seconds: toNumber(row.seconds),
    })),
    byTask: byTask.map((row) => ({
      taskId: row.taskId,
      ...taskLabel(row, hidden),
      amountMinor: toNumber(row.amount),
      seconds: view.withRates ? toNumber(row.seconds) : null,
    })),
  };
}

/** The task and its subtasks, at most 10 levels down and 5,000 tasks. */
async function withSubtasks(taskId: string): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    with recursive tree(id, depth) as (
      select ${taskId}::text, 0
      union
      select r.target_task_id, tree.depth + 1
      from task_relation r
      join tree on r.source_task_id = tree.id
      join task t on t.id = r.target_task_id and t.deleted_at is null
      where r.relation_type = 'subtask' and tree.depth < 10
    )
    select distinct id from tree limit 5000
  `);
  return result.rows.map((row) => row.id);
}

export async function taskCostSummary(taskId: string, workspaceId: string) {
  const { currency } = await getCostingSettings(workspaceId);
  const ids = await withSubtasks(taskId);
  const byKind = await db
    .select({
      kind: costEntryTable.kind,
      amount: sumMinor(costEntryTable.amountMinor),
      own: sql<string>`coalesce(sum(${costEntryTable.amountMinor}) filter (where ${costEntryTable.taskId} = ${taskId}), 0)::bigint`,
      billable: sumMinor(costEntryTable.billAmountMinor),
      seconds: sumMinor(costEntryTable.seconds),
      entries: sql<number>`count(*) filter (where ${costEntryTable.reversesId} is null)::int`,
    })
    .from(costEntryTable)
    .where(
      and(
        eq(costEntryTable.workspaceId, workspaceId),
        inArray(costEntryTable.taskId, ids),
      ),
    )
    .groupBy(costEntryTable.kind);

  const total = (pick: (row: (typeof byKind)[number]) => string) =>
    byKind.reduce((sum, row) => sum + toNumber(pick(row)), 0);
  const [production, ownProduction] = await Promise.all([
    tasksProductionMinor(ids, currency),
    tasksProductionMinor([taskId], currency),
  ]);
  return {
    taskId,
    currency,
    totalMinor: total((row) => row.amount) + production,
    productionMinor: production,
    ownMinor: total((row) => row.own) + ownProduction,
    billableMinor: total((row) => row.billable),
    seconds: total((row) => row.seconds),
    subtaskCount: ids.length - 1,
    byKind: byKind.map((row) => ({
      kind: row.kind as CostKind,
      amountMinor: toNumber(row.amount),
      seconds: toNumber(row.seconds),
      entries: row.entries,
    })),
  };
}

/** Every live project of the workspace the caller may see, with its totals. */
export async function workspaceProjectCosts(
  workspaceId: string,
  excludedProjectIds: readonly string[],
  withBudgets = true,
) {
  const { currency } = await getCostingSettings(workspaceId);
  const actual = db
    .select({
      projectId: costEntryTable.projectId,
      amount: sumMinor(costEntryTable.amountMinor).as("amount"),
      billable: sumMinor(costEntryTable.billAmountMinor).as("billable"),
    })
    .from(costEntryTable)
    .where(eq(costEntryTable.workspaceId, workspaceId))
    .groupBy(costEntryTable.projectId)
    .as("actual");
  const budget = alias(projectBudgetTable, "total_budget");

  const rows = await db
    .select({
      projectId: projectTable.id,
      name: projectTable.name,
      slug: projectTable.slug,
      icon: projectTable.icon,
      heldAt: projectTable.heldAt,
      budget: budget.amountMinor,
      amount: actual.amount,
      billable: actual.billable,
    })
    .from(projectTable)
    .leftJoin(actual, eq(actual.projectId, projectTable.id))
    .leftJoin(
      budget,
      and(eq(budget.projectId, projectTable.id), eq(budget.kind, "total")),
    )
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
        excludedProjectIds.length
          ? notInArray(projectTable.id, [...excludedProjectIds])
          : undefined,
      ),
    )
    .orderBy(asc(projectTable.position), asc(projectTable.name));
  const production = await productionByProject(workspaceId, currency);
  const purchases = await purchasesByProject(workspaceId, currency);

  return {
    currency,
    projects: rows.map((row) => ({
      projectId: row.projectId,
      name: row.name,
      slug: row.slug,
      icon: row.icon,
      heldAt: row.heldAt,
      budgetMinor:
        !withBudgets || row.budget === null ? null : toNumber(row.budget),
      actualMinor: toNumber(row.amount) + (production.get(row.projectId) ?? 0),
      billableMinor: toNumber(row.billable),
      committedMinor: purchases.get(row.projectId)?.committedMinor ?? 0,
    })),
  };
}

export async function listCostEntries(
  projectId: string,
  workspaceId: string,
  query: {
    from?: string;
    to?: string;
    kind?: CostKind;
    limit?: number;
    offset?: number;
  },
  view: CostView,
) {
  const hidden = new Set(await withUnreadTasks(view.hiddenProjectIds));
  const { currency } = await getCostingSettings(workspaceId);
  const reversal = alias(costEntryTable, "reversal");
  const where = and(
    eq(costEntryTable.projectId, projectId),
    query.from ? gte(costEntryTable.entryDate, query.from) : undefined,
    query.to ? lte(costEntryTable.entryDate, query.to) : undefined,
    query.kind ? eq(costEntryTable.kind, query.kind) : undefined,
  );
  const rows = await db
    .select({
      id: costEntryTable.id,
      projectId: costEntryTable.projectId,
      taskId: costEntryTable.taskId,
      taskNumber: taskTable.number,
      taskTitle: taskTable.title,
      taskProjectId: taskTable.projectId,
      taskProjectSlug: taskProject.slug,
      kind: costEntryTable.kind,
      sourceType: costEntryTable.sourceType,
      sourceId: costEntryTable.sourceId,
      userId: costEntryTable.userId,
      userName: userTable.name,
      entryDate: costEntryTable.entryDate,
      seconds: costEntryTable.seconds,
      amountMinor: costEntryTable.amountMinor,
      billable: costEntryTable.billable,
      billAmountMinor: costEntryTable.billAmountMinor,
      rateId: costEntryTable.rateId,
      description: costEntryTable.description,
      reversesId: costEntryTable.reversesId,
      reversedBy: reversal.id,
      createdAt: costEntryTable.createdAt,
    })
    .from(costEntryTable)
    .leftJoin(taskTable, eq(taskTable.id, costEntryTable.taskId))
    .leftJoin(taskProject, eq(taskProject.id, taskTable.projectId))
    .leftJoin(userTable, eq(userTable.id, costEntryTable.userId))
    .leftJoin(reversal, eq(reversal.reversesId, costEntryTable.id))
    .where(where)
    .orderBy(desc(costEntryTable.entryDate), desc(costEntryTable.createdAt))
    .limit(query.limit ?? 100)
    .offset(query.offset ?? 0);
  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(costEntryTable)
    .where(where);
  return {
    currency,
    entries: rows.map(({ taskProjectId, taskProjectSlug, rateId, ...row }) => {
      const label = taskLabel(
        {
          number: row.taskNumber,
          title: row.taskTitle,
          taskProjectId,
          taskProjectSlug,
        },
        hidden,
      );
      return {
        ...row,
        taskNumber: label.number,
        taskTitle: label.title,
        taskKey: label.key,
        seconds: view.withRates ? row.seconds : null,
        noRate: row.kind === "labour" && rateId === null,
        amountMinor: toNumber(row.amountMinor),
        billAmountMinor:
          row.billAmountMinor === null ? null : toNumber(row.billAmountMinor),
      };
    }),
    total: count?.total ?? 0,
  };
}

/**
 * Sets a project's budgets. A kind sent with a null amount and no minutes
 * is cleared; kinds left out keep their value. Planned hours live on the
 * total row only.
 */
export async function setProjectBudgets(input: {
  projectId: string;
  workspaceId: string;
  userId: string;
  view: CostView;
  budgets: {
    kind: BudgetKind;
    amountMinor: number | null;
    minutes?: number | null;
  }[];
}) {
  const kinds = new Set<string>();
  for (const budget of input.budgets) {
    if (kinds.has(budget.kind)) {
      throw new HTTPException(400, {
        message: `budgets: ${budget.kind} is listed twice`,
      });
    }
    kinds.add(budget.kind);
    if (budget.kind !== "total" && budget.minutes != null) {
      throw new HTTPException(400, {
        message: "budgets: Planned hours belong to the total budget",
      });
    }
  }
  await db.transaction(async (tx) => {
    for (const budget of input.budgets) {
      const minutes = budget.minutes ?? null;
      if (budget.amountMinor === null && minutes === null) {
        await tx
          .delete(projectBudgetTable)
          .where(
            and(
              eq(projectBudgetTable.projectId, input.projectId),
              eq(projectBudgetTable.kind, budget.kind),
            ),
          );
        continue;
      }
      const values = {
        amountMinor: budget.amountMinor,
        minutes,
        updatedBy: input.userId,
      };
      await tx
        .insert(projectBudgetTable)
        .values({
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          kind: budget.kind,
          ...values,
        })
        .onConflictDoUpdate({
          target: [projectBudgetTable.projectId, projectBudgetTable.kind],
          set: values,
        });
    }
  });
  await publishEvent("costing.budget_updated", {
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    userId: input.userId,
  });
  return projectCostSummary(input.projectId, input.workspaceId, input.view);
}
