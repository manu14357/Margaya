import { asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { registerItemTable } from "../database/schema";
import { assertRegisterImportKeepsBins } from "../inventory-stock/bin-use";
import { parseCsvRecords } from "../jira-import/csv";
import {
  cellProblem,
  type ImportProblem,
  thrownProblem,
} from "../record-import/problems";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import {
  cleanCode,
  cleanExternalUrl,
  cleanName,
  type ItemRow,
  publishItemChange,
} from "./service";
import {
  MAX_EXTERNAL_REF,
  MAX_IMPORT_ROWS,
  MAX_ITEM_NOTES,
  MAX_ITEMS_PER_WORKSPACE,
  MAX_LOCATION_DEPTH,
  REGISTER_ITEM_KINDS,
  REGISTER_ITEM_STATUSES,
  type RegisterItemKind,
  type RegisterItemStatus,
} from "./types";

// CSV import and export of the register. Columns: code, name, kind, parent
// code, status, external ref, external link, notes. A row whose code exists
// updates that item; any other row adds one. The file is checked as a whole
// first, and nothing is written while any row has a problem.

export const CSV_COLUMNS = [
  "code",
  "name",
  "kind",
  "parent_code",
  "status",
  "external_ref",
  "external_url",
  "notes",
] as const;
type CsvColumn = (typeof CSV_COLUMNS)[number];

export const HEADER_ALIASES: Record<string, CsvColumn> = {
  code: "code",
  name: "name",
  kind: "kind",
  type: "kind",
  parent: "parent_code",
  parent_code: "parent_code",
  location: "parent_code",
  status: "status",
  external_ref: "external_ref",
  external_id: "external_ref",
  external_reference: "external_ref",
  external_url: "external_url",
  external_link: "external_url",
  link: "external_url",
  notes: "notes",
};

const KIND_ALIASES: Record<string, RegisterItemKind> = {
  asset: "asset",
  location: "location",
};
const STATUS_ALIASES: Record<string, RegisterItemStatus> = {
  in_service: "in_service",
  out_of_service: "out_of_service",
  retired: "retired",
};

export const MAX_IMPORT_BYTES = 1024 * 1024;

type ParsedRow = {
  line: number;
  code: string;
  name: string;
  kind: RegisterItemKind;
  parentCode: string | null;
  status: RegisterItemStatus;
  externalRef: string | null;
  externalUrl: string | null;
  notes: string | null;
};

function headerKey(raw: string): CsvColumn | null {
  const key = raw
    .replace(/^﻿/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return HEADER_ALIASES[key] ?? null;
}

function token(raw: string) {
  return raw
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

/** Rows read from the file, with each row's problems; nothing is written. */
export function parseImport(text: string) {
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
      present: new Set<CsvColumn>(),
      problems: [{ row: 1, ...cellProblem(null, "quote_open") }],
    };
  }
  const [header, ...data] = records;
  const columns = (header ?? []).map(headerKey);
  const present = new Set(
    columns.filter((column): column is CsvColumn => column !== null),
  );
  const problems: ImportProblem[] = [];
  for (const required of ["code", "name"] as const) {
    if (!columns.includes(required)) {
      problems.push({
        row: 1,
        ...cellProblem(required, "column_missing", { name: required }),
      });
    }
  }
  if (problems.length > 0) return { rows: [], present, problems };
  const nonBlank = data
    .map((cells, index) => ({ cells, line: index + 2 }))
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  if (nonBlank.length === 0) {
    return {
      rows: [],
      present,
      problems: [{ row: 2, ...cellProblem(null, "no_rows") }],
    };
  }
  if (nonBlank.length > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      present,
      problems: [
        {
          row: MAX_IMPORT_ROWS + 2,
          ...cellProblem(null, "too_many_rows", { max: MAX_IMPORT_ROWS }),
        },
      ],
    };
  }

  const rows: ParsedRow[] = [];
  const seen = new Map<string, number>();
  for (const { cells, line } of nonBlank) {
    const cell = (column: CsvColumn) => {
      const index = columns.indexOf(column);
      // Undo the export's formula guard (a leading apostrophe).
      return index >= 0
        ? (cells[index] ?? "").trim().replace(/^'(?=[=+\-@])/, "")
        : "";
    };
    // The cell being read, for what its check throws.
    let at: CsvColumn = "code";
    try {
      const code = cleanCode(cell("code"));
      const lower = code.toLowerCase();
      const earlier = seen.get(lower);
      if (earlier) {
        problems.push({
          row: line,
          ...cellProblem("code", "row_repeated", { other: earlier }),
        });
        continue;
      }
      seen.set(lower, line);
      const kindRaw = token(cell("kind"));
      const kind = kindRaw ? KIND_ALIASES[kindRaw] : "asset";
      if (!kind) {
        problems.push({
          row: line,
          ...cellProblem("kind", "one_of", {
            options: REGISTER_ITEM_KINDS.join(", "),
          }),
        });
        continue;
      }
      const statusRaw = token(cell("status"));
      const status = statusRaw ? STATUS_ALIASES[statusRaw] : "in_service";
      if (!status) {
        problems.push({
          row: line,
          ...cellProblem("status", "one_of", {
            options: REGISTER_ITEM_STATUSES.join(", "),
          }),
        });
        continue;
      }
      const externalRef = cell("external_ref") || null;
      if (externalRef && externalRef.length > MAX_EXTERNAL_REF) {
        problems.push({
          row: line,
          ...cellProblem("external_ref", "too_long", {
            max: MAX_EXTERNAL_REF,
          }),
        });
        continue;
      }
      const notes = cell("notes") || null;
      if (notes && notes.length > MAX_ITEM_NOTES) {
        problems.push({
          row: line,
          ...cellProblem("notes", "too_long", { max: MAX_ITEM_NOTES }),
        });
        continue;
      }
      at = "name";
      const name = cleanName(cell("name"));
      at = "external_url";
      const externalUrl = cleanExternalUrl(cell("external_url"));
      rows.push({
        line,
        code,
        name,
        kind,
        parentCode: cell("parent_code") || null,
        status,
        externalRef,
        externalUrl,
        notes,
      });
    } catch (error) {
      problems.push({ row: line, ...thrownProblem(at, error) });
    }
  }
  return { rows, present, problems };
}

type Existing = Pick<ItemRow, "id" | "code" | "kind" | "parentId">;

/**
 * Checks parents against the file and the register: a parent code must name
 * a location (in the file or already saved), and the resulting tree must stay
 * free of loops and within MAX_LOCATION_DEPTH levels.
 */
export function checkTree(rows: ParsedRow[], existing: Existing[]) {
  const problems: ImportProblem[] = [];
  type Node = { kind: RegisterItemKind; parent: string | null };
  const nodes = new Map<string, Node>();
  const byId = new Map(existing.map((item) => [item.id, item]));
  for (const item of existing) {
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    nodes.set(item.code.toLowerCase(), {
      kind: item.kind,
      parent: parent ? parent.code.toLowerCase() : null,
    });
  }
  for (const row of rows) {
    nodes.set(row.code.toLowerCase(), {
      kind: row.kind,
      parent: row.parentCode ? row.parentCode.toLowerCase() : null,
    });
  }
  for (const row of rows) {
    if (!row.parentCode) continue;
    const parent = nodes.get(row.parentCode.toLowerCase());
    if (!parent) {
      problems.push({
        row: row.line,
        ...cellProblem("parent_code", "not_found", { value: row.parentCode }),
      });
      continue;
    }
    if (parent.kind !== "location") {
      problems.push({
        row: row.line,
        ...cellProblem("parent_code", "parent_is_asset", {
          value: row.parentCode,
        }),
      });
      continue;
    }
    // Walk up from this row; a loop or a too-deep chain is this row's problem.
    let depth = 1;
    let current: string | null = row.code.toLowerCase();
    const visited = new Set<string>();
    while (current) {
      if (visited.has(current)) {
        problems.push({
          row: row.line,
          ...cellProblem("parent_code", "parent_loop"),
        });
        break;
      }
      visited.add(current);
      const next: string | null = nodes.get(current)?.parent ?? null;
      if (next) depth += 1;
      current = next;
      if (depth > MAX_LOCATION_DEPTH) {
        problems.push({
          row: row.line,
          ...cellProblem("parent_code", "too_deep", {
            max: MAX_LOCATION_DEPTH,
          }),
        });
        break;
      }
    }
  }
  return problems;
}

export async function importItems(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun: boolean;
  /** Whether the caller may change existing items (asset:update). */
  canUpdate: boolean;
}) {
  if (Buffer.byteLength(input.csv, "utf8") > MAX_IMPORT_BYTES) {
    throw new HTTPException(413, { message: "The file is larger than 1 MB" });
  }
  const parsed = parseImport(input.csv);
  const existing = await db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      kind: registerItemTable.kind,
      parentId: registerItemTable.parentId,
    })
    .from(registerItemTable)
    .where(eq(registerItemTable.workspaceId, input.workspaceId));
  const byCode = new Map(
    existing.map((item) => [item.code.toLowerCase(), item]),
  );
  const problems = [...parsed.problems, ...checkTree(parsed.rows, existing)];

  const toCreate = parsed.rows.filter(
    (row) => !byCode.has(row.code.toLowerCase()),
  );
  const toUpdate = parsed.rows.filter((row) =>
    byCode.has(row.code.toLowerCase()),
  );
  if (toUpdate.length > 0 && !input.canUpdate) {
    for (const row of toUpdate) {
      problems.push({
        row: row.line,
        ...cellProblem("code", "already_exists_locked", { value: row.code }),
      });
    }
  }
  for (const row of toUpdate) {
    const current = byCode.get(row.code.toLowerCase());
    if (current?.kind === "location" && row.kind === "asset") {
      const holds = existing.some((item) => item.parentId === current.id);
      if (holds) {
        problems.push({
          row: row.line,
          ...cellProblem("kind", "holds_items", { value: row.code }),
        });
      }
    }
  }
  if (existing.length + toCreate.length > MAX_ITEMS_PER_WORKSPACE) {
    problems.push({
      row: 1,
      ...cellProblem(null, "too_many_items", { max: MAX_ITEMS_PER_WORKSPACE }),
    });
  }
  problems.sort((a, b) => a.row - b.row);
  const summary = {
    rows: parsed.rows.length,
    created: toCreate.length,
    updated: toUpdate.length,
    problems: problems.slice(0, 100),
    problemCount: problems.length,
    applied: false,
  };
  if (problems.length > 0 || input.dryRun) return summary;

  const changedIds: { id: string; action: "created" | "updated" }[] = [];
  await db.transaction(async (tx) => {
    const idOf = new Map(
      existing.map((item) => [item.code.toLowerCase(), item.id]),
    );
    // First every row's own values, then parents once every code has an id.
    for (const row of parsed.rows) {
      const values = {
        name: row.name,
        code: row.code,
        kind: row.kind,
        status: row.status,
        externalRef: row.externalRef,
        externalUrl: row.externalUrl,
        notes: row.notes,
      };
      const id = idOf.get(row.code.toLowerCase());
      if (id) {
        // Columns the file leaves out keep their saved values.
        const has = (column: CsvColumn) => parsed.present.has(column);
        await tx
          .update(registerItemTable)
          .set({
            name: values.name,
            code: values.code,
            ...(has("kind") ? { kind: values.kind } : {}),
            ...(has("status") ? { status: values.status } : {}),
            ...(has("external_ref") ? { externalRef: values.externalRef } : {}),
            ...(has("external_url") ? { externalUrl: values.externalUrl } : {}),
            ...(has("notes") ? { notes: values.notes } : {}),
            ...(has("parent_code") ? { parentId: null } : {}),
          })
          .where(eq(registerItemTable.id, id));
        changedIds.push({ id, action: "updated" });
      } else {
        const [created] = await tx
          .insert(registerItemTable)
          .values({
            ...values,
            workspaceId: input.workspaceId,
            createdBy: input.userId,
          })
          .returning({ id: registerItemTable.id });
        if (created) {
          idOf.set(row.code.toLowerCase(), created.id);
          changedIds.push({ id: created.id, action: "created" });
        }
      }
    }
    for (const row of parsed.rows) {
      const id = idOf.get(row.code.toLowerCase());
      const parentId = row.parentCode
        ? idOf.get(row.parentCode.toLowerCase())
        : null;
      if (id && parentId) {
        await tx
          .update(registerItemTable)
          .set({ parentId })
          .where(eq(registerItemTable.id, id));
      }
    }
    await assertRegisterImportKeepsBins(tx, input.workspaceId);
  });
  for (const change of changedIds) {
    await publishItemChange(
      input.workspaceId,
      change.id,
      change.action,
      input.userId,
    );
  }
  return { ...summary, applied: true };
}

/** The whole register as CSV, in the import's columns plus properties. */
export async function exportItemsCsv(workspaceId: string) {
  const rows = await db
    .select()
    .from(registerItemTable)
    .where(eq(registerItemTable.workspaceId, workspaceId))
    .orderBy(
      asc(registerItemTable.kind),
      asc(sql`lower(${registerItemTable.code})`),
    );
  const codeOf = new Map(rows.map((row) => [row.id, row.code]));
  let out = CSV_BOM + csvLine([...CSV_COLUMNS, "properties"]);
  for (const row of rows) {
    out += csvLine([
      row.code,
      row.name,
      row.kind,
      row.parentId ? (codeOf.get(row.parentId) ?? "") : "",
      row.status,
      row.externalRef ?? "",
      row.externalUrl ?? "",
      row.notes ?? "",
      (row.properties ?? [])
        .map((property) => `${property.key}: ${property.value}`)
        .join("; "),
    ]);
  }
  return out;
}
