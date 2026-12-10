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

const ALIASES: Record<string, Column> = {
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

export type ImportProblem = { row: number; message: string };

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

function yesNo(raw: string): boolean | null | "bad" {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (["yes", "y", "true", "1"].includes(value)) return true;
  if (["no", "n", "false", "0"].includes(value)) return false;
  return "bad";
}

/** Pure: rows and problems from the CSV text; nothing is read or written. */
export function parseWorkCenterCsv(text: string): {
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
      problems: [{ row: 1, message: "A quoted value never closes" }],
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
      problems: [{ row: 1, message: 'The file needs a "name" column' }],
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
      problems: [{ row: 2, message: "The file has no rows" }],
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
          message: `Import at most ${MAX_IMPORT_ROWS} rows at a time`,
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
    const problem = (message: string) => problems.push({ row: line, message });
    const name = cell("name").replace(/\s+/g, " ");
    if (!name) {
      problem("Add a name");
      continue;
    }
    if (name.length > MAX_NAME) {
      problem(`Names can be at most ${MAX_NAME} characters`);
      continue;
    }
    const earlier = seen.get(name.toLowerCase());
    if (earlier) {
      problem(`The name "${name}" is also on row ${earlier}`);
      continue;
    }
    seen.set(name.toLowerCase(), line);
    const description = cell("description");
    if (description.length > MAX_DESCRIPTION) {
      problem(`Descriptions can be at most ${MAX_DESCRIPTION} characters`);
      continue;
    }
    const department = cell("department");
    if (department.length > MAX_DEPARTMENT) {
      problem(`Departments can be at most ${MAX_DEPARTMENT} characters`);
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
      problem("Default time unit must be minutes or hours");
      continue;
    }
    const alwaysOn = yesNo(cell("always_on"));
    const active = yesNo(cell("active"));
    if (alwaysOn === "bad" || active === "bad") {
      problem("Use yes or no for always_on and active");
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
  const { rows, present, problems, ignored } = parseWorkCenterCsv(csv);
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
    const problem = (message: string) =>
      problems.push({ row: row.line, message });
    let assetId: string | null | undefined;
    if (present.has("asset_code")) {
      if (row.assetCode) {
        const asset = assetByCode.get(row.assetCode.toLowerCase());
        if (asset?.kind !== "asset") {
          problem(`No asset has the code "${row.assetCode}"`);
          continue;
        }
        const owner = assetOwner.get(asset.id);
        if (owner && owner !== row.name.toLowerCase()) {
          problem(
            `The asset "${row.assetCode}" already belongs to another work center`,
          );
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
      if (missing.length > 0) {
        problem(`No process is called "${missing[0]}"`);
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
