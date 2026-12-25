import { HTTPException } from "hono/http-exception";
import { parseCsvRecords } from "../jira-import/csv";
import { z } from "../openapi";
import { decimalPoint } from "./decimal-comma";
import {
  type CellProblem,
  cellProblem,
  type ImportProblem,
  ImportRowError,
  importProblemFields,
  thrownProblem,
} from "./problems";
import { localYesNo, yesNoWordsOf } from "./yes-no";

// The generic record import: CSV in, rows checked, a dry-run report, then
// one commit. Every module import (items, work centers, gauges, failure
// modes) uses it, so they share one contract:
// - The header names columns by key or alias (case, spaces and dashes are
//   ignored); unknown columns are ignored and listed in the report.
// - The whole file is checked first. While any row has a problem nothing is
//   written, and the report lists every problem by row and column.
// - A dry run returns the same report and never writes.
// - Rows are capped (`maxRows`), duplicates by `rowKey` are refused, and the
//   export's formula guard (a leading apostrophe) is undone on read.
// - The commit runs once, with every row, inside the definition's own
//   transaction; it re-checks what can race (numbers, names).
// - Number columns (`decimal`) also take a decimal comma (decimal-comma.ts).
// - Yes/no columns (`yesNo`) also take the importing person's own words for
//   yes, no, true and false (yes-no.ts).

export type ImportColumn<Key extends string> = {
  key: Key;
  /** Other header spellings accepted for this column. */
  aliases?: readonly string[];
  required?: boolean;
  /** Yes or no: the importer's language's words arrive as "true"/"false". */
  yesNo?: boolean;
  /** A number: a decimal comma arrives as a point (decimal-comma.ts). */
  decimal?: boolean;
};

export type ImportAction = "create" | "update" | "skip";

export type CheckedRow<Row> = {
  line: number;
  action: ImportAction;
  value: Row;
};

export type RowCheck<Row> =
  | { ok: true; action: ImportAction; value: Row }
  | { ok: false; problems: CellProblem[] };

export type RecordImportDefinition<Key extends string, Row, Context> = {
  columns: readonly ImportColumn<Key>[];
  maxRows: number;
  /** Rows with the same key are refused as duplicates (null: no key). */
  rowKey?: (cells: Record<Key, string>) => string | null;
  /** Loads what every row check needs (lookups by code or name). */
  prepare: (workspaceId: string) => Promise<Context>;
  check: (
    cells: Record<Key, string>,
    context: Context,
    presentColumns: ReadonlySet<Key>,
    /** The row in the file; the header is row 1. */
    line: number,
  ) => Promise<RowCheck<Row>> | RowCheck<Row>;
  /** Writes every row in one transaction; returns what it wrote. */
  commit: (
    rows: CheckedRow<Row>[],
    context: Context,
  ) => Promise<{ created: number; updated: number }>;
};

export type RecordImportReport = {
  dryRun: boolean;
  committed: boolean;
  total: number;
  create: number;
  update: number;
  skip: number;
  created: number;
  updated: number;
  ignoredColumns: string[];
  problems: ImportProblem[];
};

export const recordImportBody = z
  .object({
    csv: z.string().openapi({
      description:
        "The CSV text (UTF-8, comma, semicolon or tab separated) with a header row.",
    }),
    dryRun: z.boolean().optional().openapi({
      description:
        "Check the file and report what would change, writing nothing.",
    }),
  })
  .openapi("RecordImportRequest");

export const recordImportReportSchema = z
  .object({
    dryRun: z.boolean(),
    committed: z
      .boolean()
      .openapi({ description: "Whether rows were written." }),
    total: z.number().int(),
    create: z
      .number()
      .int()
      .openapi({ description: "Rows that add a record." }),
    update: z
      .number()
      .int()
      .openapi({ description: "Rows that change a record." }),
    skip: z
      .number()
      .int()
      .openapi({ description: "Rows that match a record already." }),
    created: z.number().int(),
    updated: z.number().int(),
    ignoredColumns: z.array(z.string()),
    problems: z.array(
      z.object({ ...importProblemFields, column: z.string().nullable() }),
    ),
  })
  .openapi("RecordImportReport");

/** Most problems a report lists; the rest are summed in a last line. */
export const MAX_REPORTED_PROBLEMS = 200;

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^﻿/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function detectDelimiter(firstLine: string) {
  const counts = [",", ";", "\t"].map((delimiter) => ({
    delimiter,
    hits: firstLine.split(delimiter).length,
  }));
  counts.sort((a, b) => b.hits - a.hits);
  return counts[0]?.delimiter ?? ",";
}

export type ParsedTable<Key extends string> = {
  rows: {
    line: number;
    cells: Record<Key, string>;
    /** Number columns whose comma can't be read without guessing. */
    unclear?: Key[];
  }[];
  present: Set<Key>;
  ignoredColumns: string[];
  problems: ImportProblem[];
};

/** Reads the file into keyed cells; file-level problems end the read. */
export function parseImportTable<Key extends string>(
  text: string,
  columns: readonly ImportColumn<Key>[],
  maxRows: number,
): ParsedTable<Key> {
  const body = text.replace(/^﻿/, "");
  const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = detectDelimiter(firstLine);
  const records = parseCsvRecords(body, delimiter, maxRows + 2);
  const empty = {
    rows: [],
    present: new Set<Key>(),
    ignoredColumns: [],
  };
  if (!records) {
    return {
      ...empty,
      problems: [{ row: 1, ...cellProblem(null, "quote_open") }],
    };
  }
  const [header = [], ...data] = records;
  const lookup = new Map<string, Key>();
  for (const column of columns) {
    lookup.set(normalizeHeader(column.key), column.key);
    for (const alias of column.aliases ?? []) {
      lookup.set(normalizeHeader(alias), column.key);
    }
  }
  const keys = header.map((cell) => lookup.get(normalizeHeader(cell)) ?? null);
  const present = new Set(keys.filter((key): key is Key => key !== null));
  const ignoredColumns = header
    .filter((_, index) => keys[index] === null)
    .map((cell) => cell.trim())
    .filter(Boolean);
  const problems: ImportProblem[] = columns
    .filter((column) => column.required && !present.has(column.key))
    .map((column) => ({
      row: 1,
      ...cellProblem(column.key, "column_missing", { name: column.key }),
    }));
  if (problems.length > 0) {
    return { rows: [], present, ignoredColumns, problems };
  }
  const rows = data
    .map((cells, index) => ({ cells, line: index + 2 }))
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  if (rows.length === 0) {
    return {
      rows: [],
      present,
      ignoredColumns,
      problems: [{ row: 2, ...cellProblem(null, "no_rows") }],
    };
  }
  if (rows.length > maxRows) {
    return {
      rows: [],
      present,
      ignoredColumns,
      problems: [
        {
          row: maxRows + 2,
          ...cellProblem(null, "too_many_rows", { max: maxRows }),
        },
      ],
    };
  }
  return {
    rows: rows.map(({ cells, line }) => {
      const keyed = Object.fromEntries(
        columns.map((column) => [column.key, ""]),
      ) as Record<Key, string>;
      keys.forEach((key, index) => {
        if (!key) return;
        // Undo the export's formula guard (a leading apostrophe).
        keyed[key] = (cells[index] ?? "").trim().replace(/^'(?=[=+\-@])/, "");
      });
      const unclear: Key[] = [];
      for (const { key, decimal } of columns) {
        if (!decimal) continue;
        const value = decimalPoint(keyed[key], delimiter === ";");
        if (value === null) unclear.push(key);
        else keyed[key] = value;
      }
      return { line, cells: keyed, ...(unclear.length > 0 && { unclear }) };
    }),
    present,
    ignoredColumns,
    problems: [],
  };
}

function capped(problems: ImportProblem[]): ImportProblem[] {
  if (problems.length <= MAX_REPORTED_PROBLEMS) return problems;
  const shown = problems.slice(0, MAX_REPORTED_PROBLEMS);
  shown.push({
    row: 0,
    ...cellProblem(null, "more_problems", {
      count: problems.length - MAX_REPORTED_PROBLEMS,
    }),
  });
  return shown;
}

/** Turns the importer's own words in yes/no columns into "true"/"false". */
async function readLocalYesNo<Key extends string>(
  rows: ParsedTable<Key>["rows"],
  columns: readonly ImportColumn<Key>[],
  userId?: string | null,
) {
  const keys = columns.filter((column) => column.yesNo).map(({ key }) => key);
  if (keys.length === 0) return;
  // Loaded here: the rest of the import engine needs no database module.
  const { importerLocale } = await import("./importer-locale");
  const words = yesNoWordsOf(await importerLocale(userId));
  if (!words) return;
  for (const { cells } of rows) {
    for (const key of keys) {
      const value = localYesNo(cells[key] ?? "", words);
      if (value) cells[key] = value;
    }
  }
}

/** Checks the whole file, then commits it unless dry-run or any problem. */
export async function runRecordImport<Key extends string, Row, Context>(
  definition: RecordImportDefinition<Key, Row, Context>,
  input: {
    workspaceId: string;
    csv: string;
    dryRun?: boolean;
    /** The importing person; else the request's caller. */
    userId?: string | null;
  },
): Promise<RecordImportReport> {
  const dryRun = input.dryRun ?? false;
  const table = parseImportTable(
    input.csv,
    definition.columns,
    definition.maxRows,
  );
  const report: RecordImportReport = {
    dryRun,
    committed: false,
    total: table.rows.length,
    create: 0,
    update: 0,
    skip: 0,
    created: 0,
    updated: 0,
    ignoredColumns: table.ignoredColumns,
    problems: [...table.problems],
  };
  if (report.problems.length > 0) {
    report.problems = capped(report.problems);
    return report;
  }
  await readLocalYesNo(table.rows, definition.columns, input.userId);
  const context = await definition.prepare(input.workspaceId);
  const checked: CheckedRow<Row>[] = [];
  const seen = new Map<string, number>();
  for (const { line, cells, unclear = [] } of table.rows) {
    for (const column of unclear) {
      report.problems.push({ row: line, ...cellProblem(column, "not_number") });
    }
    const key = definition.rowKey?.(cells)?.toLowerCase() ?? null;
    if (key) {
      const earlier = seen.get(key);
      if (earlier) {
        report.problems.push({
          row: line,
          ...cellProblem(null, "row_repeated", { other: earlier }),
        });
        continue;
      }
      seen.set(key, line);
    }
    try {
      const result = await definition.check(
        cells,
        context,
        table.present,
        line,
      );
      if (!result.ok) {
        for (const problem of result.problems) {
          // Said above already.
          if (unclear.some((column) => column === problem.column)) continue;
          report.problems.push({ row: line, ...problem });
        }
        continue;
      }
      checked.push({ line, action: result.action, value: result.value });
      report[result.action] += 1;
    } catch (error) {
      report.problems.push({ row: line, ...thrownProblem(null, error) });
    }
  }
  if (report.problems.length > 0 || dryRun) {
    report.problems = capped(report.problems);
    return report;
  }
  try {
    const written = await definition.commit(
      checked.filter((row) => row.action !== "skip"),
      context,
    );
    report.created = written.created;
    report.updated = written.updated;
    report.committed = true;
  } catch (error) {
    if (error instanceof HTTPException && error.status < 500) {
      report.problems.push(
        error instanceof ImportRowError
          ? { row: error.row, ...thrownProblem(null, error.reason) }
          : { row: 0, ...thrownProblem(null, error) },
      );
      return report;
    }
    throw error;
  }
  return report;
}
