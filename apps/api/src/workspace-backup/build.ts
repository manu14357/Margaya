import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, asc, eq, gt, inArray, type SQL } from "drizzle-orm";
import {
  getTableConfig,
  type PgColumn,
  type PgTable,
} from "drizzle-orm/pg-core";
import db from "../database";
import {
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";
import { getPrivateObject, storageDriver } from "../storage/s3";
import { ZipFileWriter, ZipLimitError } from "../task-export/encoders/zip-file";
import {
  assertRequesterAccess,
  EXPORT_CONTENT_TYPES,
  EXPORT_FAILED,
  ExportFailure,
  REQUESTER_GONE,
  type TaskExportRow,
} from "../task-export/job";
import { exportLimits } from "../task-export/settings";
import {
  entrySegment,
  isMissingObject,
  WORKSPACE_EXPORT_TOO_LARGE,
  WORKSPACE_EXPORT_TOO_MANY_FILES,
} from "../workspace-export/build";
import { isWorkspaceOwner } from "./access";
import {
  BACKUP_LEFT_OUT,
  type ResolvedEntry,
  type ScopeContext,
  trashFilter,
} from "./catalog";
import {
  BACKUP_FORMAT,
  type BackupManifest,
  type BackupPerson,
  BYTES_PER_DATA_FILE,
  backupReadme,
  backupVersion,
  ROWS_PER_FILE,
} from "./format";
import { backupShapes, type TableShape } from "./structure";
import { type ArchiveRow, encodeValue, isSupportedColumn } from "./values";

// Builds a workspace backup into a temporary ZIP, table by table and file by
// file, so its size costs disk rather than memory. The runner stores it and
// removes the temporary file, as for the whole-workspace export.

const ARCHIVE_PREFIX = "margaya-workspace-export-backup-";
const PAGE_ROWS = 1000;
const FILE_READ_TIMEOUT_MS = 10 * 60 * 1000;

export type BuiltWorkspaceBackup = {
  filePath: string;
  sizeBytes: number;
  fileName: string;
  contentType: string;
  taskCount: number;
  fileCount: number;
  missingFileCount: number;
};

/** The queue may run this long after the request: ownership is read again. */
async function assertRequesterOwnsWorkspace(row: TaskExportRow) {
  if (!row.requestedBy) throw new ExportFailure(REQUESTER_GONE);
  if (!(await isWorkspaceOwner(row.requestedBy, row.workspaceId))) {
    throw new ExportFailure(REQUESTER_GONE);
  }
}

/** The SQL that finds this table's rows of the workspace. */
export function scopeCondition(
  shape: TableShape,
  shapes: ReadonlyMap<string, TableShape>,
  ctx: ScopeContext,
  depth = 0,
): SQL {
  if (depth > 8) throw new Error(`No scope for ${shape.name}`);
  const own = ownFilters(shape, ctx);
  const { entry } = shape;
  let scope: SQL | undefined;
  if (entry.scope) scope = entry.scope(entry.table, ctx);
  else if (shape.byName.has("workspace_id")) {
    scope = eq(shape.byName.get("workspace_id") as PgColumn, ctx.workspaceId);
  } else {
    // Through the first required reference to another backed-up table.
    const candidates = [...shape.refs.entries()].filter(
      ([, ref]) => ref.kind === "row" && ref.table !== shape.name,
    );
    candidates.sort(
      ([a], [b]) =>
        Number(Boolean(shape.byName.get(b)?.notNull)) -
        Number(Boolean(shape.byName.get(a)?.notNull)),
    );
    const [first] = candidates;
    if (first) {
      const [columnName, ref] = first;
      if (ref.kind === "row") {
        const parent = shapes.get(ref.table);
        const parentColumn = parent?.byName.get(ref.column);
        if (parent && parentColumn) {
          scope = inArray(
            shape.byName.get(columnName) as PgColumn,
            db
              .select({ id: parentColumn })
              .from(parent.entry.table)
              .where(scopeCondition(parent, shapes, ctx, depth + 1)),
          );
        }
      }
    }
  }
  if (!scope) throw new Error(`No scope for ${shape.name}`);
  return and(scope, ...own) as SQL;
}

function ownFilters(shape: TableShape, ctx: ScopeContext): SQL[] {
  const filters: SQL[] = [];
  const trash = trashFilter(shape.entry.table);
  if (trash) filters.push(trash);
  const extra = shape.entry.where?.(shape.entry.table, ctx);
  if (extra) filters.push(extra);
  return filters;
}

/** The columns written for a table: supported types, minus the dropped. */
export function exportedColumns(entry: ResolvedEntry): PgColumn[] {
  const dropped = new Set(entry.drop ?? []);
  return (getTableConfig(entry.table).columns as PgColumn[]).filter(
    (column) => !dropped.has(column.name) && isSupportedColumn(column),
  );
}

export function toArchiveRow(
  record: Record<string, unknown>,
  entry: ResolvedEntry,
  columns: readonly PgColumn[],
): ArchiveRow {
  const out: ArchiveRow = {};
  for (const column of columns) {
    const property = entry.properties.get(column.name) ?? column.name;
    out[column.name] = encodeValue(record[property] ?? null);
  }
  for (const [column, flag] of Object.entries(entry.emptyWhen ?? {})) {
    const property = entry.properties.get(flag) ?? flag;
    // Anything but a clear no counts as yes: this keeps a name out.
    if (record[property] !== false) out[column] = null;
  }
  return out;
}

/** A table's rows of the workspace, a page at a time. */
async function* tableRows(
  shape: TableShape,
  condition: SQL,
): AsyncGenerator<Record<string, unknown>[]> {
  const table = shape.entry.table as PgTable;
  const key = shape.primaryKey;
  if (key) {
    let last: unknown = null;
    for (;;) {
      const page = (await db
        .select()
        .from(table)
        .where(last === null ? condition : and(condition, gt(key, last)))
        .orderBy(asc(key))
        .limit(PAGE_ROWS)) as Record<string, unknown>[];
      if (page.length === 0) return;
      yield page;
      const tail = page[page.length - 1];
      last = tail?.[shape.entry.properties.get(key.name) ?? key.name] ?? null;
      if (page.length < PAGE_ROWS || last === null) return;
    }
  }
  const config = getTableConfig(table);
  const order = (config.primaryKeys[0]?.columns ?? config.columns).map(
    (column) => asc(column),
  );
  for (let offset = 0; ; offset += PAGE_ROWS) {
    const page = (await db
      .select()
      .from(table)
      .where(condition)
      .orderBy(...order)
      .limit(PAGE_ROWS)
      .offset(offset)) as Record<string, unknown>[];
    if (page.length === 0) return;
    yield page;
    if (page.length < PAGE_ROWS) return;
  }
}

type FileRef = {
  table: string;
  id: string;
  key: string;
  size: number;
};

async function loadPeople(workspaceId: string): Promise<BackupPerson[]> {
  const rows = await db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(eq(workspaceUserTable.workspaceId, workspaceId));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email || null,
    role: row.role,
  }));
}

/** Builds the backup of a claimed export row into a temporary file. */
export async function buildWorkspaceBackup(
  row: TaskExportRow,
  now: Date,
): Promise<BuiltWorkspaceBackup> {
  await assertRequesterAccess(row);
  await assertRequesterOwnsWorkspace(row);
  const requestedBy = row.requestedBy as string;

  const [workspace] = await db
    .select()
    .from(workspaceTable)
    .where(eq(workspaceTable.id, row.workspaceId))
    .limit(1);
  if (!workspace) throw new ExportFailure(EXPORT_FAILED);

  const shapes = backupShapes();
  const byName = new Map(shapes.map((shape) => [shape.name, shape]));
  const ctx: ScopeContext = { workspaceId: workspace.id, requestedBy };

  const filePath = path.join(
    tmpdir(),
    `${ARCHIVE_PREFIX}${row.id}-${row.attempts}.zip`,
  );
  const writer = await ZipFileWriter.create(
    filePath,
    now,
    exportLimits.maxWorkspaceBytes,
  );
  const tables: BackupManifest["tables"] = {};
  const files: FileRef[] = [];
  let taskCount = 0;
  let supplierCredits = false;
  try {
    for (const shape of shapes) {
      const columns = exportedColumns(shape.entry);
      const condition = scopeCondition(shape, byName, ctx);
      const entries: string[] = [];
      let count = 0;
      let chunk: string[] = [];
      let chunkBytes = 0;
      const flush = async () => {
        if (chunk.length === 0) return;
        const name = `data/${shape.name}/${String(entries.length + 1).padStart(5, "0")}.json`;
        await writer.add(name, [`[\n${chunk.join(",\n")}\n]\n`], {
          compress: true,
        });
        entries.push(name);
        chunk = [];
        chunkBytes = 0;
      };
      for await (const page of tableRows(shape, condition)) {
        for (const record of page) {
          const archived = toArchiveRow(record, shape.entry, columns);
          if (shape.name === "supplier_bill" && archived.kind === "credit") {
            supplierCredits = true;
          }
          const text = JSON.stringify(archived);
          chunk.push(text);
          chunkBytes += text.length;
          count += 1;
          const file = shape.entry.file;
          const id = shape.primaryKey
            ? archived[shape.primaryKey.name]
            : undefined;
          if (file && typeof id === "string") {
            const key = record[shape.entry.properties.get(file.key) ?? ""];
            const size = file.size
              ? record[shape.entry.properties.get(file.size) ?? ""]
              : 0;
            if (typeof key === "string") {
              files.push({
                table: shape.name,
                id,
                key,
                size: typeof size === "number" ? size : 0,
              });
            }
          }
          if (
            chunk.length >= ROWS_PER_FILE ||
            chunkBytes >= BYTES_PER_DATA_FILE
          ) {
            await flush();
          }
        }
      }
      await flush();
      if (shape.name === "task") taskCount = count;
      tables[shape.name] = { rows: count, files: entries };
    }

    let stored = 0;
    let missing = 0;
    let bytes = 0;
    if (row.includeFiles) {
      const total = files.reduce((sum, file) => sum + file.size, 0);
      if (total > exportLimits.maxWorkspaceBytes) {
        throw new ExportFailure(WORKSPACE_EXPORT_TOO_LARGE);
      }
      if (files.length > exportLimits.maxWorkspaceFiles) {
        throw new ExportFailure(WORKSPACE_EXPORT_TOO_MANY_FILES);
      }
      const reachable = storageDriver() !== "none";
      for (const file of files) {
        if (!reachable) {
          missing += 1;
          continue;
        }
        try {
          const object = await getPrivateObject(file.key);
          await writer.add(
            `files/${file.table}/${entrySegment(file.id)}`,
            object.body as AsyncIterable<Uint8Array>,
            {
              compress: false,
              signal: AbortSignal.timeout(FILE_READ_TIMEOUT_MS),
            },
          );
          stored += 1;
          bytes += file.size;
        } catch (error) {
          // An outage must fail the backup rather than yield one that
          // looks complete without its files.
          if (!isMissingObject(error)) throw error;
          missing += 1;
        }
      }
    }

    const version = backupVersion({ supplierCredits });
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version,
      createdAt: now.toISOString(),
      workspace: {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        description: workspace.description,
        timezone: workspace.timezone,
        workingDays: workspace.workingDays,
        holidays: workspace.holidays,
        memberEmailVisibility: workspace.memberEmailVisibility,
        kind: workspace.kind,
      },
      requestedBy,
      includeFiles: row.includeFiles,
      people: await loadPeople(workspace.id),
      tables,
      files: { stored, missing, bytes },
      leftOut: BACKUP_LEFT_OUT,
    };
    await writer.add("README.md", [backupReadme(version)], { compress: true });
    await writer.add(
      "manifest.json",
      [`${JSON.stringify(manifest, null, 2)}\n`],
      { compress: true },
    );

    const sizeBytes = await writer.finish();
    return {
      filePath,
      sizeBytes,
      fileName: `${entrySegment(workspace.slug)}-backup-${now.toISOString().slice(0, 10)}.zip`,
      contentType: EXPORT_CONTENT_TYPES.zip,
      taskCount,
      fileCount: stored,
      missingFileCount: missing,
    };
  } catch (error) {
    await writer.abort();
    await rm(filePath, { force: true }).catch(() => undefined);
    if (error instanceof ZipLimitError) {
      throw new ExportFailure(WORKSPACE_EXPORT_TOO_LARGE);
    }
    throw error;
  }
}
