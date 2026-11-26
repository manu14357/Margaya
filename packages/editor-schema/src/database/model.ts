// The data held by a database block in a page: its properties (columns),
// rows and saved views. Everything here is plain JSON, so the same shape
// travels as a node attribute, inside markdown and inside the page's Yjs
// document (see yjs.ts). `normalizeDatabase` is the only way in: anything
// read from outside goes through it, so callers can trust the shape.

export const DATABASE_PROPERTY_TYPES = [
  "title",
  "text",
  "number",
  "select",
  "multiSelect",
  "checkbox",
  "date",
  "progress",
  "url",
  "member",
  "createdTime",
] as const;

export type DatabasePropertyType = (typeof DATABASE_PROPERTY_TYPES)[number];

export const DATABASE_NUMBER_FORMATS = [
  "plain",
  "percent",
  "currency",
] as const;
export type DatabaseNumberFormat = (typeof DATABASE_NUMBER_FORMATS)[number];

export const DATABASE_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "INR",
  "JPY",
  "CNY",
] as const;
export type DatabaseCurrency = (typeof DATABASE_CURRENCIES)[number];

export const DATABASE_OPTION_COLORS = [
  "gray",
  "green",
  "blue",
  "purple",
  "pink",
  "orange",
  "teal",
  "red",
  "indigo",
] as const;
export type DatabaseOptionColor = (typeof DATABASE_OPTION_COLORS)[number];

export const DATABASE_VIEW_TYPES = ["table", "kanban", "calendar"] as const;
export type DatabaseViewType = (typeof DATABASE_VIEW_TYPES)[number];

export const DATABASE_FILTER_OPERATORS = [
  "is",
  "isNot",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
  "before",
  "after",
  "on",
  "checked",
  "unchecked",
  "isAnyOf",
  "isNoneOf",
  "containsAny",
  "containsAll",
  "containsNone",
  "notContainsAll",
  "isEmpty",
  "isNotEmpty",
] as const;
export type DatabaseFilterOperator = (typeof DATABASE_FILTER_OPERATORS)[number];

export const DATABASE_STATS = [
  "count",
  "countValues",
  "countEmpty",
  "countNotEmpty",
  "countUnique",
  "percentEmpty",
  "percentNotEmpty",
  "sum",
  "average",
  "median",
  "min",
  "max",
  "range",
  "countChecked",
  "countUnchecked",
  "percentChecked",
] as const;
export type DatabaseStat = (typeof DATABASE_STATS)[number];

export const DATABASE_DATE_BUCKETS = ["day", "week", "month", "year"] as const;
export type DatabaseDateBucket = (typeof DATABASE_DATE_BUCKETS)[number];

export const DATABASE_LIMITS = {
  properties: 100,
  rows: 2000,
  views: 20,
  options: 200,
  /** Characters in a text, title or URL cell, or a name. */
  text: 10_000,
  name: 200,
  /** Filter conditions across the whole tree, and its nesting depth. */
  conditions: 50,
  filterDepth: 3,
  sorts: 10,
  members: 50,
  columnWidth: { min: 80, max: 800 },
} as const;

export type DatabaseCellValue = string | number | boolean | string[] | null;

export type DatabaseOption = {
  id: string;
  name: string;
  color: DatabaseOptionColor;
  position: number;
};

export type DatabaseProperty = {
  id: string;
  name: string;
  type: DatabasePropertyType;
  position: number;
  /** Numbers only; kept on other types so a round trip of type changes keeps it. */
  numberFormat: DatabaseNumberFormat;
  currency: DatabaseCurrency;
  /** Select and multi-select; kept on other types for the same reason. */
  options: DatabaseOption[];
};

export type DatabaseRow = {
  id: string;
  position: number;
  /** ISO timestamp, the created-time property. */
  createdAt: string;
  createdBy: string | null;
  /** The Margaya page this row opens as, once it has one. */
  pageId: string | null;
  /** Values by property id; created time is never stored here. */
  cells: Record<string, DatabaseCellValue>;
};

export type DatabaseViewColumn = {
  width: number | null;
  hidden: boolean;
  /** Order in this view; null falls back to the property's own position. */
  position: number | null;
  stat: DatabaseStat | null;
};

export type DatabaseFilterCondition = {
  type: "condition";
  id: string;
  propertyId: string;
  operator: DatabaseFilterOperator;
  value: DatabaseCellValue;
};

export type DatabaseFilterGroup = {
  type: "group";
  id: string;
  mode: "and" | "or";
  children: DatabaseFilterNode[];
};

export type DatabaseFilterNode = DatabaseFilterCondition | DatabaseFilterGroup;

export type DatabaseSort = { propertyId: string; direction: "asc" | "desc" };

export type DatabaseGroupBy = {
  propertyId: string;
  hideEmpty: boolean;
  /** Dates only: the bucket rows are grouped into. */
  dateBucket: DatabaseDateBucket;
};

export type DatabaseView = {
  id: string;
  name: string;
  type: DatabaseViewType;
  position: number;
  columns: Record<string, DatabaseViewColumn>;
  filter: DatabaseFilterGroup;
  sorts: DatabaseSort[];
  groupBy: DatabaseGroupBy | null;
  /** Calendar: the date property the month grid places rows by. */
  dateProperty: string | null;
  /**
   * Calendar: a second date property where an entry ends, so it spans the
   * days from its start to its end. Null shows one-day entries.
   */
  endDateProperty: string | null;
};

export type DatabaseData = {
  version: 1;
  title: string;
  properties: DatabaseProperty[];
  rows: DatabaseRow[];
  views: DatabaseView[];
  /**
   * Display names of the people member cells point at, by user id: a
   * snapshot for markdown, search and AI readers, refreshed when a member
   * is set. The editor shows live names.
   */
  people: Record<string, string>;
};

// ---------------------------------------------------------------------------
// Small helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(
  list: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return list.includes(value as T) ? (value as T) : fallback;
}

function clampText(value: unknown, max: number = DATABASE_LIMITS.text): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function validId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

/** A random id for a database, property, row, view or option. */
export function newDatabaseId(): string {
  const bytes = new Uint8Array(9);
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256;
  let id = "";
  for (const byte of bytes) id += (byte % 36).toString(36);
  return id;
}

/** A position between two neighbours (either may be missing). */
export function positionBetween(before?: number | null, after?: number | null) {
  const low = before ?? null;
  const high = after ?? null;
  if (low === null && high === null) return 1;
  if (low === null) return (high as number) - 1;
  if (high === null) return low + 1;
  return (low + high) / 2;
}

/** The position after every item of a list. */
export function positionAfterAll(items: readonly { position: number }[]) {
  let max = 0;
  for (const item of items) max = Math.max(max, item.position);
  return max + 1;
}

function byPosition<T extends { position: number; id: string }>(a: T, b: T) {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` when the value is a real calendar date, else null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === value ? value : null;
}

// ---------------------------------------------------------------------------
// Cells

/** A cell value of the given type, or null when it can't be one. */
export function coerceCell(
  type: DatabasePropertyType,
  value: unknown,
): DatabaseCellValue {
  switch (type) {
    case "title":
    case "text":
    case "url":
      return typeof value === "string" && value !== ""
        ? clampText(value)
        : null;
    case "number":
      return finiteNumber(value);
    case "progress": {
      const number = finiteNumber(value);
      return number === null ? null : Math.min(100, Math.max(0, number));
    }
    case "checkbox":
      return value === true ? true : value === false ? false : null;
    case "select":
      return validId(value) ? value : null;
    case "multiSelect":
    case "member": {
      if (!Array.isArray(value)) return null;
      const ids = [...new Set(value.filter(validId))].slice(
        0,
        type === "member" ? DATABASE_LIMITS.members : DATABASE_LIMITS.options,
      );
      return ids.length > 0 ? ids : null;
    }
    case "date":
      return isoDate(value);
    case "createdTime":
      return null;
  }
}

/** Whether a cell counts as empty (filters, statistics, hide-empty groups). */
export function isEmptyCell(value: DatabaseCellValue | undefined): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** The raw value of a row's property, created time included. */
export function rowValue(
  row: DatabaseRow,
  property: DatabaseProperty,
): DatabaseCellValue {
  if (property.type === "createdTime") return row.createdAt || null;
  return row.cells[property.id] ?? null;
}

// ---------------------------------------------------------------------------
// Normalizing

function normalizeOption(raw: unknown, index: number): DatabaseOption | null {
  if (!isRecord(raw) || !validId(raw.id)) return null;
  return {
    id: raw.id,
    name: clampText(raw.name, DATABASE_LIMITS.name),
    color: oneOf(DATABASE_OPTION_COLORS, raw.color, "gray"),
    position: finiteNumber(raw.position) ?? index + 1,
  };
}

function normalizeProperty(
  raw: unknown,
  index: number,
): DatabaseProperty | null {
  if (!isRecord(raw) || !validId(raw.id)) return null;
  const seen = new Set<string>();
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map(normalizeOption)
    .filter((option): option is DatabaseOption => {
      if (!option || seen.has(option.id)) return false;
      seen.add(option.id);
      return true;
    })
    .slice(0, DATABASE_LIMITS.options)
    .sort(byPosition);
  return {
    id: raw.id,
    name: clampText(raw.name, DATABASE_LIMITS.name),
    type: oneOf(DATABASE_PROPERTY_TYPES, raw.type, "text"),
    position: finiteNumber(raw.position) ?? index + 1,
    numberFormat: oneOf(DATABASE_NUMBER_FORMATS, raw.numberFormat, "plain"),
    currency: oneOf(DATABASE_CURRENCIES, raw.currency, "USD"),
    options,
  };
}

function normalizeRow(
  raw: unknown,
  index: number,
  properties: DatabaseProperty[],
): DatabaseRow | null {
  if (!isRecord(raw) || !validId(raw.id)) return null;
  const cellsIn = isRecord(raw.cells) ? raw.cells : {};
  const cells: Record<string, DatabaseCellValue> = {};
  for (const property of properties) {
    let value = coerceCell(property.type, cellsIn[property.id]);
    if (value !== null && property.type === "select") {
      if (!property.options.some((option) => option.id === value)) value = null;
    }
    if (Array.isArray(value) && property.type === "multiSelect") {
      const known = new Set(property.options.map((option) => option.id));
      const kept = value.filter((id) => known.has(id));
      value = kept.length > 0 ? kept : null;
    }
    if (value !== null) cells[property.id] = value;
  }
  const createdAt =
    typeof raw.createdAt === "string" &&
    !Number.isNaN(Date.parse(raw.createdAt))
      ? raw.createdAt
      : new Date(0).toISOString();
  return {
    id: raw.id,
    position: finiteNumber(raw.position) ?? index + 1,
    createdAt,
    createdBy: validId(raw.createdBy) ? raw.createdBy : null,
    pageId: validId(raw.pageId) ? raw.pageId : null,
    cells,
  };
}

function operatorValue(value: unknown): DatabaseCellValue {
  if (typeof value === "string") return clampText(value);
  if (typeof value === "number") return finiteNumber(value);
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.filter(validId).slice(0, 200);
  return null;
}

function normalizeFilter(
  raw: unknown,
  depth: number,
  budget: { conditions: number },
  propertyIds: Set<string>,
): DatabaseFilterNode | null {
  if (!isRecord(raw)) return null;
  if (raw.type === "condition") {
    if (budget.conditions <= 0) return null;
    if (typeof raw.propertyId !== "string" || !propertyIds.has(raw.propertyId))
      return null;
    budget.conditions -= 1;
    return {
      type: "condition",
      id: validId(raw.id) ? raw.id : newDatabaseId(),
      propertyId: raw.propertyId,
      operator: oneOf(DATABASE_FILTER_OPERATORS, raw.operator, "isNotEmpty"),
      value: operatorValue(raw.value),
    };
  }
  if (raw.type !== "group" || depth > DATABASE_LIMITS.filterDepth) return null;
  const children = (Array.isArray(raw.children) ? raw.children : [])
    .map((child) => normalizeFilter(child, depth + 1, budget, propertyIds))
    .filter((child): child is DatabaseFilterNode => child !== null);
  return {
    type: "group",
    id: validId(raw.id) ? raw.id : newDatabaseId(),
    mode: raw.mode === "or" ? "or" : "and",
    children,
  };
}

export function emptyFilter(): DatabaseFilterGroup {
  return { type: "group", id: "root", mode: "and", children: [] };
}

function normalizeView(
  raw: unknown,
  index: number,
  properties: DatabaseProperty[],
): DatabaseView | null {
  if (!isRecord(raw) || !validId(raw.id)) return null;
  const propertyIds = new Set(properties.map((property) => property.id));
  const columnsIn = isRecord(raw.columns) ? raw.columns : {};
  const columns: Record<string, DatabaseViewColumn> = {};
  for (const [id, column] of Object.entries(columnsIn)) {
    if (!propertyIds.has(id) || !isRecord(column)) continue;
    const width = finiteNumber(column.width);
    columns[id] = {
      width:
        width === null
          ? null
          : Math.round(
              Math.min(
                DATABASE_LIMITS.columnWidth.max,
                Math.max(DATABASE_LIMITS.columnWidth.min, width),
              ),
            ),
      hidden: column.hidden === true,
      position: finiteNumber(column.position),
      stat: DATABASE_STATS.includes(column.stat as DatabaseStat)
        ? (column.stat as DatabaseStat)
        : null,
    };
  }
  const filter = normalizeFilter(
    raw.filter,
    0,
    { conditions: DATABASE_LIMITS.conditions },
    propertyIds,
  );
  const seenSorts = new Set<string>();
  const sorts = (Array.isArray(raw.sorts) ? raw.sorts : [])
    .filter(isRecord)
    .filter((sort) => {
      const id = sort.propertyId;
      if (typeof id !== "string" || !propertyIds.has(id) || seenSorts.has(id))
        return false;
      seenSorts.add(id);
      return true;
    })
    .slice(0, DATABASE_LIMITS.sorts)
    .map(
      (sort): DatabaseSort => ({
        propertyId: sort.propertyId as string,
        direction: sort.direction === "desc" ? "desc" : "asc",
      }),
    );
  const groupIn = isRecord(raw.groupBy) ? raw.groupBy : null;
  const groupBy: DatabaseGroupBy | null =
    groupIn &&
    typeof groupIn.propertyId === "string" &&
    propertyIds.has(groupIn.propertyId)
      ? {
          propertyId: groupIn.propertyId,
          hideEmpty: groupIn.hideEmpty === true,
          dateBucket: oneOf(DATABASE_DATE_BUCKETS, groupIn.dateBucket, "month"),
        }
      : null;
  const dateProperty =
    typeof raw.dateProperty === "string" &&
    properties.some(
      (property) =>
        property.id === raw.dateProperty &&
        (property.type === "date" || property.type === "createdTime"),
    )
      ? raw.dateProperty
      : null;
  const endDateProperty =
    typeof raw.endDateProperty === "string" &&
    raw.endDateProperty !== dateProperty &&
    properties.some(
      (property) =>
        property.id === raw.endDateProperty && property.type === "date",
    )
      ? raw.endDateProperty
      : null;
  return {
    id: raw.id,
    name: clampText(raw.name, DATABASE_LIMITS.name),
    type: oneOf(DATABASE_VIEW_TYPES, raw.type, "table"),
    position: finiteNumber(raw.position) ?? index + 1,
    columns,
    filter:
      filter?.type === "group" ? { ...filter, id: "root" } : emptyFilter(),
    sorts,
    groupBy,
    dateProperty,
    endDateProperty,
  };
}

function uniqueById<T extends { id: string }>(items: (T | null)[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * The canonical database for any input: unknown fields dropped, values
 * coerced to their property's type, exactly one title property (first),
 * at least one view, and lists ordered by position.
 */
export function normalizeDatabase(raw: unknown): DatabaseData {
  const input = isRecord(raw) ? raw : {};
  let properties = uniqueById(
    (Array.isArray(input.properties) ? input.properties : []).map(
      normalizeProperty,
    ),
  )
    .slice(0, DATABASE_LIMITS.properties)
    .sort(byPosition);

  // Exactly one title property, ordered first.
  const titleIndex = properties.findIndex((p) => p.type === "title");
  if (titleIndex === -1) {
    const first = properties[0];
    const position = first ? first.position - 1 : 1;
    properties = [
      {
        id: "title",
        name: "",
        type: "title",
        position,
        numberFormat: "plain",
        currency: "USD",
        options: [],
      },
      ...properties.filter((property) => property.id !== "title"),
    ];
  } else {
    properties = properties.map((property, index) =>
      property.type === "title" && index !== titleIndex
        ? { ...property, type: "text" as const }
        : property,
    );
    const [title] = properties.splice(titleIndex, 1);
    if (title) properties.unshift(title);
  }

  const rows = uniqueById(
    (Array.isArray(input.rows) ? input.rows : []).map((row, index) =>
      normalizeRow(row, index, properties),
    ),
  )
    .slice(0, DATABASE_LIMITS.rows)
    .sort(byPosition);

  let views = uniqueById(
    (Array.isArray(input.views) ? input.views : []).map((view, index) =>
      normalizeView(view, index, properties),
    ),
  )
    .slice(0, DATABASE_LIMITS.views)
    .sort(byPosition);
  if (views.length === 0) views = [defaultView("table", "", "default")];

  const people: Record<string, string> = {};
  if (isRecord(input.people)) {
    for (const [id, name] of Object.entries(input.people)) {
      if (validId(id) && typeof name === "string") {
        people[id] = name.slice(0, DATABASE_LIMITS.name);
      }
    }
  }

  return {
    version: 1,
    title: clampText(input.title, DATABASE_LIMITS.name),
    properties,
    rows,
    views,
    people,
  };
}

export function defaultView(
  type: DatabaseViewType,
  name: string,
  id = newDatabaseId(),
  position = 1,
): DatabaseView {
  return {
    id,
    name,
    type,
    position,
    columns: {},
    filter: emptyFilter(),
    sorts: [],
    groupBy: null,
    dateProperty: null,
    endDateProperty: null,
  };
}

export function newProperty(
  type: DatabasePropertyType,
  name: string,
  position: number,
  id = newDatabaseId(),
): DatabaseProperty {
  return {
    id,
    name,
    type,
    position,
    numberFormat: "plain",
    currency: "USD",
    options: [],
  };
}

export function newRow(
  position: number,
  {
    id = newDatabaseId(),
    now = new Date(),
    createdBy = null,
    cells = {},
  }: {
    id?: string;
    now?: Date;
    createdBy?: string | null;
    cells?: Record<string, DatabaseCellValue>;
  } = {},
): DatabaseRow {
  return {
    id,
    position,
    createdAt: now.toISOString(),
    createdBy,
    pageId: null,
    cells,
  };
}

export type NewDatabaseLabels = {
  /** The title column. */
  name: string;
  status: string;
  statusOptions: [string, string, string];
  date: string;
  view: string;
};

/**
 * A starter database for the slash menu: a title column, a status select
 * (and a date for the calendar) shown in one view of the given type, with
 * no rows: people add and name their own, never meet "Untitled" rows they
 * didn't make. Kanban groups by the status; the calendar by the date.
 */
export function createDatabase(
  type: DatabaseViewType,
  labels: NewDatabaseLabels,
  // Kept for callers that pass who made it; a new database has no rows yet.
  _options: { now?: Date; createdBy?: string | null } = {},
): DatabaseData {
  const colors: DatabaseOptionColor[] = ["gray", "orange", "green"];
  const status: DatabaseProperty = {
    ...newProperty("select", labels.status, 2),
    options: labels.statusOptions.map((name, index) => ({
      id: newDatabaseId(),
      name,
      color: colors[index] ?? "gray",
      position: index + 1,
    })),
  };
  const properties = [newProperty("title", labels.name, 1), status];
  const date = newProperty("date", labels.date, 3);
  if (type === "calendar") properties.push(date);
  const view = defaultView(type, labels.view);
  if (type === "kanban") {
    view.groupBy = {
      propertyId: status.id,
      hideEmpty: false,
      dateBucket: "month",
    };
  }
  if (type === "calendar") view.dateProperty = date.id;
  return normalizeDatabase({
    version: 1,
    title: "",
    properties,
    rows: [],
    views: [view],
    people: {},
  });
}

// ---------------------------------------------------------------------------
// Text

const NUMBER_CACHE = new Map<string, Intl.NumberFormat>();

function numberFormatter(
  locale: string,
  format: DatabaseNumberFormat,
  currency: DatabaseCurrency,
): Intl.NumberFormat {
  const key = `${locale}|${format}|${currency}`;
  let formatter = NUMBER_CACHE.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(
        locale,
        format === "currency"
          ? { style: "currency", currency }
          : { maximumFractionDigits: 6 },
      );
    } catch {
      formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
    }
    NUMBER_CACHE.set(key, formatter);
  }
  return formatter;
}

/**
 * A number as its property shows it. Percent values are stored as the
 * number shown (12.5 is "12.5%").
 */
export function formatDatabaseNumber(
  value: number,
  property: Pick<DatabaseProperty, "numberFormat" | "currency">,
  locale = "en-US",
): string {
  const text = numberFormatter(
    locale,
    property.numberFormat,
    property.currency,
  ).format(value);
  return property.numberFormat === "percent" ? `${text}%` : text;
}

function optionNames(property: DatabaseProperty, ids: string[]): string[] {
  return ids
    .map((id) => property.options.find((option) => option.id === id)?.name)
    .filter((name): name is string => typeof name === "string");
}

/**
 * A cell as plain text, locale-neutral: what markdown, search and AI read.
 * Checkboxes read `[x]` / `[ ]`, dates `YYYY-MM-DD`, people their names.
 */
export function cellText(
  data: Pick<DatabaseData, "people">,
  property: DatabaseProperty,
  row: DatabaseRow,
): string {
  const value = rowValue(row, property);
  switch (property.type) {
    case "title":
    case "text":
    case "url":
      return typeof value === "string" ? value : "";
    case "number":
      return typeof value === "number"
        ? formatDatabaseNumber(value, property)
        : "";
    case "progress":
      return typeof value === "number" ? `${value}%` : "";
    case "checkbox":
      return value === true ? "[x]" : "[ ]";
    case "select":
      return typeof value === "string"
        ? (optionNames(property, [value])[0] ?? "")
        : "";
    case "multiSelect":
      return Array.isArray(value)
        ? optionNames(property, value).join(", ")
        : "";
    case "member":
      return Array.isArray(value)
        ? value
            .map((id) => data.people[id] ?? "")
            .filter(Boolean)
            .join(", ")
        : "";
    case "date":
      return typeof value === "string" ? value : "";
    case "createdTime":
      return typeof value === "string" ? value.slice(0, 10) : "";
  }
}

/**
 * The database as lines of plain text for search: its title, then one line
 * per row with its non-empty values.
 */
export function databasePlainText(data: DatabaseData): string[] {
  const lines: string[] = [];
  if (data.title.trim()) lines.push(data.title.trim());
  for (const row of data.rows) {
    const values = data.properties
      .filter((property) => property.type !== "createdTime")
      .filter((property) => property.type !== "checkbox")
      .map((property) => cellText(data, property, row).trim())
      .filter(Boolean);
    if (values.length > 0) lines.push(values.join(" · "));
  }
  return lines;
}

/** An http(s) or mailto address, the only links a URL cell opens. */
export function isWebUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (/^mailto:[^\s]+$/i.test(value.trim())) return true;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Copy for the public web: no people, no row pages, no author ids. */
export function redactDatabaseForPublic(data: DatabaseData): DatabaseData {
  const memberIds = new Set(
    data.properties.filter((p) => p.type === "member").map((p) => p.id),
  );
  const urlIds = new Set(
    data.properties.filter((p) => p.type === "url").map((p) => p.id),
  );
  return {
    ...data,
    people: {},
    rows: data.rows.map((row) => {
      const cells: Record<string, DatabaseCellValue> = {};
      for (const [id, value] of Object.entries(row.cells)) {
        if (memberIds.has(id)) continue;
        if (urlIds.has(id) && !isWebUrl(value)) continue;
        cells[id] = value;
      }
      return { ...row, createdBy: null, pageId: null, cells };
    }),
  };
}
