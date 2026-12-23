import { getTableConfig, type PgColumn } from "drizzle-orm/pg-core";
import { type ResolvedEntry, resolvedCatalog } from "./catalog";

// The shape of every backed-up table as restore needs it: its own id, what
// each column refers to, and an order in which parents come first.

export type ColumnRef =
  | { kind: "workspace" }
  | { kind: "person" }
  | { kind: "row"; table: string; column: string }
  /** A table outside the backup: cleared, or the row is left out. */
  | { kind: "outside"; table: string };

export type TableShape = {
  entry: ResolvedEntry;
  name: string;
  columns: PgColumn[];
  byName: Map<string, PgColumn>;
  /** The one-column primary key, when there is one. */
  primaryKey: PgColumn | null;
  /**
   * True when restore makes new ids for this table; false when its key is
   * itself a reference (a settings row keyed by workspace, a side table
   * keyed by its task) or a composite of references.
   */
  ownsIds: boolean;
  refs: Map<string, ColumnRef>;
};

function shapeOf(entry: ResolvedEntry): TableShape {
  const config = getTableConfig(entry.table);
  const columns = config.columns as PgColumn[];
  const refs = new Map<string, ColumnRef>();
  for (const foreignKey of config.foreignKeys) {
    const reference = foreignKey.reference();
    // Composite keys are not used by backed-up tables; a test guards it.
    const [local] = reference.columns;
    const [foreign] = reference.foreignColumns;
    if (!local || !foreign) continue;
    const target = getTableConfig(reference.foreignTable).name;
    let ref: ColumnRef;
    if (target === "workspace") ref = { kind: "workspace" };
    else if (target === "user") ref = { kind: "person" };
    else ref = { kind: "row", table: target, column: foreign.name };
    refs.set(local.name, ref);
  }
  const primary = columns.filter((column) => column.primary);
  const primaryKey =
    primary.length === 1 && config.primaryKeys.length === 0
      ? (primary[0] ?? null)
      : null;
  return {
    entry,
    name: entry.name,
    columns,
    byName: new Map(columns.map((column) => [column.name, column])),
    primaryKey,
    ownsIds: Boolean(primaryKey && !refs.has(primaryKey.name)),
    refs,
  };
}

let cached: TableShape[] | null = null;

/** The backed-up tables, parents before children where possible. */
export function backupShapes(): TableShape[] {
  if (cached) return cached;
  const shapes = resolvedCatalog().map(shapeOf);
  const names = new Set(shapes.map((shape) => shape.name));
  for (const shape of shapes) {
    for (const [column, ref] of shape.refs) {
      if (ref.kind === "row" && !names.has(ref.table)) {
        shape.refs.set(column, { kind: "outside", table: ref.table });
      }
    }
  }
  cached = sortByReferences(shapes);
  return cached;
}

export function forgetBackupShapes() {
  cached = null;
}

/**
 * Kahn's order over required references; nullable ones may point forward
 * (they are filled in after every table is written), which breaks cycles.
 */
function sortByReferences(shapes: TableShape[]): TableShape[] {
  const placed = new Set<string>();
  const out: TableShape[] = [];
  const needs = (shape: TableShape, requiredOnly: boolean) =>
    [...shape.refs.entries()].flatMap(([column, ref]) => {
      if (ref.kind !== "row" || ref.table === shape.name) return [];
      if (requiredOnly && !shape.byName.get(column)?.notNull) return [];
      return [ref.table];
    });
  const ready = (shape: TableShape, requiredOnly: boolean) =>
    !placed.has(shape.name) &&
    needs(shape, requiredOnly).every((name) => placed.has(name));
  while (out.length < shapes.length) {
    // Every parent placed first; only when nothing is, one table whose
    // required parents are (its optional ones are filled in afterwards).
    const next =
      shapes.find((shape) => ready(shape, false)) ??
      shapes.find((shape) => ready(shape, true));
    if (!next) {
      const stuck = shapes
        .filter((shape) => !placed.has(shape.name))
        .map((shape) => shape.name);
      throw new Error(
        `Backup tables reference each other: ${stuck.join(", ")}`,
      );
    }
    out.push(next);
    placed.add(next.name);
  }
  return out;
}

/** Whether `column` of `shape` must be filled in after every insert. */
export function isDeferred(
  shape: TableShape,
  column: string,
  order: ReadonlyMap<string, number>,
): boolean {
  const ref = shape.refs.get(column);
  if (ref?.kind !== "row") return false;
  if (ref.table === shape.name) return true;
  return (order.get(ref.table) ?? -1) >= (order.get(shape.name) ?? 0);
}
