import { createId } from "@paralleldrive/cuid2";
import { and, asc, desc, eq, gte, lte, notInArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type CostAccountCodes,
  costEntryTable,
  costExportTable,
  projectTable,
  taskTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { withUnreadTasks } from "../project/visibility";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { currencyDecimals, daysInclusive, toMajor } from "./money";
import {
  getAccountCodes,
  getCostingSettings,
  saveCostingSettings,
} from "./settings";

// The cost export: one generic CSV of the append-only ledger for a date
// range, as detail lines or a journal summary per day and kind. Margaya
// keeps no general ledger; the file is what the accounting system imports.
// Labour is costing rate x hours (absorbed cost), not wages paid. Before the
// file is returned the detail and summary totals must tie out exactly (one
// rule everywhere: integer minor units, no tolerance). Each line carries the
// account code the workspace maps its kind to, in the last column, so files
// read by column position before keep working.

export const MAX_EXPORT_DAYS = 366 * 2;

type DetailRow = {
  id: string;
  entryDate: string;
  projectSlug: string;
  projectName: string;
  taskNumber: number | null;
  taskTitle: string | null;
  kind: string;
  sourceType: string;
  sourceId: string;
  person: string | null;
  seconds: number | null;
  rateMinor: number | null;
  amountMinor: number;
  billable: boolean;
  billAmountMinor: number | null;
  reversesId: string | null;
  description: string | null;
};

/** Sum per day and kind, in date order. */
export function summarize(rows: readonly DetailRow[]) {
  const groups = new Map<
    string,
    {
      entryDate: string;
      kind: string;
      amountMinor: number;
      entries: number;
      seconds: number;
    }
  >();
  for (const row of rows) {
    const key = `${row.entryDate}|${row.kind}`;
    const group = groups.get(key) ?? {
      entryDate: row.entryDate,
      kind: row.kind,
      amountMinor: 0,
      entries: 0,
      seconds: 0,
    };
    group.amountMinor += row.amountMinor;
    group.seconds += row.seconds ?? 0;
    group.entries += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) =>
    a.entryDate === b.entryDate
      ? a.kind.localeCompare(b.kind)
      : a.entryDate.localeCompare(b.entryDate),
  );
}

/** Throws unless the detail and the summary carry the same totals. */
export function assertTiesOut(
  rows: readonly DetailRow[],
  summary: ReturnType<typeof summarize>,
) {
  const detailTotal = rows.reduce((sum, row) => sum + row.amountMinor, 0);
  const summaryTotal = summary.reduce(
    (sum, group) => sum + group.amountMinor,
    0,
  );
  const detailCount = rows.length;
  const summaryCount = summary.reduce((sum, group) => sum + group.entries, 0);
  if (detailTotal !== summaryTotal || detailCount !== summaryCount) {
    throw new HTTPException(500, {
      message: "The export's totals don't tie out, so nothing was exported",
    });
  }
  return detailTotal;
}

function hours(seconds: number | null): number | null {
  return seconds === null ? null : Math.round((seconds / 3600) * 10000) / 10000;
}

/** The kind's account code, or empty when the workspace mapped none. */
const accountOf = (codes: CostAccountCodes, kind: string) =>
  codes[kind as keyof CostAccountCodes] ?? null;

export function detailCsv(
  rows: readonly DetailRow[],
  currency: string,
  withRates: boolean,
  accountCodes: CostAccountCodes = {},
): string {
  const decimals = currencyDecimals(currency);
  const money = (minor: number | null) =>
    minor === null ? null : toMajor(minor, decimals);
  let out = CSV_BOM;
  out += csvLine([
    "entry_id",
    "date",
    "project_key",
    "project",
    "task_key",
    "task",
    "kind",
    "source",
    "source_id",
    "person",
    "hours",
    "rate_per_hour",
    "amount",
    "amount_minor",
    "currency",
    "billable",
    "bill_amount",
    "reverses_entry_id",
    "description",
    "account_code",
  ]);
  for (const row of rows) {
    out += csvLine([
      row.id,
      row.entryDate,
      row.projectSlug,
      row.projectName,
      row.taskNumber === null ? null : `${row.projectSlug}-${row.taskNumber}`,
      row.taskTitle,
      row.kind,
      row.sourceType,
      row.sourceId,
      row.person,
      // A person's rate reveals pay: only for callers with cost_rate:read.
      // A row's hours beside its amount give the rate away too.
      withRates ? hours(row.seconds) : null,
      withRates ? money(row.rateMinor) : null,
      money(row.amountMinor),
      row.amountMinor,
      currency,
      row.billable,
      money(row.billAmountMinor),
      row.reversesId,
      row.description,
      accountOf(accountCodes, row.kind),
    ]);
  }
  return out;
}

export function summaryCsv(
  summary: ReturnType<typeof summarize>,
  currency: string,
  accountCodes: CostAccountCodes = {},
): string {
  const decimals = currencyDecimals(currency);
  let out = CSV_BOM;
  out += csvLine([
    "date",
    "kind",
    "entries",
    "hours",
    "amount",
    "amount_minor",
    "currency",
    "account_code",
  ]);
  for (const group of summary) {
    out += csvLine([
      group.entryDate,
      group.kind,
      group.entries,
      hours(group.seconds),
      toMajor(group.amountMinor, decimals),
      group.amountMinor,
      currency,
      accountOf(accountCodes, group.kind),
    ]);
  }
  return out;
}

async function loadDetail(
  workspaceId: string,
  from: string,
  to: string,
  excludedProjectIds: readonly string[],
  hiddenProjectIds: readonly string[],
): Promise<DetailRow[]> {
  const hidden = new Set(await withUnreadTasks(hiddenProjectIds));
  const rows = await db
    .select({
      id: costEntryTable.id,
      entryDate: costEntryTable.entryDate,
      projectSlug: projectTable.slug,
      projectName: projectTable.name,
      taskNumber: taskTable.number,
      taskTitle: taskTable.title,
      taskProjectId: taskTable.projectId,
      kind: costEntryTable.kind,
      sourceType: costEntryTable.sourceType,
      sourceId: costEntryTable.sourceId,
      person: userTable.name,
      seconds: costEntryTable.seconds,
      rateMinor: costEntryTable.rateMinor,
      amountMinor: costEntryTable.amountMinor,
      billable: costEntryTable.billable,
      billAmountMinor: costEntryTable.billAmountMinor,
      reversesId: costEntryTable.reversesId,
      description: costEntryTable.description,
    })
    .from(costEntryTable)
    .innerJoin(projectTable, eq(projectTable.id, costEntryTable.projectId))
    .leftJoin(taskTable, eq(taskTable.id, costEntryTable.taskId))
    .leftJoin(userTable, eq(userTable.id, costEntryTable.userId))
    .where(
      and(
        eq(costEntryTable.workspaceId, workspaceId),
        gte(costEntryTable.entryDate, from),
        lte(costEntryTable.entryDate, to),
        excludedProjectIds.length
          ? notInArray(costEntryTable.projectId, [...excludedProjectIds])
          : undefined,
      ),
    )
    .orderBy(
      asc(costEntryTable.entryDate),
      asc(costEntryTable.createdAt),
      asc(costEntryTable.id),
    );
  return rows.map(({ taskProjectId, ...row }) => {
    // The row stays (the cost fell in its project), but a task since moved
    // to a project the caller can't see loses its key and title.
    const taskHidden = taskProjectId !== null && hidden.has(taskProjectId);
    return {
      ...row,
      taskNumber: taskHidden ? null : row.taskNumber,
      taskTitle: taskHidden ? null : row.taskTitle,
      amountMinor: Number(row.amountMinor),
      billAmountMinor:
        row.billAmountMinor === null ? null : Number(row.billAmountMinor),
    };
  });
}

export async function runCostExport(input: {
  workspaceId: string;
  userId: string;
  from: string;
  to: string;
  format: "detail" | "summary";
  withRates: boolean;
  excludedProjectIds: readonly string[];
  hiddenProjectIds: readonly string[];
  advanceLock: boolean;
}) {
  if (input.to < input.from) {
    throw new HTTPException(400, { message: "to: Must be on or after from" });
  }
  if (daysInclusive(input.from, input.to) > MAX_EXPORT_DAYS) {
    throw new HTTPException(400, {
      message: "The range is longer than two years",
    });
  }
  const { currency } = await getCostingSettings(input.workspaceId);
  const rows = await loadDetail(
    input.workspaceId,
    input.from,
    input.to,
    input.excludedProjectIds,
    input.hiddenProjectIds,
  );
  const summary = summarize(rows);
  const total = assertTiesOut(rows, summary);

  let lockedThrough: string | null = null;
  if (input.advanceLock) {
    const { lockDate } = await getCostingSettings(input.workspaceId);
    if (lockDate === null || lockDate < input.to) {
      await saveCostingSettings({
        workspaceId: input.workspaceId,
        userId: input.userId,
        lockDate: input.to,
      });
      lockedThrough = input.to;
    }
  }

  const id = createId();
  await db.insert(costExportTable).values({
    id,
    workspaceId: input.workspaceId,
    fromDate: input.from,
    toDate: input.to,
    format: input.format,
    rowCount: input.format === "detail" ? rows.length : summary.length,
    totalMinor: total,
    lockedThrough,
    createdBy: input.userId,
  });
  // The range and format for the audit log; never the totals.
  await publishEvent("costing.exported", {
    workspaceId: input.workspaceId,
    exportId: id,
    userId: input.userId,
    format: input.format,
    from: input.from,
    to: input.to,
    lockedThrough,
  });

  const accountCodes = await getAccountCodes(input.workspaceId);
  const body =
    input.format === "detail"
      ? detailCsv(rows, currency, input.withRates, accountCodes)
      : summaryCsv(summary, currency, accountCodes);
  return {
    body,
    filename: `costs-${input.from}-to-${input.to}-${input.format}.csv`,
  };
}

export async function listExports(workspaceId: string) {
  const rows = await db
    .select({
      id: costExportTable.id,
      fromDate: costExportTable.fromDate,
      toDate: costExportTable.toDate,
      format: costExportTable.format,
      rowCount: costExportTable.rowCount,
      totalMinor: costExportTable.totalMinor,
      lockedThrough: costExportTable.lockedThrough,
      createdBy: costExportTable.createdBy,
      createdByName: userTable.name,
      createdAt: costExportTable.createdAt,
    })
    .from(costExportTable)
    .leftJoin(userTable, eq(userTable.id, costExportTable.createdBy))
    .where(eq(costExportTable.workspaceId, workspaceId))
    .orderBy(desc(costExportTable.createdAt))
    .limit(100);
  return rows.map((row) => ({ ...row, totalMinor: Number(row.totalMinor) }));
}
