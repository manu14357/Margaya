import * as Y from "yjs";
import {
  type DatabaseData,
  type DatabaseProperty,
  type DatabaseRow,
  type DatabaseView,
  normalizeDatabase,
} from "./model.js";

// Where a page's databases live in its Yjs document. The block in the page
// body only holds the database id; the data sits in a top-level map next to
// the body, split into nested maps down to single cells, so two people
// editing different cells, rows, columns or views never overwrite each
// other. Only a write to the same key (one cell, one view setting) is
// last-writer-wins.
//
//   databases (Y.Map)            id -> database
//     database (Y.Map)           title, version
//       properties (Y.Map)       property id -> Y.Map
//         property (Y.Map)       name, type, position, numberFormat, currency
//           options (Y.Map)      option id -> { name, color, position }
//       rows (Y.Map)             row id -> Y.Map
//         row (Y.Map)            position, createdAt, createdBy, pageId
//           cells (Y.Map)        property id -> value
//       views (Y.Map)            view id -> Y.Map
//         view (Y.Map)           name, type, position, filter, sorts, ...
//           columns (Y.Map)      property id -> { width, hidden, ... }
//       people (Y.Map)           user id -> display name

/** The top-level map of a page's Yjs document holding its databases. */
export const DATABASES_FIELD = "margaya-databases";

type YMap = Y.Map<unknown>;

export function databasesMap(doc: Y.Doc): YMap {
  return doc.getMap(DATABASES_FIELD);
}

function childMap(parent: YMap, key: string): YMap {
  const existing = parent.get(key);
  if (existing instanceof Y.Map) return existing as YMap;
  const created = new Y.Map<unknown>();
  parent.set(key, created);
  return created;
}

function readChild(parent: YMap, key: string): YMap | null {
  const value = parent.get(key);
  return value instanceof Y.Map ? (value as YMap) : null;
}

function plainEntries(map: YMap | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!map) return out;
  for (const [key, value] of map.entries()) {
    out[key] = value instanceof Y.AbstractType ? value.toJSON() : value;
  }
  return out;
}

/** The child maps of `map`, each with its key. */
function mapEntries(map: YMap | null): [string, YMap][] {
  if (!map) return [];
  return [...map.entries()].filter(
    (entry): entry is [string, YMap] => entry[1] instanceof Y.Map,
  );
}

/** Whether the page's doc holds a database with this id. */
export function hasDatabase(doc: Y.Doc, id: string): boolean {
  return databasesMap(doc).get(id) instanceof Y.Map;
}

/** The database stored under `id`, normalized; null when there is none. */
export function readDatabase(doc: Y.Doc, id: string): DatabaseData | null {
  const root = readChild(databasesMap(doc), id);
  if (!root) return null;
  return readDatabaseMap(root);
}

function readDatabaseMap(root: YMap): DatabaseData {
  const properties = mapEntries(readChild(root, "properties")).map(
    ([id, map]) => ({
      ...plainEntries(map),
      id,
      options: Object.entries(plainEntries(readChild(map, "options"))).map(
        ([optionId, option]) => ({ ...(option as object), id: optionId }),
      ),
    }),
  );
  const rows = mapEntries(readChild(root, "rows")).map(([id, map]) => ({
    ...plainEntries(map),
    id,
    cells: plainEntries(readChild(map, "cells")),
  }));
  const views = mapEntries(readChild(root, "views")).map(([id, map]) => ({
    ...plainEntries(map),
    id,
    columns: plainEntries(readChild(map, "columns")),
  }));
  return normalizeDatabase({
    version: 1,
    title: root.get("title"),
    properties,
    rows,
    views,
    people: plainEntries(readChild(root, "people")),
  });
}

// ---------------------------------------------------------------------------
// Writing: a structural diff, so only keys whose value changed are written.

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function setIfChanged(map: YMap, key: string, value: unknown) {
  if (value === undefined || value === null) {
    if (map.has(key)) map.delete(key);
    return;
  }
  const current = map.get(key);
  if (current instanceof Y.AbstractType || !same(current, value)) {
    map.set(key, value);
  }
}

/** Plain-valued map `map` becomes exactly `values`. */
function syncPlainMap(map: YMap, values: Record<string, unknown>) {
  for (const key of [...map.keys()]) {
    if (!(key in values)) map.delete(key);
  }
  for (const [key, value] of Object.entries(values)) {
    setIfChanged(map, key, value);
  }
}

/** Keyed child maps of `parent[key]` become exactly `items`. */
function syncKeyedMaps<T extends { id: string }>(
  parent: YMap,
  key: string,
  items: T[],
  write: (map: YMap, item: T) => void,
) {
  const map = childMap(parent, key);
  const ids = new Set(items.map((item) => item.id));
  for (const id of [...map.keys()]) {
    if (!ids.has(id)) map.delete(id);
  }
  for (const item of items) write(childMap(map, item.id), item);
}

function writeProperty(map: YMap, property: DatabaseProperty) {
  setIfChanged(map, "name", property.name);
  setIfChanged(map, "type", property.type);
  setIfChanged(map, "position", property.position);
  setIfChanged(map, "numberFormat", property.numberFormat);
  setIfChanged(map, "currency", property.currency);
  syncPlainMap(
    childMap(map, "options"),
    Object.fromEntries(
      property.options.map(({ id, ...option }) => [id, option]),
    ),
  );
}

function writeRow(map: YMap, row: DatabaseRow) {
  setIfChanged(map, "position", row.position);
  setIfChanged(map, "createdAt", row.createdAt);
  setIfChanged(map, "createdBy", row.createdBy);
  setIfChanged(map, "pageId", row.pageId);
  syncPlainMap(childMap(map, "cells"), row.cells);
}

function writeView(map: YMap, view: DatabaseView) {
  setIfChanged(map, "name", view.name);
  setIfChanged(map, "type", view.type);
  setIfChanged(map, "position", view.position);
  setIfChanged(map, "filter", view.filter);
  setIfChanged(map, "sorts", view.sorts);
  setIfChanged(map, "groupBy", view.groupBy);
  setIfChanged(map, "dateProperty", view.dateProperty);
  setIfChanged(map, "endDateProperty", view.endDateProperty);
  syncPlainMap(childMap(map, "columns"), view.columns);
}

/**
 * Makes the database stored under `id` exactly `data` (normalized first),
 * writing only what differs from what is stored, in one transaction.
 */
export function writeDatabase(
  doc: Y.Doc,
  id: string,
  data: DatabaseData,
  origin: unknown = null,
): void {
  const next = normalizeDatabase(data);
  doc.transact(() => {
    const root = childMap(databasesMap(doc), id);
    setIfChanged(root, "version", next.version);
    setIfChanged(root, "title", next.title);
    syncKeyedMaps(root, "properties", next.properties, writeProperty);
    syncKeyedMaps(root, "rows", next.rows, writeRow);
    syncKeyedMaps(root, "views", next.views, writeView);
    syncPlainMap(childMap(root, "people"), next.people);
  }, origin);
}

/**
 * Applies `change` to the stored database: reads the current data (so
 * changes from others are kept), lets `change` return the next data, and
 * writes only the difference.
 */
export function updateDatabase(
  doc: Y.Doc,
  id: string,
  change: (data: DatabaseData) => DatabaseData,
  origin: unknown = null,
): void {
  const current = readDatabase(doc, id) ?? normalizeDatabase({});
  writeDatabase(doc, id, change(current), origin);
}

/** Calls `listener` after any change to the database stored under `id`. */
export function observeDatabase(
  doc: Y.Doc,
  id: string,
  listener: () => void,
): () => void {
  const map = databasesMap(doc);
  let observed: YMap | null = null;
  const onDeep = () => listener();
  const attach = () => {
    const next = readChild(map, id);
    if (next === observed) return;
    observed?.unobserveDeep(onDeep);
    observed = next;
    observed?.observeDeep(onDeep);
  };
  const onTop = (event: Y.YMapEvent<unknown>) => {
    if (!event.keysChanged.has(id)) return;
    attach();
    listener();
  };
  attach();
  map.observe(onTop);
  return () => {
    map.unobserve(onTop);
    observed?.unobserveDeep(onDeep);
  };
}
