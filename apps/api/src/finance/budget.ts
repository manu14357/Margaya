import { compareDecimal } from "@margaya/apps";
import { and, eq, sql } from "drizzle-orm";
import { projectProductionMinor } from "../costing/production-costs";
import { getCostingSettings, workspaceTimezone } from "../costing/settings";
import db from "../database";
import {
  costEntryTable,
  projectBudgetTable,
  projectTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import {
  assertPreflight,
  type PostingProblem,
  type ProblemSeverity,
} from "../utils/posting";
import { localDateString } from "../utils/zoned-date";
import { purchasesByProject, toMinorIn } from "./project-purchases";
import { getFinanceSettings } from "./settings";

// Budget control. A purchase order released, or an expense
// submitted or approved, that would take its project over a budget warns
// (acknowledge to go on) or blocks, as the workspace's budget control says;
// "off" checks nothing. Only projects with a budget are checked.
//
// What counts against the total budget: the project's cost ledger (time,
// approved expenses), production time on its work orders, and every
// released purchase order of the project. The material budget counts
// material cost rows and those orders; the expense budget counts expense
// rows. Messages name the project, never an amount, so they are safe for
// people without cost:read.

export type BudgetCheck = {
  workspaceId: string;
  projectId: string | null;
  executor?: Executor;
};

type Budgets = {
  total: number | null;
  labour: number | null;
  expense: number | null;
  material: number | null;
};

async function budgetsOf(
  executor: Executor,
  projectId: string,
): Promise<Budgets> {
  const rows = await executor
    .select({
      kind: projectBudgetTable.kind,
      amount: projectBudgetTable.amountMinor,
    })
    .from(projectBudgetTable)
    .where(eq(projectBudgetTable.projectId, projectId));
  const budgets: Budgets = {
    total: null,
    labour: null,
    expense: null,
    material: null,
  };
  for (const row of rows) {
    if (row.amount !== null) budgets[row.kind] = Number(row.amount);
  }
  return budgets;
}

async function ledgerByKind(executor: Executor, projectId: string) {
  const rows = await executor
    .select({
      kind: costEntryTable.kind,
      amount: sql<string>`coalesce(sum(${costEntryTable.amountMinor}), 0)::text`,
    })
    .from(costEntryTable)
    .where(eq(costEntryTable.projectId, projectId))
    .groupBy(costEntryTable.kind);
  const byKind = new Map(rows.map((row) => [row.kind, Number(row.amount)]));
  const total = [...byKind.values()].reduce((sum, value) => sum + value, 0);
  return { byKind, total };
}

/** Pure: which budgets an addition goes over. */
export function exceededBudgets(input: {
  budgets: Budgets;
  spent: { total: number; expense: number; material: number };
  adding: { total: number; expense: number; material: number };
}): ("total" | "expense" | "material")[] {
  const over: ("total" | "expense" | "material")[] = [];
  for (const kind of ["total", "expense", "material"] as const) {
    const budget = input.budgets[kind];
    if (budget === null || input.adding[kind] <= 0) continue;
    if (input.spent[kind] + input.adding[kind] > budget) over.push(kind);
  }
  return over;
}

function problemsFor(
  over: readonly ("total" | "expense" | "material")[],
  severity: ProblemSeverity,
  project: { id: string; name: string },
  what: "purchase_order" | "expense",
): PostingProblem[] {
  const noun = what === "purchase_order" ? "This order" : "This expense";
  return over.map((kind) => ({
    code: `budget_${kind}_exceeded`,
    severity,
    message:
      severity === "block"
        ? `${noun} would take ${project.name} over its ${kind} budget, and budgets block it.`
        : `${noun} takes ${project.name} over its ${kind} budget.`,
    values: { project: project.name, budget: kind },
    target: { type: "project", id: project.id },
  }));
}

async function context(check: BudgetCheck) {
  const executor = check.executor ?? db;
  if (!check.projectId) return null;
  const settings = await getFinanceSettings(check.workspaceId, executor);
  if (settings.budgetControl === "off") return null;
  const budgets = await budgetsOf(executor, check.projectId);
  if (
    budgets.total === null &&
    budgets.expense === null &&
    budgets.material === null
  ) {
    return null;
  }
  const [project] = await executor
    .select({ id: projectTable.id, name: projectTable.name })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, check.projectId),
        eq(projectTable.workspaceId, check.workspaceId),
      ),
    )
    .limit(1);
  if (!project) return null;
  const { currency } = await getCostingSettings(check.workspaceId, executor);
  const severity: ProblemSeverity =
    settings.budgetControl === "block" ? "block" : "warn";
  return { executor, budgets, project, currency, severity };
}

/** What spends a project's budgets so far, with one order left out. */
async function spentOn(
  executor: Executor,
  workspaceId: string,
  projectId: string,
  currency: string,
  exceptOrderId?: string,
) {
  const ledger = await ledgerByKind(executor, projectId);
  const production = await projectProductionMinor(projectId, currency);
  const orders =
    (
      await purchasesByProject(workspaceId, currency, {
        projectIds: [projectId],
        exceptOrderId,
        executor,
      })
    ).get(projectId)?.committedMinor ?? 0;
  return {
    total: ledger.total + production + orders,
    expense: ledger.byKind.get("expense") ?? 0,
    material: (ledger.byKind.get("material") ?? 0) + orders,
  };
}

/**
 * Problems a purchase order's release meets: added to its release checks
 * (purchase-order/release.ts), so the release dialog shows them too.
 */
export async function purchaseBudgetProblems(
  executor: Executor,
  order: {
    id: string;
    workspaceId: string;
    projectId: string | null;
    currency: string;
    total: string;
  },
): Promise<PostingProblem[]> {
  const found = await context({ ...order, executor });
  if (!found) return [];
  const today = localDateString(
    new Date(),
    await workspaceTimezone(order.workspaceId, executor),
  );
  const amount = await toMinorIn(executor, {
    workspaceId: order.workspaceId,
    amount: order.total,
    from: order.currency,
    to: found.currency,
    date: today,
  });
  if (amount === null) {
    // Never blocks: the buyer may not be able to add a rate.
    return compareDecimal(order.total, "0") > 0
      ? [
          {
            code: "budget_not_checked",
            severity: "warn",
            message: `There is no exchange rate for ${order.currency}, so the budget of ${found.project.name} was not checked.`,
            values: { project: found.project.name, currency: order.currency },
            target: { type: "project", id: found.project.id },
          },
        ]
      : [];
  }
  if (amount <= 0) return [];
  const spent = await spentOn(
    executor,
    order.workspaceId,
    found.project.id,
    found.currency,
    order.id,
  );
  const over = exceededBudgets({
    budgets: found.budgets,
    spent,
    adding: { total: amount, expense: 0, material: amount },
  });
  return problemsFor(over, found.severity, found.project, "purchase_order");
}

/**
 * Checks an expense against its project's budgets when it is submitted or
 * approved. Throws 409 (warnings not acknowledged) or 422 (blocked).
 */
export async function assertExpenseWithinBudget(input: {
  workspaceId: string;
  projectId: string;
  kind: "expense" | "material";
  amountMinor: number;
  acknowledgedWarnings?: readonly string[];
  executor?: Executor;
}): Promise<void> {
  const found = await context(input);
  if (!found) return;
  const spent = await spentOn(
    found.executor,
    input.workspaceId,
    found.project.id,
    found.currency,
  );
  const over = exceededBudgets({
    budgets: found.budgets,
    spent,
    adding: {
      total: input.amountMinor,
      expense: input.kind === "expense" ? input.amountMinor : 0,
      material: input.kind === "material" ? input.amountMinor : 0,
    },
  });
  assertPreflight(
    problemsFor(over, found.severity, found.project, "expense"),
    input.acknowledgedWarnings ?? [],
  );
}
