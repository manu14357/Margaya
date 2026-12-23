import { addDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCustomer } from "../customer/service";
import db from "../database";
import {
  billedCostTable,
  costEntryTable,
  projectTable,
  serviceJobTable,
  userTable,
} from "../database/schema";
import {
  atRate,
  type BillingLine,
  billingRate,
  draftBillingInvoice,
} from "../finance/billing-draft";
import type { Executor } from "../inventory/catalog";
import { pdfTranslator } from "../pdf/text";
import { type Transaction, withSafePosting } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { currencyDecimals, daysInclusive } from "./money";
import { getCostingSettings } from "./settings";

// Billing runs: the billable time and expenses of chosen projects in a date
// range become draft invoices for one customer, one for all the projects or
// one per project. Each ledger row billed is marked with its invoice in
// billed_cost; deleting or voiding the invoice frees it again. The ledger
// is never edited, so a billed row corrected later shows as its reversal (a
// negative line) and the new row, and the next run bills the difference.
// Rows still unbilled that cancel each other out are left out of view. The
// hours of a service job stay out: the job has its own invoice.

const MAX_DAYS = 731;
const MAX_PROJECTS = 50;
const MAX_ROWS = 5000;

export const BILLING_SPLITS = ["customer", "project"] as const;
export type BillingSplit = (typeof BILLING_SPLITS)[number];

export type BillableRow = {
  id: string;
  projectId: string;
  projectName: string;
  sourceType: "time_entry" | "expense";
  userId: string | null;
  userName: string | null;
  seconds: number | null;
  billRateMinor: number | null;
  billAmountMinor: number;
  description: string | null;
  entryDate: string;
};

export type BillingWords = {
  time: (values: { project: string; person: string }) => string;
  timeHours: (values: {
    project: string;
    person: string;
    hours: string;
  }) => string;
  expense: (values: {
    project: string;
    description: string;
    date: string;
  }) => string;
  someone: string;
};

/** A line in the costing currency, before it is converted. */
export type CostingLine = {
  kind: "time" | "expense";
  description: string;
  quantity: string;
  /** In the costing currency. */
  unitPrice: string;
};

export type ProjectBilling = {
  projectId: string;
  projectName: string;
  lines: CostingLine[];
  rowIds: string[];
};

/** Minor units as a decimal string, sign kept. */
export function minorString(minor: number, decimals: number): string {
  const sign = minor < 0 ? "-" : "";
  const digits = String(Math.abs(Math.trunc(minor))).padStart(
    decimals + 1,
    "0",
  );
  if (decimals === 0) return `${sign}${digits}`;
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/**
 * The invoice lines of billable rows, per project: time per person and bill
 * rate (hours at the rate, or one line for the amount when the hours at the
 * rate don't come to it exactly), and each expense on its own line. Lines
 * that come to nothing are left out; their rows are still billed.
 */
export function billingLines(
  rows: readonly BillableRow[],
  decimals: number,
  words: BillingWords,
): ProjectBilling[] {
  const projects = new Map<string, ProjectBilling>();
  const time = new Map<
    string,
    {
      project: ProjectBilling;
      person: string;
      seconds: number;
      rateMinor: number | null;
      amountMinor: number;
    }
  >();
  for (const row of rows) {
    let project = projects.get(row.projectId);
    if (!project) {
      project = {
        projectId: row.projectId,
        projectName: row.projectName,
        lines: [],
        rowIds: [],
      };
      projects.set(row.projectId, project);
    }
    project.rowIds.push(row.id);
    if (row.sourceType === "expense") {
      if (row.billAmountMinor === 0) continue;
      project.lines.push({
        kind: "expense",
        description: words.expense({
          project: row.projectName,
          description: row.description ?? "",
          date: row.entryDate,
        }),
        quantity: "1",
        unitPrice: minorString(row.billAmountMinor, decimals),
      });
      continue;
    }
    const key = `${row.projectId}|${row.userId ?? ""}|${row.billRateMinor ?? ""}`;
    const group = time.get(key) ?? {
      project,
      person: row.userName ?? words.someone,
      seconds: 0,
      rateMinor: row.billRateMinor,
      amountMinor: 0,
    };
    group.seconds += row.seconds ?? 0;
    group.amountMinor += row.billAmountMinor;
    time.set(key, group);
  }
  for (const group of time.values()) {
    if (group.amountMinor === 0) continue;
    const hundredths = Math.round(group.seconds / 36);
    const hours = minorString(hundredths, 2);
    const exact =
      group.rateMinor !== null &&
      hundredths > 0 &&
      Math.round((hundredths * group.rateMinor) / 100) === group.amountMinor;
    group.project.lines.push(
      exact && group.rateMinor !== null
        ? {
            kind: "time",
            description: words.time({
              project: group.project.projectName,
              person: group.person,
            }),
            quantity: hours,
            unitPrice: minorString(group.rateMinor, decimals),
          }
        : {
            kind: "time",
            description: words.timeHours({
              project: group.project.projectName,
              person: group.person,
              hours,
            }),
            quantity: "1",
            unitPrice: minorString(group.amountMinor, decimals),
          },
    );
  }
  return [...projects.values()].sort((a, b) =>
    a.projectName.localeCompare(b.projectName),
  );
}

function wordsFor(locale: string): BillingWords {
  const t = pdfTranslator(locale);
  return {
    time: (values) => t("costing:billing.lines.time", values),
    timeHours: (values) => t("costing:billing.lines.timeHours", values),
    expense: (values) => t("costing:billing.lines.expense", values),
    someone: t("costing:billing.lines.someone"),
  };
}

export type BillingScope = {
  workspaceId: string;
  customerId: string;
  projectIds: readonly string[];
  from: string;
  to: string;
  /** Projects the caller may not see or bill. */
  excludedProjectIds: readonly string[];
};

function checkScope(scope: BillingScope) {
  if (scope.to < scope.from) {
    throw new HTTPException(400, { message: "to: Must be on or after from" });
  }
  if (daysInclusive(scope.from, scope.to) > MAX_DAYS) {
    throw new HTTPException(400, {
      message: "The range is longer than two years",
    });
  }
  const ids = [...new Set(scope.projectIds)];
  if (ids.length === 0 || ids.length > MAX_PROJECTS) {
    throw new HTTPException(400, {
      message: `projectIds: from 1 to ${MAX_PROJECTS} projects`,
    });
  }
  if (ids.some((id) => scope.excludedProjectIds.includes(id))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  return ids;
}

/** Billable rows of the projects in the range that no invoice bills yet. */
export async function unbilledRows(
  executor: Executor,
  scope: BillingScope,
): Promise<BillableRow[]> {
  const ids = checkScope(scope);
  const found = await executor
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.workspaceId, scope.workspaceId),
        inArray(projectTable.id, ids),
      ),
    );
  if (found.length !== ids.length) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  const billed = (
    column: typeof costEntryTable.id | typeof costEntryTable.reversesId,
  ) =>
    sql`exists (select 1 from ${billedCostTable} where ${billedCostTable.costEntryId} = ${column})`;
  const rows = await executor
    .select({
      id: costEntryTable.id,
      projectId: costEntryTable.projectId,
      projectName: projectTable.name,
      sourceType: costEntryTable.sourceType,
      userId: costEntryTable.userId,
      userName: userTable.name,
      seconds: costEntryTable.seconds,
      billRateMinor: costEntryTable.billRateMinor,
      billAmountMinor: costEntryTable.billAmountMinor,
      description: costEntryTable.description,
      entryDate: costEntryTable.entryDate,
    })
    .from(costEntryTable)
    .innerJoin(projectTable, eq(projectTable.id, costEntryTable.projectId))
    .leftJoin(userTable, eq(userTable.id, costEntryTable.userId))
    .where(
      and(
        eq(costEntryTable.workspaceId, scope.workspaceId),
        inArray(costEntryTable.projectId, ids),
        gte(costEntryTable.entryDate, scope.from),
        lte(costEntryTable.entryDate, scope.to),
        eq(costEntryTable.billable, true),
        sql`${costEntryTable.billAmountMinor} is not null`,
        sql`not ${billed(costEntryTable.id)}`,
        // A service job's hours are invoiced on the job, or covered by a
        // warranty, a contract or its fixed price: never a second time here.
        sql`(${costEntryTable.sourceType} <> 'time_entry' or ${costEntryTable.reversesId} is not null or not exists (select 1 from ${serviceJobTable} where ${serviceJobTable.taskId} = ${costEntryTable.taskId} and ${serviceJobTable.status} <> 'cancelled'))`,
        // A reversal of a row nobody billed cancels it out: neither shows.
        sql`(${costEntryTable.reversesId} is null or ${billed(costEntryTable.reversesId)})`,
        sql`not exists (select 1 from ${costEntryTable} as reversal where reversal.reverses_id = ${costEntryTable.id})`,
      ),
    )
    .orderBy(costEntryTable.entryDate, costEntryTable.id)
    .limit(MAX_ROWS + 1);
  if (rows.length > MAX_ROWS) {
    throw new HTTPException(422, {
      message: `More than ${MAX_ROWS} rows to bill: choose a shorter range or fewer projects`,
    });
  }
  return rows.map((row) => ({
    ...row,
    billAmountMinor: Number(row.billAmountMinor ?? 0),
  }));
}

type Priced = {
  currency: string;
  costCurrency: string;
  rate: string;
  invoiceDate: string;
  projects: (ProjectBilling & { invoiceLines: BillingLine[] })[];
};

async function priced(
  executor: Executor,
  scope: BillingScope & { locale: string },
): Promise<Priced> {
  const customer = await loadCustomer(
    executor,
    scope.workspaceId,
    scope.customerId,
  );
  const rows = await unbilledRows(executor, scope);
  const { currency: costCurrency } = await getCostingSettings(
    scope.workspaceId,
    executor,
  );
  const invoiceDate = await workspaceToday(scope.workspaceId, executor);
  const rate = await billingRate(executor, {
    workspaceId: scope.workspaceId,
    from: costCurrency,
    to: customer.currency,
    date: invoiceDate,
  });
  const projects = billingLines(
    rows,
    currencyDecimals(costCurrency),
    wordsFor(scope.locale),
  ).map((project) => ({
    ...project,
    invoiceLines: project.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: atRate(line.unitPrice, rate),
    })),
  }));
  return {
    currency: customer.currency,
    costCurrency,
    rate,
    invoiceDate,
    projects,
  };
}

const lineAmount = (line: BillingLine, decimals: number) =>
  roundDecimal(multiplyDecimal(line.quantity, line.unitPrice, 12), decimals);

/** What a run would bill, in the customer's currency, before tax. */
export async function billingPreview(scope: BillingScope & { locale: string }) {
  const run = await priced(db, scope);
  const decimals = currencyDecimals(run.currency);
  let total = "0";
  let rows = 0;
  const projects = run.projects.map((project) => {
    let sum = "0";
    const lines = project.invoiceLines.map((line, index) => {
      const amount = lineAmount(line, decimals);
      sum = addDecimal(sum, amount, decimals);
      return {
        kind: project.lines[index]?.kind ?? "time",
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amount,
      };
    });
    total = addDecimal(total, sum, decimals);
    rows += project.rowIds.length;
    return {
      id: project.projectId,
      name: project.projectName,
      lines,
      total: sum,
      rows: project.rowIds.length,
    };
  });
  return {
    currency: run.currency,
    invoiceDate: run.invoiceDate,
    projects,
    total,
    rows,
  };
}

/** Serialises runs of one workspace, so no row lands on two invoices. */
async function lockBilling(tx: Transaction, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`billing:${workspaceId}`}, 0))`,
  );
  return true;
}

/**
 * Drafts the invoices of a run and marks its rows billed. One invoice for
 * all the projects, or one per project; projects with nothing to bill make
 * none. 422 when there is nothing to bill at all.
 */
export async function runBilling(
  scope: BillingScope & {
    userId: string;
    locale: string;
    split: BillingSplit;
    idempotencyKey?: string | null;
  },
): Promise<{
  invoices: { id: string; number: string; projectIds: string[] }[];
}> {
  const { result } = await withSafePosting(
    {
      workspaceId: scope.workspaceId,
      userId: scope.userId,
      scope: "costing.billing_run",
      recordType: "customer",
      recordId: scope.customerId,
      idempotencyKey: scope.idempotencyKey ?? undefined,
      lock: (tx) => lockBilling(tx, scope.workspaceId),
    },
    async (_, context) => {
      const { tx } = context;
      const run = await priced(tx, scope);
      const groups =
        scope.split === "project"
          ? run.projects.map((project) => [project])
          : [run.projects];
      const invoices: { id: string; number: string; projectIds: string[] }[] =
        [];
      for (const group of groups) {
        const lines = group.flatMap((project) => project.invoiceLines);
        const rowIds = group.flatMap((project) => project.rowIds);
        if (rowIds.length === 0) continue;
        if (lines.length === 0) {
          throw new HTTPException(422, {
            message:
              "The billable rows of this range cancel each other out: there is nothing to bill",
          });
        }
        const invoice = await draftBillingInvoice(context, {
          workspaceId: scope.workspaceId,
          userId: scope.userId,
          customerId: scope.customerId,
          currency: run.currency,
          invoiceDate: run.invoiceDate,
          lines,
        });
        await tx.insert(billedCostTable).values(
          rowIds.map((costEntryId) => ({
            costEntryId,
            workspaceId: scope.workspaceId,
            invoiceId: invoice.id,
            createdBy: scope.userId,
          })),
        );
        invoices.push({
          ...invoice,
          projectIds: group.map((project) => project.projectId),
        });
      }
      if (invoices.length === 0) {
        throw new HTTPException(422, { message: "There is nothing to bill" });
      }
      return { invoices };
    },
  );
  return result;
}

/** A voided invoice no longer bills its rows; the next run bills them. */
export async function releaseBilledCosts(
  executor: Executor,
  invoiceId: string,
) {
  await executor
    .delete(billedCostTable)
    .where(eq(billedCostTable.invoiceId, invoiceId));
}
