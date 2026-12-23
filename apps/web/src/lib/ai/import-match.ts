import type { AppKey } from "@margaya/apps";
import type {
  ImportKind,
  ImportMatch,
  ImportSourceColumn,
} from "@/fetchers/ai/people";
import {
  type CsvTable,
  isBlankRecord,
  readCsv,
} from "@/lib/task-import/csv-parse";

// The browser's half of matching an import file: what is sent (header names
// and a few cells, never the file), and the file written again in the
// import's own words. Pure functions.

const MAX_COLUMNS = 100;
const MAX_SAMPLES = 5;
const MAX_VALUES = 40;

/** The apps a file belongs to; assets belong to every workspace. */
export const IMPORT_APPS: Record<ImportKind, readonly AppKey[]> = {
  items: ["items"],
  assets: [],
  work_centers: ["maintenance"],
  failure_modes: ["maintenance"],
  gauges: ["quality"],
  suppliers: ["purchasing"],
  supplier_items: ["purchasing"],
  customers: ["sales", "service"],
  service_units: ["service"],
  people: ["people"],
  skills: ["people"],
  opening_stock: ["inventory"],
  stock_count: ["inventory"],
  demand_forecast: ["planning"],
};

/** The file as a table, or null when it can't be read as one. */
export function readImportFile(csv: string): CsvTable | null {
  const read = readCsv(csv);
  return read.ok && read.table.headers.length <= MAX_COLUMNS
    ? read.table
    : null;
}

export function sourceColumns(table: CsvTable): ImportSourceColumn[] {
  return table.headers.map((header, index) => {
    const values = new Set<string>();
    for (const row of table.rows) {
      const cell = row[index]?.trim();
      if (cell) values.add(cell);
      if (values.size > MAX_VALUES) break;
    }
    const all = [...values];
    return {
      header: header.slice(0, 200),
      samples: all.slice(0, MAX_SAMPLES).map((cell) => cell.slice(0, 200)),
      // Many or long values are no fixed choices.
      values:
        all.length <= MAX_VALUES && all.every((cell) => cell.length <= 100)
          ? all
          : [],
    };
  });
}

/** Which import column each file column is, and each word's choice. */
export type ImportMapping = {
  /** By file column; null: not imported. */
  columns: (string | null)[];
  /** By import column, then by the file's word. */
  values: Record<string, Record<string, string>>;
};

export function mappingOf(match: ImportMatch): ImportMapping {
  const values: ImportMapping["values"] = {};
  for (const { target, from, to } of match.values) {
    if (to === null) continue;
    values[target] = { ...values[target], [from]: to };
  }
  return { columns: match.columns.map((one) => one.target), values };
}

/** Gives a file column a target and takes it from the one that had it. */
export function setTarget(
  mapping: ImportMapping,
  index: number,
  target: string | null,
): ImportMapping {
  return {
    ...mapping,
    columns: mapping.columns.map((one, at) =>
      at === index ? target : one === target ? null : one,
    ),
  };
}

const quoted = (cell: string) =>
  /[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;

/**
 * The file again, comma separated, with the import's column names and
 * choices. Columns that are not imported are left out. Blank lines stay, so
 * a problem's row number is still the row of the person's own file.
 */
export function rewriteCsv(table: CsvTable, mapping: ImportMapping): string {
  const kept = mapping.columns.flatMap((target, index) =>
    target ? [{ target, index }] : [],
  );
  const lines = [kept.map(({ target }) => quoted(target)).join(",")];
  for (const row of table.rows) {
    if (isBlankRecord(row)) {
      lines.push("");
      continue;
    }
    lines.push(
      kept
        .map(({ target, index }) => {
          const cell = row[index] ?? "";
          return quoted(mapping.values[target]?.[cell.trim()] ?? cell);
        })
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
