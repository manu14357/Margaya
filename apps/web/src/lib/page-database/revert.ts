import type { DatabaseData } from "@margaya/editor-schema";

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The fields a change touched and nobody touched since, as they were. */
function revertFields<T extends object>(now: T, before: T, after: T): T {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<
    keyof T
  >;
  const next = { ...now };
  for (const key of keys) {
    if (same(before[key], after[key]) || !same(now[key], after[key])) continue;
    if (key in before) next[key] = before[key];
    else delete next[key];
  }
  return next;
}

type Item = { id: string };

/** Items the change removed come back; changed ones revert field by field. */
function revertList<T extends Item>(
  now: T[],
  before: T[],
  after: T[],
  revertItem: (now: T, before: T, after: T) => T = revertFields,
): T[] {
  const was = new Map(before.map((item) => [item.id, item]));
  const became = new Map(after.map((item) => [item.id, item]));
  const present = new Set(now.map((item) => item.id));
  return [
    ...now.map((item) => {
      const old = was.get(item.id);
      const changed = became.get(item.id);
      return old && changed ? revertItem(item, old, changed) : item;
    }),
    ...before.filter((item) => !became.has(item.id) && !present.has(item.id)),
  ];
}

/**
 * Takes one change back and keeps every edit made since, by anyone: what the
 * change removed returns, and what it altered goes back unless it was altered
 * again.
 */
export function revertChange(
  now: DatabaseData,
  before: DatabaseData,
  after: DatabaseData,
): DatabaseData {
  return {
    ...now,
    properties: revertList(now.properties, before.properties, after.properties),
    rows: revertList(
      now.rows,
      before.rows,
      after.rows,
      (row, old, changed) => ({
        ...row,
        cells: revertFields(row.cells, old.cells, changed.cells),
      }),
    ),
    views: revertList(now.views, before.views, after.views),
  };
}
