import { getAppDefinition, isAppKey } from "@margaya/apps";
import { DEFAULT_ROLE_NAMES, defaultRolePayloads } from "@margaya/permissions";
import { createId } from "@paralleldrive/cuid2";
import { eq, inArray, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { restorableConfiguration } from "../../configurator/backup";
import db from "../../database";
import {
  floorOperatorTable,
  userTable,
  workspaceRoleTable,
  workspaceTable,
  workspaceUserTable,
} from "../../database/schema";
import {
  buildPrivateObjectKey,
  deleteS3Object,
  putPrivateObject,
  sanitizePathSegment,
  storageDriver,
} from "../../storage/s3";
import { splitRoles } from "../../utils/role-ceiling";
import { entrySegment } from "../../workspace-export/build";
import { backupShapes, isDeferred, type TableShape } from "../structure";
import {
  type ArchiveRow,
  BadValue,
  decodeValue,
  isSupportedColumn,
  rewriteBytes,
  rewriteJson,
  rewriteText,
} from "../values";
import { type BackupArchive, readTableRows } from "./archive";

// Restore into a NEW workspace. Every id is new: the plan pass gives each
// row of the archive a fresh id, then the write pass maps every reference
// through those ids. Nothing in the archive can point outside it:
// - a reference to another backed-up row is remapped, or cleared, or the
//   row is left out when it can't be empty;
// - a reference to the workspace always becomes the new workspace;
// - a person is carried over only as the person restoring (matched by email)
//   or, for an instance admin, someone with an account here (matched by
//   email); anyone else is cleared, named in the row's author text, or the
//   row goes to the restorer or is left out (catalog.ts);
// - ids inside text and JSON are rewritten only to ids of this restore;
// - stored files get new storage keys from the server, never the archive's.
// The whole restore is one transaction: a failure leaves nothing behind but
// the files it stored, which it removes.

export type SkipReason =
  | "missingParent"
  | "missingPerson"
  | "missingFile"
  | "badValue"
  | "rejected";

export type RestoreReport = {
  dryRun: boolean;
  backup: {
    workspaceName: string;
    createdAt: string;
    version: number;
    includeFiles: boolean;
  };
  tables: { name: string; rows: number; restored: number; skipped: number }[];
  rows: { total: number; restored: number; skipped: number };
  skipped: Record<SkipReason, number>;
  files: { total: number; restored: number; missing: number };
  people: { total: number; joined: number; notJoined: number };
  attributedToYou: number;
  clearedReferences: number;
  disabledRules: number;
  unknownTables: string[];
  skippedEntries: number;
  workspaceId: string | null;
};

export type RestoreOptions = {
  restorerId: string;
  /** Instance admins carry over people who have an account here. */
  instanceAdmin: boolean;
  dryRun: boolean;
  workspaceName: string;
  progress?: (done: number, total: number) => void;
  /** Called between tables; throws to stop the run. */
  checkpoint?: () => Promise<void>;
};

type Plan = {
  shapes: TableShape[];
  byName: Map<string, TableShape>;
  order: Map<string, number>;
  workspaceId: string;
  oldWorkspaceId: string;
  restorerId: string;
  /** Archive person id → user id here. */
  people: Map<string, string>;
  /** Archive person id → their name, for author text. */
  personNames: Map<string, string>;
  /** Per table: archive id → new id. */
  ids: Map<string, Map<string, string>>;
  /** Every archive id → new id, for text rewriting. */
  rewrite: Map<string, string>;
  /** Archive ids of rows that were skipped or refused: nothing may name them. */
  lost: Set<string>;
  joinRoles: Map<string, string>;
};

const RESERVED_ROLES = new Set(["owner", "guest"]);
const INSERT_BATCH = 250;
const PATCH_BATCH = 500;
const MAX_AUTHOR_NAME = 200;

class Skip {
  constructor(readonly reason: SkipReason) {}
}

/** Archive people this restore carries over, and as whom. */
async function mapPeople(archive: BackupArchive, options: RestoreOptions) {
  const people = new Map<string, string>();
  const personNames = new Map<string, string>();
  const joinRoles = new Map<string, string>();
  const [restorer] = await db
    .select({ email: userTable.email, role: userTable.role })
    .from(userTable)
    .where(eq(userTable.id, options.restorerId))
    .limit(1);
  const restorerEmail = restorer?.email.toLowerCase() ?? null;
  // Read again now: the restore may run a while after the request, and an
  // admin who lost the role meanwhile must not bring other accounts along.
  const instanceAdmin = options.instanceAdmin && restorer?.role === "admin";
  const others: { id: string; email: string; role: string }[] = [];
  for (const person of archive.manifest.people) {
    personNames.set(person.id, person.name);
    const email = person.email?.toLowerCase() ?? null;
    if (email && email === restorerEmail) {
      people.set(person.id, options.restorerId);
    } else if (email && instanceAdmin) {
      others.push({ id: person.id, email, role: person.role });
    }
  }
  if (others.length > 0) {
    const emails = [...new Set(others.map((other) => other.email))];
    const found: { id: string; email: string }[] = [];
    for (let index = 0; index < emails.length; index += 500) {
      const slice = emails.slice(index, index + 500);
      found.push(
        ...(await db
          .select({ id: userTable.id, email: userTable.email })
          .from(userTable)
          .where(
            sql`lower(${userTable.email}) in (${sql.join(
              slice.map((email) => sql`${email}`),
              sql`, `,
            )}) and ${userTable.kind} = 'human'`,
          )),
      );
    }
    const operators = new Set(
      found.length > 0
        ? (
            await db
              .select({ userId: floorOperatorTable.userId })
              .from(floorOperatorTable)
              .where(
                inArray(
                  floorOperatorTable.userId,
                  found.map((user) => user.id),
                ),
              )
          ).map((row) => row.userId)
        : [],
    );
    const byEmail = new Map(
      found
        .filter((user) => !operators.has(user.id))
        .map((user) => [user.email.toLowerCase(), user.id]),
    );
    for (const other of others) {
      const userId = byEmail.get(other.email);
      if (!userId || userId === options.restorerId) continue;
      people.set(other.id, userId);
      // Nobody else becomes an owner through a restore.
      const roles = splitRoles(other.role).map((role) =>
        role === "owner" ? "admin" : role,
      );
      joinRoles.set(userId, [...new Set(roles)].join(",") || "member");
    }
  }
  return { people, personNames, joinRoles };
}

/** Gives every row of the archive its new id. Reads every data file. */
async function plan(
  archive: BackupArchive,
  options: RestoreOptions,
): Promise<Plan> {
  const shapes = backupShapes();
  const workspaceId = createId();
  const { people, personNames, joinRoles } = await mapPeople(archive, options);
  const ids = new Map<string, Map<string, string>>();
  const rewrite = new Map<string, string>();
  rewrite.set(archive.manifest.workspace.id, workspaceId);
  for (const [old, next] of people) rewrite.set(old, next);
  for (const shape of shapes) {
    if (!shape.ownsIds || !shape.primaryKey) continue;
    const key = shape.primaryKey.name;
    const map = new Map<string, string>();
    for await (const rows of readTableRows(archive, shape.name)) {
      for (const row of rows) {
        const old = row[key];
        if (typeof old !== "string" || old.length > 128 || map.has(old)) {
          continue;
        }
        const next = createId();
        map.set(old, next);
        rewrite.set(old, next);
      }
    }
    ids.set(shape.name, map);
  }
  return {
    shapes,
    byName: new Map(shapes.map((shape) => [shape.name, shape])),
    order: new Map(shapes.map((shape, index) => [shape.name, index])),
    workspaceId,
    oldWorkspaceId: archive.manifest.workspace.id,
    restorerId: options.restorerId,
    people,
    personNames,
    ids,
    rewrite,
    lost: new Set(),
    joinRoles,
  };
}

/** The new value of a reference to `table.column`, or null. */
function resolveRow(
  plan: Plan,
  table: string,
  column: string,
  old: string,
  depth = 0,
): string | null {
  const target = plan.byName.get(table);
  if (!target || depth > 4) return null;
  if (target.ownsIds && target.primaryKey?.name === column) {
    // Parents come first, so a lost one is known by now: an optional
    // reference to it is cleared instead of costing the child row.
    if (plan.lost.has(old)) return null;
    return plan.ids.get(table)?.get(old) ?? null;
  }
  const ref = target.refs.get(column);
  if (ref?.kind === "row") {
    return resolveRow(plan, ref.table, ref.column, old, depth + 1);
  }
  if (ref?.kind === "workspace") {
    return old === plan.oldWorkspaceId ? plan.workspaceId : null;
  }
  if (ref?.kind === "person") return plan.people.get(old) ?? null;
  return null;
}

function rewriteValue(column: PgColumn, value: unknown, plan: Plan): unknown {
  if (value === null) return value;
  switch (column.columnType) {
    case "PgText":
    case "PgVarchar":
      return rewriteText(value as string, plan.rewrite);
    case "PgJsonb":
    case "PgJson":
      return rewriteJson(value, plan.rewrite);
    case "PgArray":
      return (value as unknown[]).map((item) =>
        typeof item === "string" ? rewriteText(item, plan.rewrite) : item,
      );
    case "PgCustomColumn":
      return Buffer.isBuffer(value) ? rewriteBytes(value, plan.rewrite) : value;
    default:
      return value;
  }
}

function keepPeople(value: unknown, plan: Plan): unknown {
  if (!Array.isArray(value)) return value;
  return value.flatMap((item) => {
    const next = typeof item === "string" ? plan.people.get(item) : null;
    return next ? [next] : [];
  });
}

/** Table-specific refusals, on the archive row. */
function refuse(shape: TableShape, row: ArchiveRow, plan: Plan): boolean {
  switch (shape.name) {
    case "workspace_role":
      // Owner and guest are compiled in; a stored row must never narrow or
      // widen them.
      return (
        typeof row.role !== "string" ||
        RESERVED_ROLES.has(row.role.toLowerCase())
      );
    case "workspace_app":
      return !(
        isAppKey(row.app_key) && getAppDefinition(row.app_key).available
      );
    case "cost_rate": {
      const subject = row.subject_id;
      if (row.subject_type === "member") {
        return typeof subject !== "string" || !plan.people.has(subject);
      }
      if (row.subject_type === "work_center") {
        return typeof subject !== "string" || !plan.rewrite.has(subject);
      }
      return false;
    }
    case "item_configuration":
      return !restorableConfiguration(
        row,
        (id) => !plan.lost.has(id) && plan.ids.get("item")?.has(id) === true,
      );
    default:
      return false;
  }
}

type Transformed = {
  values: Record<string, unknown>;
  newId: string | null;
  oldId: string | null;
  deferred: { column: string; value: string }[];
  attributed: number;
  cleared: number;
};

/** One archive row as the new workspace's row, or a Skip. */
function transformRow(
  shape: TableShape,
  row: ArchiveRow,
  plan: Plan,
): Transformed | Skip {
  const { entry } = shape;
  if (refuse(shape, row, plan)) return new Skip("rejected");
  const dropped = new Set(entry.drop ?? []);
  const values: Record<string, unknown> = {};
  const deferred: { column: string; value: string }[] = [];
  let attributed = 0;
  let cleared = 0;
  let author: string | null = null;
  let newId: string | null = null;
  let oldId: string | null = null;
  const property = (name: string) => entry.properties.get(name) ?? name;

  for (const column of shape.columns) {
    if (!isSupportedColumn(column) || dropped.has(column.name)) continue;
    if (!Object.hasOwn(row, column.name)) continue;
    let value: unknown;
    try {
      value = decodeValue(column, row[column.name]);
    } catch (error) {
      if (error instanceof BadValue) return new Skip("badValue");
      throw error;
    }
    const key = property(column.name);
    if (shape.ownsIds && column === shape.primaryKey) {
      const next =
        typeof value === "string"
          ? plan.ids.get(shape.name)?.get(value)
          : undefined;
      if (!next) return new Skip("badValue");
      values[key] = next;
      newId = next;
      oldId = value as string;
      continue;
    }
    const ref = shape.refs.get(column.name);
    if (ref) {
      if (value === null) {
        values[key] = null;
        continue;
      }
      const old = String(value);
      let mapped: string | null = null;
      if (ref.kind === "workspace") mapped = plan.workspaceId;
      else if (ref.kind === "person") mapped = plan.people.get(old) ?? null;
      else if (ref.kind === "row") {
        mapped = resolveRow(plan, ref.table, ref.column, old);
      }
      if (mapped === null) {
        if (ref.kind === "person") {
          if (entry.authorName?.person === column.name) {
            author = plan.personNames.get(old) ?? null;
          }
          if (!column.notNull) {
            values[key] = null;
            cleared += 1;
            continue;
          }
          if (entry.needsPerson?.includes(column.name)) {
            return new Skip("missingPerson");
          }
          values[key] = plan.restorerId;
          attributed += 1;
          continue;
        }
        if (!column.notNull) {
          values[key] = null;
          cleared += 1;
          continue;
        }
        return new Skip("missingParent");
      }
      if (
        ref.kind === "row" &&
        !column.notNull &&
        shape.primaryKey &&
        isDeferred(shape, column.name, plan.order)
      ) {
        values[key] = null;
        deferred.push({ column: column.name, value: mapped });
        continue;
      }
      if (shape.primaryKey === column) newId = mapped;
      values[key] = mapped;
      continue;
    }
    if (entry.strictIds?.includes(column.name)) {
      if (value === null && !column.notNull) {
        values[key] = null;
        continue;
      }
      const mapped =
        typeof value === "string" && !plan.lost.has(value)
          ? plan.rewrite.get(value)
          : undefined;
      if (!mapped) return new Skip("missingParent");
      values[key] = mapped;
      continue;
    }
    if (entry.personLists?.includes(column.name)) {
      values[key] = keepPeople(value, plan);
      continue;
    }
    values[key] = rewriteValue(column, value, plan);
  }

  if (author && entry.authorName) {
    const key = property(entry.authorName.name);
    if (values[key] == null) values[key] = author.slice(0, MAX_AUTHOR_NAME);
  }
  for (const [name, source] of Object.entries(entry.repeats ?? {})) {
    if (shape.byName.has(name)) {
      values[property(name)] = values[property(source)] ?? "";
    }
  }
  for (const [name, value] of Object.entries(entry.reset ?? {})) {
    if (shape.byName.has(name)) values[property(name)] = value;
  }
  for (const column of shape.columns) {
    if (!column.notNull || column.hasDefault) continue;
    const value = values[property(column.name)];
    if (value === undefined || value === null) return new Skip("badValue");
  }
  return { values, newId, oldId, deferred, attributed, cleared };
}

function emptyReport(archive: BackupArchive, dryRun: boolean): RestoreReport {
  return {
    dryRun,
    backup: {
      workspaceName: archive.manifest.workspace.name,
      createdAt: archive.manifest.createdAt,
      version: archive.manifest.version,
      includeFiles: archive.manifest.includeFiles,
    },
    tables: [],
    rows: { total: 0, restored: 0, skipped: 0 },
    skipped: {
      missingParent: 0,
      missingPerson: 0,
      missingFile: 0,
      badValue: 0,
      rejected: 0,
    },
    files: { total: 0, restored: 0, missing: 0 },
    people: {
      total: archive.manifest.people.length,
      joined: 0,
      notJoined: archive.manifest.people.length,
    },
    attributedToYou: 0,
    clearedReferences: 0,
    disabledRules: 0,
    unknownTables: archive.unknownTables,
    skippedEntries: archive.skippedEntries,
    workspaceId: null,
  };
}

function totalRows(archive: BackupArchive, plan: Plan) {
  let total = 0;
  for (const shape of plan.shapes) {
    total += archive.manifest.tables[shape.name]?.rows ?? 0;
  }
  return total;
}

function safeTimeZone(zone: string | undefined): string {
  if (!zone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

function slugBase(name: string): string {
  return (
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "workspace"
  );
}

type Writer = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function createWorkspaceRow(
  tx: Writer,
  archive: BackupArchive,
  plan: Plan,
  name: string,
) {
  const source = archive.manifest.workspace;
  const slug = `${slugBase(name)}-${createId().slice(0, 8)}`;
  await tx.insert(workspaceTable).values({
    id: plan.workspaceId,
    name,
    slug,
    description: source.description ?? null,
    timezone: safeTimeZone(source.timezone),
    workingDays: source.workingDays ?? [1, 2, 3, 4, 5],
    holidays: source.holidays ?? [],
    // Public pages and A2A start off: the owner turns them on again.
    allowPublicPages: false,
    allowA2a: false,
    kind:
      source.kind === "projects" || source.kind === "manufacturing"
        ? source.kind
        : "both",
    memberEmailVisibility:
      source.memberEmailVisibility === "admins" ? "admins" : "everyone",
    createdAt: new Date(),
  });
}

/** Inserts rows in savepoints; a refused batch is retried row by row. */
async function insertRows(
  tx: Writer,
  shape: TableShape,
  rows: Transformed[],
): Promise<Transformed[]> {
  const written: Transformed[] = [];
  for (let index = 0; index < rows.length; index += INSERT_BATCH) {
    const batch = rows.slice(index, index + INSERT_BATCH);
    try {
      await tx.transaction(async (savepoint) => {
        await savepoint
          .insert(shape.entry.table)
          .values(batch.map((row) => row.values) as never);
      });
      written.push(...batch);
    } catch {
      for (const row of batch) {
        try {
          await tx.transaction(async (savepoint) => {
            await savepoint
              .insert(shape.entry.table)
              .values(row.values as never);
          });
          written.push(row);
        } catch {
          // Counted by the caller as rejected.
        }
      }
    }
  }
  return written;
}

type Patch = { table: string; id: string; column: string; value: string };

/** Drops parent links that would make a loop (a page inside itself). */
export function breakCycles(patches: Patch[]): Patch[] {
  const parent = new Map<string, string>();
  for (const patch of patches) parent.set(patch.id, patch.value);
  const looping = new Set<string>();
  for (const start of parent.keys()) {
    const seen = new Set<string>();
    let node: string | undefined = start;
    while (node && parent.has(node) && !seen.has(node)) {
      seen.add(node);
      node = parent.get(node);
    }
    // Only rows on the loop itself; a row hanging below a loop keeps its
    // parent.
    if (node === start) looping.add(start);
  }
  return patches.filter((patch) => !looping.has(patch.id));
}

async function applyPatches(tx: Writer, plan: Plan, patches: Patch[]) {
  const groups = new Map<string, Patch[]>();
  for (const patch of patches) {
    const key = `${patch.table}\u0000${patch.column}`;
    const list = groups.get(key) ?? [];
    list.push(patch);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    const first = list[0];
    if (!first) continue;
    const shape = plan.byName.get(first.table);
    if (!shape?.primaryKey) continue;
    const ref = shape.refs.get(first.column);
    const safe =
      ref?.kind === "row" && ref.table === shape.name
        ? breakCycles(list)
        : list;
    for (let index = 0; index < safe.length; index += PATCH_BATCH) {
      const batch = safe.slice(index, index + PATCH_BATCH);
      const values = sql.join(
        batch.map((patch) => sql`(${patch.id}, ${patch.value})`),
        sql`, `,
      );
      const statement: SQL = sql`update ${sql.identifier(shape.name)} set ${sql.identifier(first.column)} = v.val from (values ${values}) as v(id, val) where ${sql.identifier(shape.name)}.${sql.identifier(shape.primaryKey.name)} = v.id`;
      try {
        await tx.transaction(async (savepoint) => {
          await savepoint.execute(statement);
        });
      } catch {
        // One by one: a link to a row that was refused stays empty.
        for (const patch of batch) {
          await tx
            .transaction(async (savepoint) => {
              await savepoint.execute(
                sql`update ${sql.identifier(shape.name)} set ${sql.identifier(first.column)} = ${patch.value} where ${sql.identifier(shape.primaryKey?.name ?? "id")} = ${patch.id}`,
              );
            })
            .catch(() => undefined);
        }
      }
    }
  }
}

async function finishMembership(tx: Writer, plan: Plan) {
  const existing = await tx
    .select({ role: workspaceRoleTable.role })
    .from(workspaceRoleTable)
    .where(eq(workspaceRoleTable.workspaceId, plan.workspaceId));
  const taken = new Set(existing.map((row) => row.role));
  const now = new Date();
  const missing = DEFAULT_ROLE_NAMES.filter((name) => !taken.has(name));
  if (missing.length > 0) {
    await tx.insert(workspaceRoleTable).values(
      missing.map((name) => ({
        workspaceId: plan.workspaceId,
        role: name,
        permission: JSON.stringify(defaultRolePayloads[name]),
        createdAt: now,
        updatedAt: now,
      })),
    );
  }
  // Last, so the workspace shows up for nobody before it is complete.
  await tx.insert(workspaceUserTable).values([
    {
      workspaceId: plan.workspaceId,
      userId: plan.restorerId,
      role: "owner",
      joinedAt: now,
    },
    ...[...plan.joinRoles.entries()].map(([userId, role]) => ({
      workspaceId: plan.workspaceId,
      userId,
      role,
      joinedAt: now,
    })),
  ]);
}

/**
 * Reads the archive and, unless it is a dry run, writes it into a new
 * workspace. Returns the report either way. Throws RestoreFailure for an
 * archive it can't use.
 */
export async function runRestore(
  archive: BackupArchive,
  options: RestoreOptions,
): Promise<RestoreReport> {
  const report = emptyReport(archive, options.dryRun);
  const planned = await plan(archive, options);
  const joined = new Set(planned.people.values()).size;
  report.people.joined = joined;
  report.people.notJoined = Math.max(0, report.people.total - joined);
  const total = totalRows(archive, planned);
  report.rows.total = total;
  let done = 0;
  const canStore = storageDriver() !== "none";
  const stored: string[] = [];

  const visit = async (tx: Writer | null) => {
    const lose = (shape: TableShape, id: unknown) => {
      if (shape.ownsIds && typeof id === "string") planned.lost.add(id);
    };
    if (tx) {
      await createWorkspaceRow(tx, archive, planned, options.workspaceName);
    }
    const patches: Patch[] = [];
    for (const shape of planned.shapes) {
      await options.checkpoint?.();
      const line = { name: shape.name, rows: 0, restored: 0, skipped: 0 };
      for await (const rows of readTableRows(archive, shape.name)) {
        const ready: Transformed[] = [];
        for (const row of rows) {
          line.rows += 1;
          const result = transformRow(shape, row, planned);
          if (result instanceof Skip) {
            line.skipped += 1;
            report.skipped[result.reason] += 1;
            if (shape.primaryKey) lose(shape, row[shape.primaryKey.name]);
            continue;
          }
          const file = shape.entry.file;
          if (file) {
            report.files.total += 1;
            const entry = result.oldId
              ? archive.files.get(`${shape.name}/${entrySegment(result.oldId)}`)
              : undefined;
            if (!entry || !canStore || !result.newId) {
              report.files.missing += 1;
              line.skipped += 1;
              report.skipped.missingFile += 1;
              lose(shape, result.oldId);
              continue;
            }
            if (tx) {
              const bytes = await archive.zip.read(entry);
              const nameColumn = file.name ? row[file.name] : null;
              const fileName =
                sanitizePathSegment(
                  typeof nameColumn === "string" ? nameColumn : "file",
                ).slice(-120) || "file";
              const objectKey = buildPrivateObjectKey(
                [
                  "workspace",
                  planned.workspaceId,
                  "restored",
                  shape.name,
                  result.newId,
                  fileName,
                ].join("/"),
              );
              const type = file.type ? row[file.type] : null;
              await putPrivateObject(
                objectKey,
                bytes,
                typeof type === "string" && type
                  ? type
                  : "application/octet-stream",
              );
              stored.push(objectKey);
              result.values[shape.entry.properties.get(file.key) ?? file.key] =
                objectKey;
              if (file.size) {
                result.values[
                  shape.entry.properties.get(file.size) ?? file.size
                ] = bytes.length;
              }
            }
          }
          ready.push(result);
        }
        const written = tx ? await insertRows(tx, shape, ready) : ready;
        const refused = ready.length - written.length;
        const kept = new Set(written);
        for (const row of refused > 0 ? ready : []) {
          if (!kept.has(row)) lose(shape, row.oldId);
        }
        if (tx && refused > 0 && shape.entry.file) {
          // A file whose row the database refused has nothing to belong to.
          const keyProperty =
            shape.entry.properties.get(shape.entry.file.key) ??
            shape.entry.file.key;
          for (const row of ready) {
            const key = row.values[keyProperty];
            if (kept.has(row) || typeof key !== "string") continue;
            await deleteS3Object(key).catch(() => undefined);
          }
        }
        line.skipped += refused;
        report.skipped.rejected += refused;
        if (shape.entry.file) {
          report.files.missing += refused;
          report.files.restored += written.length;
        }
        for (const row of written) {
          line.restored += 1;
          report.attributedToYou += row.attributed;
          report.clearedReferences += row.cleared;
          if (shape.entry.reset && "enabled" in shape.entry.reset) {
            report.disabledRules += 1;
          }
          if (row.newId) {
            for (const link of row.deferred) {
              patches.push({
                table: shape.name,
                id: row.newId,
                column: link.column,
                value: link.value,
              });
            }
          }
        }
        done += rows.length;
        options.progress?.(done, total);
      }
      if (line.rows > 0) report.tables.push(line);
    }
    if (tx) {
      await applyPatches(tx, planned, patches);
      await finishMembership(tx, planned);
    }
  };

  if (options.dryRun) {
    await visit(null);
  } else {
    try {
      await db.transaction(async (tx) => visit(tx));
    } catch (error) {
      // The transaction rolled back; the files it stored go too.
      for (const key of stored) {
        await deleteS3Object(key).catch(() => undefined);
      }
      throw error;
    }
    report.workspaceId = planned.workspaceId;
  }
  report.rows.restored = report.tables.reduce(
    (sum, line) => sum + line.restored,
    0,
  );
  report.rows.skipped = report.tables.reduce(
    (sum, line) => sum + line.skipped,
    0,
  );
  return report;
}
