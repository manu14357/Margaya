import { and, asc, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  processTable,
  processWorkCenterTable,
  registerItemTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { parseCsvRecords } from "../jira-import/csv";
import { importerLocale } from "../record-import/importer-locale";
import {
  cellProblem,
  type ImportCode,
  type ImportProblem,
  type ImportValues,
} from "../record-import/problems";
import {
  localYesNo,
  type YesNoWords,
  yesNoWordsOf,
} from "../record-import/yes-no";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { recordEvent } from "./platform";
import {
  MAX_DEPARTMENT,
  MAX_DESCRIPTION,
  MAX_IMPORT_ROWS,
  MAX_NAME,
} from "./types";

// CSV import and export of work centers. Names identify rows (a row whose
// name matches a work center without a site updates it; any other adds one).
// Assets and processes are named, never given as ids. The whole file is
// checked first, and nothing is written while any row has a problem.
// Rates are not in this file: they are cost_rate rows (Costing app).

export const MAX_IMPORT_BYTES = 1024 * 1024;

export const CSV_COLUMNS = [
  "name",
  "description",
  "department",
  "asset_code",
  "default_time_unit",
  "always_on",
  "active",
  "processes",
] as const;
type Column = (typeof CSV_COLUMNS)[number];

export const ALIASES: Record<string, Column> = {
  name: "name",
  work_center: "name",
  description: "description",
  department: "department",
  asset: "asset_code",
  asset_code: "asset_code",
  machine: "asset_code",
  default_time_unit: "default_time_unit",
  time_unit: "default_time_unit",
  always_on: "always_on",
  lights_out: "always_on",
  active: "active",
  processes: "processes",
};

export type ParsedWorkCenterRow = {
  line: number;
  name: string;
  description: string | null;
  department: string | null;
  assetCode: string | null;
  defaultTimeUnit: "minutes" | "hours" | null;
  alwaysOn: boolean | null;
  active: boolean | null;
  processes: string[] | null;
};

function key(raw: string) {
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

function yesNo(raw: string, words?: YesNoWords | null): boolean | null | "bad" {
  const value = (localYesNo(raw, words ?? null) ?? raw).trim().toLowerCase();
  if (!value) return null;
  if (["yes", "y", "true", "1"].includes(value)) return true;
  if (["no", "n", "false", "0"].includes(value)) return false;
  return "bad";
}

/** Pure: rows and problems from the CSV text; nothing is read or written. */
export function parseWorkCenterCsv(
  text: string,
  /** The importing person's own words for yes and no (yes-no.ts). */
  words: YesNoWords | null = null,
): {
  rows: ParsedWorkCenterRow[];
  present: Set<Column>;
  problems: ImportProblem[];
  /** Header cells that match no column; their values are not imported. */
  ignored: string[];
} {
  const body = text.replace(/^﻿/, "");
  const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
  const records = parseCsvRecords(
    body,
    detectDelimiter(firstLine),
    MAX_IMPORT_ROWS + 2,
  );
  if (!records) {
    return {
      rows: [],
      present: new Set(),
      problems: [{ row: 1, ...cellProblem(null, "quote_open") }],
      ignored: [],
    };
  }
  const [header, ...data] = records;
  const columns = (header ?? []).map((cell) => ALIASES[key(cell)] ?? null);
  const present = new Set(
    columns.filter((column): column is Column => column !== null),
  );
  const ignored = (header ?? [])
    .filter((cell, index) => columns[index] === null && cell.trim() !== "")
    .map((cell) => cell.trim());
  if (!present.has("name")) {
    return {
      rows: [],
      present,
      ignored,
      problems: [
        { row: 1, ...cellProblem("name", "column_missing", { name: "name" }) },
      ],
    };
  }
  const nonBlank = data
    .map((cells, index) => ({ cells, line: index + 2 }))
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  if (nonBlank.length === 0) {
    return {
      rows: [],
      present,
      ignored,
      problems: [{ row: 2, ...cellProblem(null, "no_rows") }],
    };
  }
  if (nonBlank.length > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      present,
      ignored,
      problems: [
        {
          row: MAX_IMPORT_ROWS + 2,
          ...cellProblem(null, "too_many_rows", { max: MAX_IMPORT_ROWS }),
        },
      ],
    };
  }

  const rows: ParsedWorkCenterRow[] = [];
  const problems: ImportProblem[] = [];
  const seen = new Map<string, number>();
  for (const { cells, line } of nonBlank) {
    const cell = (column: Column) => {
      const index = columns.indexOf(column);
      // Undo the export's formula guard (a leading apostrophe).
      return index >= 0
        ? (cells[index] ?? "").trim().replace(/^'(?=[=+\-@])/, "")
        : "";
    };
    const problem = (column: Column, code: ImportCode, values?: ImportValues) =>
      problems.push({ row: line, ...cellProblem(column, code, values) });
    const name = cell("name").replace(/\s+/g, " ");
    if (!name) {
      problem("name", "required");
      continue;
    }
    if (name.length > MAX_NAME) {
      problem("name", "too_long", { max: MAX_NAME });
      continue;
    }
    const earlier = seen.get(name.toLowerCase());
    if (earlier) {
      problem("name", "row_repeated", { other: earlier });
      continue;
    }
    seen.set(name.toLowerCase(), line);
    const description = cell("description");
    if (description.length > MAX_DESCRIPTION) {
      problem("description", "too_long", { max: MAX_DESCRIPTION });
      continue;
    }
    const department = cell("department");
    if (department.length > MAX_DEPARTMENT) {
      problem("department", "too_long", { max: MAX_DEPARTMENT });
      continue;
    }
    const unitRaw = cell("default_time_unit").toLowerCase();
    const unit =
      unitRaw === ""
        ? null
        : unitRaw === "minutes" || unitRaw === "hours"
          ? unitRaw
          : "bad";
    if (unit === "bad") {
      problem("default_time_unit", "one_of", { options: "minutes, hours" });
      continue;
    }
    const alwaysOn = yesNo(cell("always_on"), words);
    const active = yesNo(cell("active"), words);
    if (alwaysOn === "bad" || active === "bad") {
      problem(alwaysOn === "bad" ? "always_on" : "active", "yes_no");
      continue;
    }
    const processText = cell("processes");
    rows.push({
      line,
      name,
      description: description || null,
      department: department || null,
      assetCode: cell("asset_code") || null,
      defaultTimeUnit: unit,
      alwaysOn,
      active,
      processes: present.has("processes")
        ? processText
            .split("|")
            .map((part) => part.trim())
            .filter(Boolean)
        : null,
    });
  }
  return { rows, present, problems, ignored };
}

export async function importWorkCenters({
  workspaceId,
  userId,
  csv,
  dryRun,
}: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun: boolean;
}) {
  const { rows, present, problems, ignored } = parseWorkCenterCsv(
    csv,
    yesNoWordsOf(await importerLocale(userId)),
  );
  const result = {
    dryRun,
    created: 0,
    updated: 0,
    problems,
    ignoredColumns: ignored,
  };
  if (problems.length > 0 || rows.length === 0) return result;

  const [existing, assets, processes] = await Promise.all([
    db
      .select({
        id: workCenterTable.id,
        name: workCenterTable.name,
        registerItemId: workCenterTable.registerItemId,
      })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.workspaceId, workspaceId),
          sql`${workCenterTable.siteId} is null`,
        ),
      ),
    db
      .select({
        id: registerItemTable.id,
        code: registerItemTable.code,
        kind: registerItemTable.kind,
      })
      .from(registerItemTable)
      .where(eq(registerItemTable.workspaceId, workspaceId)),
    db
      .select({ id: processTable.id, name: processTable.name })
      .from(processTable)
      .where(eq(processTable.workspaceId, workspaceId)),
  ]);
  const byName = new Map(existing.map((row) => [row.name.toLowerCase(), row]));
  const assetByCode = new Map(
    assets.map((row) => [row.code.toLowerCase(), row]),
  );
  const processByName = new Map(
    processes.map((row) => [row.name.toLowerCase(), row.id]),
  );
  const assetOwner = new Map(
    existing
      .filter((row) => row.registerItemId)
      .map((row) => [row.registerItemId as string, row.name.toLowerCase()]),
  );

  type Planned = {
    row: ParsedWorkCenterRow;
    existingId: string | null;
    assetId: string | null | undefined;
    processIds: string[] | null;
  };
  const planned: Planned[] = [];
  for (const row of rows) {
    const problem = (column: Column, code: ImportCode, value: string) =>
      problems.push({ row: row.line, ...cellProblem(column, code, { value }) });
    let assetId: string | null | undefined;
    if (present.has("asset_code")) {
      if (row.assetCode) {
        const asset = assetByCode.get(row.assetCode.toLowerCase());
        if (asset?.kind !== "asset") {
          problem("asset_code", "not_found", row.assetCode);
          continue;
        }
        const owner = assetOwner.get(asset.id);
        if (owner && owner !== row.name.toLowerCase()) {
          problem("asset_code", "asset_has_work_center", row.assetCode);
          continue;
        }
        assetOwner.set(asset.id, row.name.toLowerCase());
        assetId = asset.id;
      } else {
        assetId = null;
      }
    }
    let processIds: string[] | null = null;
    if (row.processes) {
      const missing = row.processes.filter(
        (name) => !processByName.has(name.toLowerCase()),
      );
      const [unknown] = missing;
      if (unknown) {
        problem("processes", "not_found", unknown);
        continue;
      }
      processIds = [
        ...new Set(
          row.processes.map(
            (name) => processByName.get(name.toLowerCase()) as string,
          ),
        ),
      ];
    }
    planned.push({
      row,
      existingId: byName.get(row.name.toLowerCase())?.id ?? null,
      assetId,
      processIds,
    });
  }
  result.created = planned.filter((plan) => !plan.existingId).length;
  result.updated = planned.length - result.created;
  if (problems.length > 0) return { ...result, created: 0, updated: 0 };
  if (dryRun) return result;

  const ids = await db.transaction(async (tx) => {
    const touched: string[] = [];
    for (const { row, existingId, assetId, processIds } of planned) {
      const fields = {
        name: row.name,
        ...(present.has("description") ? { description: row.description } : {}),
        ...(present.has("department") ? { department: row.department } : {}),
        ...(assetId !== undefined ? { registerItemId: assetId } : {}),
        ...(row.defaultTimeUnit
          ? { defaultTimeUnit: row.defaultTimeUnit }
          : {}),
        ...(row.alwaysOn !== null ? { alwaysOn: row.alwaysOn } : {}),
        ...(row.active !== null ? { active: row.active } : {}),
      };
      let id = existingId;
      if (id) {
        await tx
          .update(workCenterTable)
          .set(fields)
          .where(eq(workCenterTable.id, id));
      } else {
        const [created] = await tx
          .insert(workCenterTable)
          .values({ ...fields, workspaceId, createdBy: userId })
          .returning({ id: workCenterTable.id });
        id = created?.id ?? null;
      }
      if (!id) continue;
      touched.push(id);
      if (processIds) {
        await tx
          .delete(processWorkCenterTable)
          .where(eq(processWorkCenterTable.workCenterId, id));
        if (processIds.length > 0) {
          await tx
            .insert(processWorkCenterTable)
            .values(
              processIds.map((processId) => ({ processId, workCenterId: id })),
            );
        }
      }
      await recordEvent(tx, {
        workspaceId,
        recordType: "work_center",
        recordId: id,
        action: existingId ? "imported_update" : "imported",
        actorId: userId,
        changes: { name: row.name },
      });
    }
    return touched;
  });
  await publishEvent("maintenance.work_centers_imported", {
    workspaceId,
    workCenterIds: ids,
    userId,
  });
  return result;
}

/** Every work center as CSV, in the import's columns; names, never ids. */
export async function exportWorkCentersCsv(workspaceId: string) {
  const rows = await db
    .select({
      id: workCenterTable.id,
      name: workCenterTable.name,
      description: workCenterTable.description,
      department: workCenterTable.department,
      assetCode: registerItemTable.code,
      defaultTimeUnit: workCenterTable.defaultTimeUnit,
      alwaysOn: workCenterTable.alwaysOn,
      active: workCenterTable.active,
    })
    .from(workCenterTable)
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, workCenterTable.registerItemId),
    )
    .where(eq(workCenterTable.workspaceId, workspaceId))
    .orderBy(asc(workCenterTable.name));
  const links =
    rows.length === 0
      ? []
      : await db
          .select({
            workCenterId: processWorkCenterTable.workCenterId,
            name: processTable.name,
          })
          .from(processWorkCenterTable)
          .innerJoin(
            processTable,
            eq(processTable.id, processWorkCenterTable.processId),
          )
          .where(
            inArray(
              processWorkCenterTable.workCenterId,
              rows.map((row) => row.id),
            ),
          )
          .orderBy(asc(processTable.name));
  const lines = [csvLine([...CSV_COLUMNS])];
  for (const row of rows) {
    lines.push(
      csvLine([
        row.name,
        row.description ?? "",
        row.department ?? "",
        row.assetCode ?? "",
        row.defaultTimeUnit,
        row.alwaysOn ? "yes" : "no",
        row.active ? "yes" : "no",
        links
          .filter((link) => link.workCenterId === row.id)
          .map((link) => link.name)
          .join("|"),
      ]),
    );
  }
  return CSV_BOM + lines.join("");
}
