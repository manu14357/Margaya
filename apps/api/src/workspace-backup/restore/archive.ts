import { z } from "zod";
import { ImportFailure } from "../../import-run/failure";
import { openZip, type ZipArchive, type ZipEntry } from "../../page-import/zip";
import { BACKUP_FORMAT, BACKUP_VERSION, type BackupManifest } from "../format";
import type { ArchiveRow } from "../values";

// Reads a backup archive defensively: the zip reader refuses unsafe names,
// special files and zip bombs before anything is inflated; the manifest is
// checked against its schema; and an archive made by a newer version is
// refused outright, before a single row is read.

const MIB = 1024 * 1024;

function envBytes(name: string, fallback: number, max: number) {
  const raw = Number.parseInt(process.env[name]?.trim() ?? "", 10);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(raw * MIB, max);
}

/**
 * The bounds of one restore. Mutable so tests can lower them.
 * WORKSPACE_RESTORE_MAX_MB sets the upload limit (default 2048 MB, at most
 * 4000 MB: a backup is a ZIP32 archive).
 */
export const restoreLimits = {
  uploadBytes: envBytes("WORKSPACE_RESTORE_MAX_MB", 2048 * MIB, 4000 * MIB),
  entries: 65_000,
  expandedBytes: 8 * 1024 * MIB,
  /** One stored file; data files are far smaller (format.ts). */
  entryBytes: 512 * MIB,
  dataFileBytes: 64 * MIB,
  manifestBytes: 16 * MIB,
  rows: 1_000_000,
  people: 10_000,
};

export const NOT_A_BACKUP =
  "This file isn't a Margaya workspace backup. Make one from Settings → Workspace → Backups.";
export const NEWER_BACKUP =
  "This backup was made by a newer version of Margaya. Update this server, then restore it.";
export const BROKEN_BACKUP =
  "This backup is damaged and can't be restored. Make a new one.";
export const TOO_MANY_ROWS =
  "This backup holds more records than one restore can take.";

export class RestoreFailure extends ImportFailure {}

const id = z.string().min(1).max(128);

const manifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().min(1),
  createdAt: z.string().max(64),
  workspace: z.object({
    id,
    name: z.string().max(200),
    slug: z.string().max(200),
    description: z.string().max(10_000).nullable().optional(),
    timezone: z.string().max(64).optional(),
    workingDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    holidays: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
      .max(1000)
      .optional(),
    memberEmailVisibility: z.string().max(32).optional(),
    kind: z.string().max(32).optional(),
  }),
  requestedBy: z.string().max(128),
  includeFiles: z.boolean(),
  people: z
    .array(
      z.object({
        id,
        name: z.string().max(500),
        email: z.string().max(320).nullable(),
        role: z.string().max(500),
      }),
    )
    .max(10_000),
  tables: z.record(
    z.string().max(64),
    z.object({ rows: z.number().int().min(0) }).passthrough(),
  ),
  files: z
    .object({
      stored: z.number().int().min(0),
      missing: z.number().int().min(0),
      bytes: z.number().min(0),
    })
    .optional(),
});

export type ParsedManifest = z.infer<typeof manifestSchema>;

export type BackupArchive = {
  manifest: ParsedManifest;
  /** Data files per table, in order. */
  dataFiles: Map<string, ZipEntry[]>;
  /** files/<table>/<id> entries. */
  files: Map<string, ZipEntry>;
  /** Tables in the archive this server doesn't back up. */
  unknownTables: string[];
  skippedEntries: number;
  zip: ZipArchive;
  close(): Promise<void>;
};

function parseJson(buffer: Buffer): unknown {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    throw new RestoreFailure(BROKEN_BACKUP);
  }
}

/** Checks the manifest alone; throws RestoreFailure. */
export function readManifest(raw: unknown): ParsedManifest {
  const format = (raw as { format?: unknown } | null)?.format;
  if (format !== BACKUP_FORMAT) throw new RestoreFailure(NOT_A_BACKUP);
  const version = (raw as { version?: unknown }).version;
  // Before anything else: a newer archive may mean something else entirely.
  if (typeof version === "number" && version > BACKUP_VERSION) {
    throw new RestoreFailure(NEWER_BACKUP);
  }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) throw new RestoreFailure(BROKEN_BACKUP);
  return parsed.data;
}

const DATA_FILE = /^data\/([a-z][a-z0-9_]{0,62})\/(\d{1,6})\.json$/;
const STORED_FILE = /^files\/([a-z][a-z0-9_]{0,62})\/([A-Za-z0-9._-]{1,128})$/;

export async function openBackup(
  path: string,
  size: number,
  knownTables: ReadonlySet<string>,
): Promise<BackupArchive> {
  const zip = await openZip(path, size, {
    maxEntries: restoreLimits.entries,
    maxTotalBytes: restoreLimits.expandedBytes,
    maxEntryBytes: restoreLimits.entryBytes,
  });
  try {
    const manifestEntry = zip.entries.find(
      (entry) => entry.path === "manifest.json",
    );
    if (!manifestEntry || manifestEntry.size > restoreLimits.manifestBytes) {
      throw new RestoreFailure(NOT_A_BACKUP);
    }
    const manifest = readManifest(parseJson(await zip.read(manifestEntry)));
    const dataFiles = new Map<string, ZipEntry[]>();
    const files = new Map<string, ZipEntry>();
    const unknown = new Set<string>();
    for (const entry of zip.entries) {
      const data = DATA_FILE.exec(entry.path);
      if (data) {
        const table = data[1] as string;
        if (!knownTables.has(table)) {
          unknown.add(table);
          continue;
        }
        if (entry.size > restoreLimits.dataFileBytes) {
          throw new RestoreFailure(BROKEN_BACKUP);
        }
        const list = dataFiles.get(table) ?? [];
        list.push(entry);
        dataFiles.set(table, list);
        continue;
      }
      const stored = STORED_FILE.exec(entry.path);
      if (stored) files.set(`${stored[1]}/${stored[2]}`, entry);
    }
    for (const list of dataFiles.values()) {
      list.sort((a, b) => a.path.localeCompare(b.path, "en"));
    }
    let rows = 0;
    for (const table of Object.values(manifest.tables)) rows += table.rows;
    if (rows > restoreLimits.rows) throw new RestoreFailure(TOO_MANY_ROWS);
    return {
      manifest,
      dataFiles,
      files,
      unknownTables: [...unknown].sort(),
      skippedEntries: zip.skipped.length,
      zip,
      close: () => zip.close(),
    };
  } catch (error) {
    await zip.close().catch(() => undefined);
    throw error;
  }
}

/** The rows of one table, a data file at a time. */
export async function* readTableRows(
  archive: BackupArchive,
  table: string,
): AsyncGenerator<ArchiveRow[]> {
  let total = 0;
  for (const entry of archive.dataFiles.get(table) ?? []) {
    const parsed = parseJson(await archive.zip.read(entry));
    if (!Array.isArray(parsed)) throw new RestoreFailure(BROKEN_BACKUP);
    const rows = parsed.filter(
      (row): row is ArchiveRow =>
        row !== null && typeof row === "object" && !Array.isArray(row),
    );
    total += rows.length;
    if (total > restoreLimits.rows) throw new RestoreFailure(TOO_MANY_ROWS);
    yield rows;
  }
}

export type { BackupManifest };
