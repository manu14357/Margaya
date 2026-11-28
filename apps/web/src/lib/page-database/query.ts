import {
  type DatabaseCellValue,
  type DatabaseData,
  type DatabaseDateBucket,
  type DatabaseFilterCondition,
  type DatabaseFilterGroup,
  type DatabaseFilterNode,
  type DatabaseFilterOperator,
  type DatabaseProperty,
  type DatabasePropertyType,
  type DatabaseRow,
  type DatabaseSort,
  type DatabaseView,
  isEmptyCell,
  newDatabaseId,
  rowValue,
} from "@margaya/editor-schema";

// What a view shows: rows filtered by its AND/OR tree, sorted by its sort
// keys, and split into groups. All pure, so every view type shares it.

// ---------------------------------------------------------------------------
// Filters

const TEXT_OPERATORS: DatabaseFilterOperator[] = [
  "contains",
  "notContains",
  "is",
  "isNot",
  "startsWith",
  "endsWith",
];
const NUMBER_OPERATORS: DatabaseFilterOperator[] = [
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
];
const DATE_OPERATORS: DatabaseFilterOperator[] = ["on", "before", "after"];
const LIST_OPERATORS: DatabaseFilterOperator[] = [
  "containsAny",
  "containsAll",
  "containsNone",
  "notContainsAll",
];
const EMPTY_OPERATORS: DatabaseFilterOperator[] = ["isEmpty", "isNotEmpty"];

/** The operators a property type can be filtered with, the default first. */
export function operatorsFor(
  type: DatabasePropertyType,
): DatabaseFilterOperator[] {
  switch (type) {
    case "title":
    case "text":
    case "url":
      return [...TEXT_OPERATORS, ...EMPTY_OPERATORS];
    case "number":
    case "progress":
      return [...NUMBER_OPERATORS, ...EMPTY_OPERATORS];
    case "date":
      return [...DATE_OPERATORS, ...EMPTY_OPERATORS];
    case "createdTime":
      return DATE_OPERATORS;
    case "checkbox":
      return ["checked", "unchecked"];
    case "select":
      return ["isAnyOf", "isNoneOf", ...EMPTY_OPERATORS];
    case "multiSelect":
    case "member":
      return [...LIST_OPERATORS, ...EMPTY_OPERATORS];
  }
}

/** Operators that take no value. */
export function operatorTakesValue(operator: DatabaseFilterOperator) {
  return !["isEmpty", "isNotEmpty", "checked", "unchecked"].includes(operator);
}

export function newCondition(
  property: DatabaseProperty,
): DatabaseFilterCondition {
  return {
    type: "condition",
    id: newDatabaseId(),
    propertyId: property.id,
    operator: operatorsFor(property.type)[0] ?? "isNotEmpty",
    value: null,
  };
}

export function newFilterGroup(
  mode: "and" | "or" = "and",
): DatabaseFilterGroup {
  return { type: "group", id: newDatabaseId(), mode, children: [] };
}

function asList(value: DatabaseCellValue): string[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value) return [value];
  return [];
}

function lower(value: DatabaseCellValue): string {
  return typeof value === "string" ? value.toLowerCase() : "";
}

/** A date or timestamp as `YYYY-MM-DD` (timestamps in local time). */
function dayOf(value: DatabaseCellValue): string | null {
  if (typeof value !== "string" || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return localDay(date);
}

export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function matchesCondition(
  data: DatabaseData,
  row: DatabaseRow,
  condition: DatabaseFilterCondition,
): boolean {
  const property = data.properties.find((p) => p.id === condition.propertyId);
  if (!property) return true;
  const value = rowValue(row, property);
  const target = condition.value;
  const { operator } = condition;

  if (operator === "isEmpty") return isEmptyCell(value);
  if (operator === "isNotEmpty") return !isEmptyCell(value);
  if (operator === "checked") return value === true;
  if (operator === "unchecked") return value !== true;
  // A condition still being written (no value yet) keeps every row.
  if (
    target === null ||
    target === "" ||
    (Array.isArray(target) && target.length === 0)
  ) {
    return true;
  }

  switch (operator) {
    case "is":
      return lower(value) === lower(target);
    case "isNot":
      return lower(value) !== lower(target);
    case "contains":
      return lower(value).includes(lower(target));
    case "notContains":
      return !lower(value).includes(lower(target));
    case "startsWith":
      return lower(value).startsWith(lower(target));
    case "endsWith":
      return lower(value).endsWith(lower(target));
    case "eq":
    case "neq":
    case "lt":
    case "lte":
    case "gt":
    case "gte": {
      const wanted = typeof target === "number" ? target : Number(target);
      if (typeof value !== "number" || !Number.isFinite(wanted)) {
        return operator === "neq";
      }
      if (operator === "eq") return value === wanted;
      if (operator === "neq") return value !== wanted;
      if (operator === "lt") return value < wanted;
      if (operator === "lte") return value <= wanted;
      if (operator === "gt") return value > wanted;
      return value >= wanted;
    }
    case "on":
    case "before":
    case "after": {
      const day = dayOf(value);
      const wanted = dayOf(target);
      if (!day || !wanted) return false;
      if (operator === "on") return day === wanted;
      return operator === "before" ? day < wanted : day > wanted;
    }
    case "isAnyOf":
      return asList(target).includes(String(value ?? ""));
    case "isNoneOf":
      return !asList(target).includes(String(value ?? ""));
    case "containsAny": {
      const have = asList(value);
      return asList(target).some((id) => have.includes(id));
    }
    case "containsAll": {
      const have = asList(value);
      return asList(target).every((id) => have.includes(id));
    }
    case "containsNone": {
      const have = asList(value);
      return !asList(target).some((id) => have.includes(id));
    }
    case "notContainsAll": {
      const have = asList(value);
      return !asList(target).every((id) => have.includes(id));
    }
    default:
      return true;
  }
}

/** Whether a row passes a filter node (an empty group passes everything). */
export function matchesFilter(
  data: DatabaseData,
  row: DatabaseRow,
  node: DatabaseFilterNode,
): boolean {
  if (node.type === "condition") return matchesCondition(data, row, node);
  if (node.children.length === 0) return true;
  return node.mode === "and"
    ? node.children.every((child) => matchesFilter(data, row, child))
    : node.children.some((child) => matchesFilter(data, row, child));
}

export function countConditions(node: DatabaseFilterNode): number {
  if (node.type === "condition") return 1;
  return node.children.reduce((sum, child) => sum + countConditions(child), 0);
}

/** The tree with `change` applied to the node with `id`; null removes it. */
export function updateFilterNode(
  group: DatabaseFilterGroup,
  id: string,
  change: (node: DatabaseFilterNode) => DatabaseFilterNode | null,
): DatabaseFilterGroup {
  const children: DatabaseFilterNode[] = [];
  for (const child of group.children) {
    if (child.id === id) {
      const next = change(child);
      if (next) children.push(next);
    } else if (child.type === "group") {
      children.push(updateFilterNode(child, id, change));
    } else {
      children.push(child);
    }
  }
  return { ...group, children };
}

// ---------------------------------------------------------------------------
// Sorting

function sortKey(
  data: DatabaseData,
  property: DatabaseProperty,
  value: DatabaseCellValue,
): string | number | null {
  if (isEmptyCell(value)) return null;
  switch (property.type) {
    case "number":
    case "progress":
      return typeof value === "number" ? value : null;
    case "checkbox":
      return value === true ? 1 : 0;
    case "select": {
      // Options sort in their own order, as they are listed.
      const index = property.options.findIndex((o) => o.id === value);
      return index === -1 ? null : index;
    }
    case "multiSelect":
      return asList(value)
        .map((id) => property.options.find((o) => o.id === id)?.name ?? "")
        .join(", ")
        .toLowerCase();
    case "member":
      return asList(value)
        .map((id) => data.people[id] ?? id)
        .join(", ")
        .toLowerCase();
    default:
      return typeof value === "string" ? value.toLowerCase() : String(value);
  }
}

const collator = new Intl.Collator(undefined, { numeric: true });

/**
 * Rows in the view's sort order; ties (and an empty sort list) keep their
 * manual order. Empty values always sort last.
 */
export function sortRows(
  data: DatabaseData,
  rows: DatabaseRow[],
  sorts: DatabaseSort[],
): DatabaseRow[] {
  const manual = [...rows].sort((a, b) => a.position - b.position);
  const keys = sorts
    .map((sort) => ({
      sort,
      property: data.properties.find((p) => p.id === sort.propertyId),
    }))
    .filter(
      (entry): entry is { sort: DatabaseSort; property: DatabaseProperty } =>
        Boolean(entry.property),
    );
  if (keys.length === 0) return manual;
  const cache = new Map<string, (string | number | null)[]>();
  for (const row of manual) {
    cache.set(
      row.id,
      keys.map(({ property }) =>
        sortKey(data, property, rowValue(row, property)),
      ),
    );
  }
  return manual.sort((a, b) => {
    const left = cache.get(a.id) ?? [];
    const right = cache.get(b.id) ?? [];
    for (let index = 0; index < keys.length; index++) {
      const x = left[index] ?? null;
      const y = right[index] ?? null;
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const order =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : collator.compare(String(x), String(y));
      if (order !== 0) {
        return keys[index]?.sort.direction === "desc" ? -order : order;
      }
    }
    return 0;
  });
}

// ---------------------------------------------------------------------------
// The rows of a view

/** Filtered (and searched) rows of a view, in its sort order. */
export function viewRows(
  data: DatabaseData,
  view: DatabaseView,
  search = "",
): DatabaseRow[] {
  const query = search.trim().toLowerCase();
  const filtered = data.rows.filter((row) => {
    if (!matchesFilter(data, row, view.filter)) return false;
    if (!query) return true;
    return data.properties.some((property) =>
      searchText(data, property, row).includes(query),
    );
  });
  return sortRows(data, filtered, view.sorts);
}

function searchText(
  data: DatabaseData,
  property: DatabaseProperty,
  row: DatabaseRow,
): string {
  const value = rowValue(row, property);
  if (property.type === "select" || property.type === "multiSelect") {
    return asList(value)
      .map((id) => property.options.find((o) => o.id === id)?.name ?? "")
      .join(" ")
      .toLowerCase();
  }
  if (property.type === "member") {
    return asList(value)
      .map((id) => data.people[id] ?? "")
      .join(" ")
      .toLowerCase();
  }
  return typeof value === "string" || typeof value === "number"
    ? String(value).toLowerCase()
    : "";
}

// ---------------------------------------------------------------------------
// Grouping

export type RowGroup = {
  /** Stable key: an option id, a user id, "true"/"false", a value, a bucket. */
  key: string;
  /** The value rows get when moved into this group (kanban, add card). */
  value: DatabaseCellValue;
  /** For dates: the first day of the bucket. For text and numbers: the value. */
  label: string;
  empty: boolean;
  rows: DatabaseRow[];
};

export const EMPTY_GROUP = "__empty__";

function startOfBucket(day: string, bucket: DatabaseDateBucket): string {
  const [year = "", month = "", date = ""] = day.split("-");
  if (bucket === "year") return `${year}-01-01`;
  if (bucket === "month") return `${year}-${month}-01`;
  if (bucket === "day") return day;
  // Weeks start on Monday.
  const value = new Date(Number(year), Number(month) - 1, Number(date));
  const weekday = (value.getDay() + 6) % 7;
  value.setDate(value.getDate() - weekday);
  return localDay(value);
}

/**
 * Splits rows (already in order) into the view's groups. Select groups follow
 * the option order and include every option, even empty ones (hide them
 * with `hideEmpty`); checkboxes show checked, then unchecked; members and
 * plain values appear in first-seen order, dates oldest first; the "no
 * value" group is last. A multi-select or member row sits in every group it
 * has.
 */
export function groupRows(
  data: DatabaseData,
  view: Pick<DatabaseView, "groupBy">,
  rows: DatabaseRow[],
): RowGroup[] | null {
  const groupBy = view.groupBy;
  if (!groupBy) return null;
  const property = data.properties.find((p) => p.id === groupBy.propertyId);
  if (!property) return null;

  const groups = new Map<string, RowGroup>();
  const ensure = (key: string, value: DatabaseCellValue, label: string) => {
    let group = groups.get(key);
    if (!group) {
      group = { key, value, label, empty: key === EMPTY_GROUP, rows: [] };
      groups.set(key, group);
    }
    return group;
  };

  if (property.type === "select" || property.type === "multiSelect") {
    for (const option of property.options) {
      ensure(
        option.id,
        property.type === "select" ? option.id : [option.id],
        option.name,
      );
    }
  }
  if (property.type === "checkbox") {
    ensure("true", true, "true");
    ensure("false", false, "false");
  }

  for (const row of rows) {
    const value = rowValue(row, property);
    switch (property.type) {
      case "select":
      case "multiSelect":
      case "member": {
        const ids = asList(value).filter(
          (id) =>
            property.type === "member" ||
            property.options.some((option) => option.id === id),
        );
        if (ids.length === 0) {
          ensure(EMPTY_GROUP, null, "").rows.push(row);
        }
        for (const id of ids) {
          const group =
            groups.get(id) ??
            ensure(
              id,
              property.type === "select" ? id : [id],
              data.people[id] ?? "",
            );
          group.rows.push(row);
        }
        break;
      }
      case "checkbox":
        ensure(value === true ? "true" : "false", value === true, "").rows.push(
          row,
        );
        break;
      case "date":
      case "createdTime": {
        const day = dayOf(value);
        if (!day) {
          ensure(EMPTY_GROUP, null, "").rows.push(row);
          break;
        }
        const start = startOfBucket(day, groupBy.dateBucket);
        ensure(start, property.type === "date" ? start : null, start).rows.push(
          row,
        );
        break;
      }
      default: {
        if (isEmptyCell(value)) {
          ensure(EMPTY_GROUP, null, "").rows.push(row);
          break;
        }
        const text = typeof value === "string" ? value.trim() : String(value);
        const key = typeof value === "string" ? text.toLowerCase() : text;
        ensure(`v:${key}`, value, text).rows.push(row);
      }
    }
  }

  let list = [...groups.values()];
  if (property.type === "date" || property.type === "createdTime") {
    list.sort((a, b) =>
      a.empty ? 1 : b.empty ? -1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
    );
  } else {
    const empty = list.filter((group) => group.empty);
    list = [...list.filter((group) => !group.empty), ...empty];
  }
  // Kanban keeps the empty "no value" column so cards can be dragged out of
  // every group; it is hidden like any other empty group.
  if (groupBy.hideEmpty) list = list.filter((group) => group.rows.length > 0);
  return list;
}

/**
 * The cell value a row gets when moved from one group to another: a select
 * takes the group's option, a multi-select or member list swaps the old
 * group's id for the new one's and keeps the rest.
 */
export function valueForGroupMove(
  property: DatabaseProperty,
  current: DatabaseCellValue,
  from: RowGroup | null,
  to: RowGroup,
): DatabaseCellValue {
  if (property.type === "multiSelect" || property.type === "member") {
    const kept = asList(current).filter(
      (id) => !from || from.empty || id !== from.key,
    );
    if (to.empty) return from && !from.empty ? kept : [];
    return kept.includes(to.key) ? kept : [...kept, to.key];
  }
  if (property.type === "checkbox") return to.value === true;
  return to.empty ? null : to.value;
}
