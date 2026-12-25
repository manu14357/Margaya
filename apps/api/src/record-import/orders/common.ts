import { compareDecimal, isDecimalString } from "@margaya/apps";
import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { itemTable, siteTable, unitTable } from "../../database/schema";
import { stockItemLabel } from "../../inventory/catalog";
import { isCalendarDay } from "../../lot/rules";
import { z } from "../../openapi";
import { cleanCurrency } from "../../supplier/clean";
import { type PostingContext, withSafePosting } from "../../utils/posting";
import {
  createMissingField,
  type MissingKind,
  type MissingLookup,
  type MissingLookups,
  missingLookupsSchema,
} from "../missing";
import {
  type CellProblem,
  CodedError,
  cellProblem,
  type ImportCode,
  type ImportProblem,
  ImportRowError,
  type ImportValues,
  thrownProblem,
} from "../problems";
import {
  type RecordImportDefinition,
  type RecordImportReport,
  recordImportBody,
  recordImportReportSchema,
  runRecordImport,
} from "../service";
import { importedSources, rememberSources, sourceToken } from "../source";

// What the open order imports (sales, purchase and work orders) share. A
// file has a row per order line; rows with the same `order` (the number in
// the other system) are one order, and the order's own columns are read
// from its first row: later rows leave them blank or say the same. Each
// order is written by its module's own create function, as a draft. An
// order number imported before is skipped, so a file imports again safely.
// The check (dry run) runs those create functions too, in a transaction
// that is rolled back, so it finds what they would refuse.

export const token = (raw: string) =>
  raw.replace(/\s+/g, " ").trim().toLowerCase();

/** Rows of the open order imports, at most, and the file's size. */
export const MAX_ORDER_IMPORT_ROWS = 2_000;
export const MAX_WORK_ORDER_IMPORT_ROWS = 500;
export const MAX_ORDER_IMPORT_BYTES = 2_000_000;
/** Orders listed in a report; the counts cover the rest. */
const MAX_LISTED_ORDERS = 200;

export const orderImportBody = recordImportBody
  .extend({
    csv: z.string().max(MAX_ORDER_IMPORT_BYTES),
    createMissing: createMissingField,
  })
  .openapi("OrderImportRequest");

export const orderImportReportSchema = recordImportReportSchema
  .extend({
    orderCounts: z
      .object({ create: z.number().int(), skip: z.number().int() })
      .openapi({
        description:
          "Orders the file adds, and orders imported before that are skipped.",
      }),
    orders: z
      .array(
        z.object({
          row: z.number().int().openapi({ description: "Its first row." }),
          source: z
            .string()
            .openapi({ description: "Its number in the other system." }),
          number: z.string().nullable().openapi({
            description:
              "Its number here: the one it gets (after a check without problems), or the one an earlier import gave it.",
          }),
          lines: z.number().int(),
          action: z.enum(["create", "skip"]),
        }),
      )
      .openapi({ description: `The first ${MAX_LISTED_ORDERS} orders.` }),
    missing: missingLookupsSchema,
  })
  .openapi("OrderImportReport");

export type OrderImportReport = RecordImportReport & {
  orderCounts: { create: number; skip: number };
  orders: {
    row: number;
    source: string;
    number: string | null;
    lines: number;
    action: "create" | "skip";
  }[];
  missing: MissingLookup[];
};

/** One order of the file: its first row, and the lines that were good. */
export type OrderGroup<Header, Line> = {
  source: string;
  row: number;
  first: Record<string, string>;
  /** Null when the first row's order columns had a problem. */
  header: Header | null;
  /** The record an earlier import made from this number. */
  existing: { recordId: string; number: string } | null;
  lines: { row: number; value: Line }[];
  /** The number it got, or would get. */
  number: string | null;
};

export type OrderContext<Header, Line, Lookups> = {
  workspaceId: string;
  lookups: Lookups;
  existing: Map<string, { recordId: string; number: string }>;
  groups: Map<string, OrderGroup<Header, Line>>;
};

/** Collects a row's problems. */
export function problemList() {
  const problems: CellProblem[] = [];
  const fail = (
    column: string | null,
    code: ImportCode,
    values?: ImportValues,
  ) => problems.push(cellProblem(column, code, values));
  const attempt = <Value>(
    column: string,
    run: () => Value,
  ): Value | undefined => {
    try {
      return run();
    } catch (error) {
      problems.push(thrownProblem(column, error));
      return undefined;
    }
  };
  return { problems, fail, attempt };
}

export type Fail = ReturnType<typeof problemList>["fail"];
export type Attempt = ReturnType<typeof problemList>["attempt"];
/** What a row of an order import holds after its check. */
export type OrderRowValue<Line> = { source: string; line: Line | null };

export function readDate(
  cells: Record<string, string>,
  column: string,
  fail: Fail,
): string | null {
  const value = cells[column]?.trim() ?? "";
  if (!value) return null;
  if (!isCalendarDay(value)) {
    fail(column, "not_date");
    return null;
  }
  return value;
}

/** A decimal above zero, as typed; its precision is checked on writing. */
export function readQuantity(
  cells: Record<string, string>,
  column: string,
  fail: Fail,
): string | null {
  const value = cells[column]?.trim() ?? "";
  if (!value) {
    fail(column, "required");
    return null;
  }
  if (!isDecimalString(value)) {
    fail(column, "not_number");
    return null;
  }
  if (compareDecimal(value, "0") <= 0) {
    fail(column, "positive_number");
    return null;
  }
  return value;
}

/** A decimal of zero or more, or null when blank. */
export function readAmount(
  cells: Record<string, string>,
  column: string,
  fail: Fail,
): string | null {
  const value = cells[column]?.trim() ?? "";
  if (!value) return null;
  if (!isDecimalString(value) || value.startsWith("-")) {
    fail(column, "zero_or_more");
    return null;
  }
  return value;
}

export function readCurrency(
  cells: Record<string, string>,
  column: string,
  attempt: Attempt,
): string | undefined {
  const value = cells[column]?.trim() ?? "";
  if (!value) return undefined;
  return attempt(column, () => cleanCurrency(value, column));
}

export function readText(
  cells: Record<string, string>,
  column: string,
  max: number,
  fail: Fail,
): string | null {
  const value = cells[column]?.trim() ?? "";
  if (value.length > max) {
    fail(column, "too_long", { max });
    return null;
  }
  return value || null;
}

/** A name or number to a record; null for a name two records share. */
export function lookupIndex<Value>() {
  const map = new Map<string, Value | null>();
  return {
    add(key: string | null | undefined, value: Value) {
      if (!key) return;
      const at = token(key);
      map.set(at, map.has(at) ? null : value);
    },
    /** Undefined when nothing has the name, null when several do. */
    get(key: string): Value | null | undefined {
      return map.get(token(key));
    },
  };
}

export type ItemRef = {
  id: string;
  name: string;
  label: string;
  /** The unit the item is kept in. */
  unit: { id: string; code: string };
};
export type ItemFinder = (
  raw: string,
  column: string,
  fail: Fail,
) => ItemRef | null;

/** Items by "number revision", and by number for the current revision. */
export async function loadItemIndex(workspaceId: string): Promise<ItemFinder> {
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      kind: itemTable.kind,
      current: itemTable.isCurrentRevision,
      unitId: unitTable.id,
      unitCode: unitTable.code,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(eq(itemTable.workspaceId, workspaceId));
  const byLabel = new Map<string, ItemRef[]>();
  const byNumber = new Map<string, ItemRef[]>();
  for (const item of rows) {
    const ref = {
      id: item.id,
      name: item.name,
      label: stockItemLabel(item),
      unit: { id: item.unitId, code: item.unitCode },
    };
    if (item.revision) {
      byLabel.set(token(ref.label), [
        ...(byLabel.get(token(ref.label)) ?? []),
        ref,
      ]);
    }
    if (item.current) {
      byNumber.set(token(item.number), [
        ...(byNumber.get(token(item.number)) ?? []),
        ref,
      ]);
    }
  }
  /** The item a cell names; a problem when none or several fit. */
  return (raw, column, fail) => {
    const found = byLabel.get(token(raw)) ?? byNumber.get(token(raw)) ?? [];
    if (found.length === 1 && found[0]) return found[0];
    if (found.length === 0) fail(column, "item_number_unknown", { value: raw });
    else fail(column, "item_ambiguous", { number: raw });
    return null;
  };
}

/** Live sites by code and by name. */
export async function loadSiteIndex(workspaceId: string) {
  const rows = await db
    .select({ id: siteTable.id, code: siteTable.code, name: siteTable.name })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    );
  const index = lookupIndex<string>();
  for (const site of rows) {
    index.add(site.code, site.id);
    if (token(site.name) !== token(site.code)) index.add(site.name, site.id);
  }
  return index;
}

/** Units by code. */
export async function loadUnitIndex(workspaceId: string) {
  const rows = await db
    .select({ id: unitTable.id, code: unitTable.code })
    .from(unitTable)
    .where(eq(unitTable.workspaceId, workspaceId));
  return new Map(rows.map((unit) => [token(unit.code), unit.id]));
}

/** The record a name or number cell names, or a problem. */
export function findNamed<Value>(
  index: ReturnType<typeof lookupIndex<Value>>,
  raw: string,
  column: string,
  fail: Fail,
): Value | null {
  const found = index.get(raw);
  if (found === undefined) fail(column, "not_found", { value: raw });
  else if (found === null) fail(column, "name_ambiguous", { value: raw });
  return found ?? null;
}

/**
 * The record a name cell names. A name nobody has is noted as missing: the
 * answer is its key when the import makes it, else the row's problem.
 */
export function findOrMissing(
  index: ReturnType<typeof lookupIndex<string>>,
  raw: string,
  column: string,
  fail: Fail,
  missing: MissingLookups,
  kind: MissingKind,
): { id: string } | { newKey: string } | null {
  const found = index.get(raw);
  if (found) return { id: found };
  if (found === null) {
    fail(column, "name_ambiguous", { value: raw });
    return null;
  }
  const problem = missing.note(kind, raw, column);
  if (problem) {
    fail(column, problem.code as "not_found", problem.values);
    return null;
  }
  return { newKey: missing.key(kind, raw) };
}

/**
 * Reads one row into its order: the first row of an order reads the order's
 * own columns, later rows must agree with it. Rows of an order imported
 * before are skipped as they are.
 */
export function checkOrderRow<Header, Line, Lookups>(input: {
  cells: Record<string, string>;
  context: OrderContext<Header, Line, Lookups>;
  /** The order's own columns, read from its first row only. */
  headerColumns: readonly string[];
  readHeader: (fail: Fail, attempt: Attempt) => Header | null;
  readLine: (
    fail: Fail,
    attempt: Attempt,
    header: Header | null,
  ) => Line | null;
  row: number;
}):
  | { ok: true; action: "create" | "skip"; value: OrderRowValue<Line> }
  | { ok: false; problems: CellProblem[] } {
  const { cells, context } = input;
  const { problems, fail, attempt } = problemList();
  const source = cells.order?.trim() ?? "";
  if (!source) {
    fail("order", "required");
    return { ok: false, problems };
  }
  if (source.length > 100) {
    fail("order", "too_long", { max: 100 });
    return { ok: false, problems };
  }
  const key = sourceToken(source);
  let group = context.groups.get(key);
  if (!group) {
    const existing = context.existing.get(key) ?? null;
    group = {
      source,
      row: input.row,
      first: cells,
      header: null,
      existing,
      lines: [],
      number: existing?.number ?? null,
    };
    context.groups.set(key, group);
    if (existing) {
      return { ok: true, action: "skip", value: { source, line: null } };
    }
    group.header = input.readHeader(fail, attempt);
    // A header that failed is reported once, on the order's first row.
    if (problems.length > 0) group.header = null;
  } else {
    if (group.existing) {
      return { ok: true, action: "skip", value: { source, line: null } };
    }
    for (const column of input.headerColumns) {
      const value = cells[column]?.trim() ?? "";
      if (!value || token(value) === token(group.first[column] ?? "")) continue;
      fail(column, "order_rows_disagree", { order: source });
    }
  }
  const line = input.readLine(fail, attempt, group.header);
  if (problems.length > 0 || !line || !group.header) {
    return { ok: false, problems };
  }
  group.lines.push({ row: input.row, value: line });
  return { ok: true, action: "create", value: { source, line } };
}

/** The orders a file makes, in the order of their first rows. */
export function groupsToWrite<Header, Line>(
  groups: Map<string, OrderGroup<Header, Line>>,
): (OrderGroup<Header, Line> & { header: Header })[] {
  return [...groups.values()]
    .filter(
      (group): group is OrderGroup<Header, Line> & { header: Header } =>
        !group.existing && group.header !== null && group.lines.length > 0,
    )
    .sort((a, b) => a.row - b.row);
}

/** Thrown to roll a check's trial write back, carrying what it found. */
class TrialEnd extends Error {
  constructor(readonly problems: ImportProblem[]) {
    super("trial");
  }
}

const refusal = (
  row: number,
  order: string,
  error: HTTPException,
): ImportProblem => ({
  row,
  ...cellProblem(null, "order_refused", {
    order,
    reason: error.message || "This order can't be written",
  }),
});

/**
 * Writes every order with its module's create function, in one transaction,
 * and remembers the number each came from. `trial` runs the same writes,
 * each in its own savepoint so every refused order is found, and rolls them
 * all back: the numbers the orders would get stay on the groups.
 */
export async function writeOrders<Header, Line>(input: {
  workspaceId: string;
  userId: string;
  scope: string;
  recordType: string;
  groups: (OrderGroup<Header, Line> & { header: Header })[];
  create: (
    context: PostingContext,
    group: OrderGroup<Header, Line> & { header: Header },
  ) => Promise<{ id: string; number: string }>;
  alive: (ids: string[]) => Promise<Map<string, string>>;
  trial: boolean;
  /** Runs first in the same transaction: makes the missing names. */
  before?: (context: PostingContext) => Promise<void>;
}): Promise<{ created: number; problems: ImportProblem[] }> {
  const { workspaceId, userId, groups } = input;
  if (groups.length === 0) return { created: 0, problems: [] };
  try {
    await withSafePosting(
      {
        workspaceId,
        userId,
        scope: input.scope,
        recordType: input.recordType,
        recordId: "new",
        lock: async () => true,
      },
      async (_, context) => {
        const problems: ImportProblem[] = [];
        const made: { sourceKey: string; recordId: string }[] = [];
        await input.before?.(context);
        for (const group of groups) {
          try {
            const order = input.trial
              ? await context.tx.transaction((savepoint) =>
                  input.create({ ...context, tx: savepoint }, group),
                )
              : await input.create(context, group);
            group.number = order.number;
            made.push({ sourceKey: group.source, recordId: order.id });
          } catch (error) {
            if (!(error instanceof HTTPException) || error.status >= 500) {
              throw error;
            }
            if (!input.trial) {
              throw new ImportRowError(
                group.row,
                new CodedError(
                  "order_refused",
                  { order: group.source, reason: error.message },
                  undefined,
                  error.status === 409 ? 409 : 422,
                ),
              );
            }
            group.number = null;
            problems.push(refusal(group.row, group.source, error));
          }
        }
        if (input.trial) throw new TrialEnd(problems);
        await rememberSources(context.tx, {
          workspaceId,
          recordType: input.recordType,
          userId,
          made,
          alive: input.alive,
        });
        return made.length;
      },
    );
  } catch (error) {
    if (error instanceof TrialEnd) {
      return { created: 0, problems: error.problems };
    }
    throw error;
  }
  return { created: groups.length, problems: [] };
}

/** Earlier imports of the file's order numbers that still have their record. */
export function loadExisting(input: {
  workspaceId: string;
  recordType: string;
  keys: string[];
  alive: (ids: string[]) => Promise<Map<string, string>>;
}) {
  return importedSources(input);
}

/** The report with orders counted and listed. */
export function orderReport<Header, Line>(
  report: RecordImportReport,
  groups: Map<string, OrderGroup<Header, Line>> | null,
  extra: { problems?: ImportProblem[]; missing?: MissingLookup[] } = {},
): OrderImportReport {
  const all = groups ? [...groups.values()].sort((a, b) => a.row - b.row) : [];
  const problems = [...report.problems, ...(extra.problems ?? [])];
  const orders = all.map((group) => ({
    row: group.row,
    source: group.source,
    // A number a check would give is only a promise while nothing failed.
    number: group.existing || problems.length === 0 ? group.number : null,
    lines: group.existing ? 0 : group.lines.length,
    action: group.existing ? ("skip" as const) : ("create" as const),
  }));
  return {
    ...report,
    problems,
    orderCounts: {
      create: orders.filter((order) => order.action === "create").length,
      skip: orders.filter((order) => order.action === "skip").length,
    },
    orders: orders.slice(0, MAX_LISTED_ORDERS),
    missing: extra.missing ?? [],
  };
}

/** The order numbers a file names, for loading earlier imports. */
export function sourceKeys(rows: { cells: Record<string, string> }[]) {
  return [
    ...new Set(
      rows.map(({ cells }) => cells.order?.trim() ?? "").filter(Boolean),
    ),
  ];
}

/** Runs the import; a clean check also tries the writes, then rolls back. */
export async function finishOrderImport<
  Column extends string,
  Header,
  Line,
  Lookups,
>(
  definition: RecordImportDefinition<
    Column,
    OrderRowValue<Line>,
    OrderContext<Header, Line, Lookups>
  >,
  input: { workspaceId: string; userId: string; csv: string; dryRun?: boolean },
  context: () => OrderContext<Header, Line, Lookups> | null,
  write: (
    trial: boolean,
  ) => Promise<{ created: number; problems: ImportProblem[] }>,
  missing?: () => MissingLookup[],
): Promise<OrderImportReport> {
  const report = await runRecordImport(definition, input);
  const groups = context()?.groups ?? null;
  const names = missing?.() ?? [];
  if (report.dryRun && report.problems.length === 0 && groups) {
    const trial = await write(true);
    return orderReport(report, groups, {
      problems: trial.problems,
      missing: names,
    });
  }
  return orderReport(report, groups, { missing: names });
}
