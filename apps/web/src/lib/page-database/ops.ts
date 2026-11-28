import {
  DATABASE_LIMITS,
  DATABASE_OPTION_COLORS,
  type DatabaseCellValue,
  type DatabaseData,
  type DatabaseOption,
  type DatabaseOptionColor,
  type DatabaseProperty,
  type DatabasePropertyType,
  type DatabaseRow,
  type DatabaseView,
  type DatabaseViewColumn,
  type DatabaseViewType,
  defaultView,
  isoDate,
  newDatabaseId,
  newProperty,
  newRow,
  positionAfterAll,
  positionBetween,
} from "@margaya/editor-schema";

// Pure changes to a database: each takes the current data and returns the
// next. The block's store writes the result (into the page's Yjs document
// it writes only what differs, so edits from different people merge).

function sortedRows(data: DatabaseData): DatabaseRow[] {
  return [...data.rows].sort((a, b) => a.position - b.position);
}

function mapRow(
  data: DatabaseData,
  rowId: string,
  change: (row: DatabaseRow) => DatabaseRow,
): DatabaseData {
  return {
    ...data,
    rows: data.rows.map((row) => (row.id === rowId ? change(row) : row)),
  };
}

function mapProperty(
  data: DatabaseData,
  propertyId: string,
  change: (property: DatabaseProperty) => DatabaseProperty,
): DatabaseData {
  return {
    ...data,
    properties: data.properties.map((property) =>
      property.id === propertyId ? change(property) : property,
    ),
  };
}

function mapView(
  data: DatabaseData,
  viewId: string,
  change: (view: DatabaseView) => DatabaseView,
): DatabaseData {
  return {
    ...data,
    views: data.views.map((view) => (view.id === viewId ? change(view) : view)),
  };
}

export function renameDatabase(data: DatabaseData, title: string) {
  return { ...data, title: title.slice(0, DATABASE_LIMITS.name) };
}

// ---------------------------------------------------------------------------
// Rows

export type NewRowPlacement = {
  /** Put the row right after this one (else at the end). */
  afterId?: string | null;
  /** Or right before this one. */
  beforeId?: string | null;
};

export function addRow(
  data: DatabaseData,
  {
    id = newDatabaseId(),
    cells = {},
    createdBy = null,
    now = new Date(),
    ...placement
  }: NewRowPlacement & {
    id?: string;
    cells?: Record<string, DatabaseCellValue>;
    createdBy?: string | null;
    now?: Date;
  } = {},
): DatabaseData {
  if (data.rows.length >= DATABASE_LIMITS.rows) return data;
  const position = placementPosition(sortedRows(data), placement);
  return {
    ...data,
    rows: [...data.rows, newRow(position, { id, cells, createdBy, now })],
  };
}

function placementPosition(
  ordered: { id: string; position: number }[],
  { afterId, beforeId }: NewRowPlacement,
): number {
  if (beforeId) {
    const index = ordered.findIndex((item) => item.id === beforeId);
    if (index !== -1) {
      return positionBetween(
        ordered[index - 1]?.position,
        ordered[index]?.position,
      );
    }
  }
  if (afterId) {
    const index = ordered.findIndex((item) => item.id === afterId);
    if (index !== -1) {
      return positionBetween(
        ordered[index]?.position,
        ordered[index + 1]?.position,
      );
    }
  }
  return positionAfterAll(ordered);
}

export function deleteRows(data: DatabaseData, rowIds: string[]) {
  const ids = new Set(rowIds);
  return { ...data, rows: data.rows.filter((row) => !ids.has(row.id)) };
}

export function duplicateRow(
  data: DatabaseData,
  rowId: string,
  options: { id?: string; createdBy?: string | null; now?: Date } = {},
): DatabaseData {
  const source = data.rows.find((row) => row.id === rowId);
  if (!source) return data;
  return addRow(data, {
    ...options,
    afterId: rowId,
    cells: { ...source.cells },
  });
}

/** Moves a row next to another one (manual order, used when unsorted). */
export function moveRow(
  data: DatabaseData,
  rowId: string,
  placement: NewRowPlacement,
): DatabaseData {
  const others = sortedRows(data).filter((row) => row.id !== rowId);
  if (!placement.afterId && !placement.beforeId) return data;
  const position = placementPosition(others, placement);
  return mapRow(data, rowId, (row) => ({ ...row, position }));
}

/**
 * Moves a row one place up (-1) or down (1) among `shown`, the rows in the
 * order a view shows them (rows it hides keep their places). Unchanged at
 * either end or when the row isn't shown.
 */
export function moveRowBy(
  data: DatabaseData,
  shown: readonly { id: string }[],
  rowId: string,
  offset: -1 | 1,
): DatabaseData {
  const index = shown.findIndex((row) => row.id === rowId);
  const target = index === -1 ? undefined : shown[index + offset];
  if (!target) return data;
  return moveRow(
    data,
    rowId,
    offset < 0 ? { beforeId: target.id } : { afterId: target.id },
  );
}

export function setCell(
  data: DatabaseData,
  rowId: string,
  propertyId: string,
  value: DatabaseCellValue,
): DatabaseData {
  return mapRow(data, rowId, (row) => {
    const cells = { ...row.cells };
    // No value, an unchecked box and an empty list are all stored as nothing.
    if (
      value === null ||
      value === false ||
      value === "" ||
      (Array.isArray(value) && value.length === 0)
    ) {
      delete cells[propertyId];
    } else {
      cells[propertyId] = value;
    }
    return { ...row, cells };
  });
}

export function setRowPage(
  data: DatabaseData,
  rowId: string,
  pageId: string | null,
) {
  return mapRow(data, rowId, (row) => ({ ...row, pageId }));
}

/** Remembers people's names, for readers of the markdown copy. */
export function rememberPeople(
  data: DatabaseData,
  people: { id: string; name: string }[],
): DatabaseData {
  let changed = false;
  const next = { ...data.people };
  for (const person of people) {
    if (person.name && next[person.id] !== person.name) {
      next[person.id] = person.name;
      changed = true;
    }
  }
  return changed ? { ...data, people: next } : data;
}

// ---------------------------------------------------------------------------
// Properties

export function addProperty(
  data: DatabaseData,
  type: Exclude<DatabasePropertyType, "title">,
  name: string,
  {
    id = newDatabaseId(),
    afterId,
    beforeId,
    viewId,
  }: { id?: string; viewId?: string } & NewRowPlacement = {},
): DatabaseData {
  if (data.properties.length >= DATABASE_LIMITS.properties) return data;
  const ordered = [...data.properties].sort((a, b) => a.position - b.position);
  let position = placementPosition(ordered, { afterId, beforeId });
  // The title stays first.
  const title = ordered[0];
  if (title && position <= title.position) position = title.position + 0.5;
  let next: DatabaseData = {
    ...data,
    properties: [...data.properties, newProperty(type, name, position, id)],
  };
  // In the view it was added from, place it next to its neighbour there too.
  if (viewId && (afterId || beforeId)) {
    next = moveColumn(next, viewId, id, { afterId, beforeId });
  }
  return next;
}

export function renameProperty(
  data: DatabaseData,
  propertyId: string,
  name: string,
) {
  return mapProperty(data, propertyId, (property) => ({
    ...property,
    name: name.slice(0, DATABASE_LIMITS.name),
  }));
}

export function deleteProperty(data: DatabaseData, propertyId: string) {
  const property = data.properties.find((p) => p.id === propertyId);
  if (!property || property.type === "title") return data;
  return {
    ...data,
    properties: data.properties.filter((p) => p.id !== propertyId),
    rows: data.rows.map((row) => {
      if (!(propertyId in row.cells)) return row;
      const cells = { ...row.cells };
      delete cells[propertyId];
      return { ...row, cells };
    }),
  };
}

export function duplicateProperty(
  data: DatabaseData,
  propertyId: string,
  name: string,
  id = newDatabaseId(),
): DatabaseData {
  const source = data.properties.find((p) => p.id === propertyId);
  if (!source || data.properties.length >= DATABASE_LIMITS.properties) {
    return data;
  }
  const type = source.type === "title" ? "text" : source.type;
  const ordered = [...data.properties].sort((a, b) => a.position - b.position);
  const position = placementPosition(ordered, { afterId: propertyId });
  return {
    ...data,
    properties: [
      ...data.properties,
      { ...source, id, type, name, position, options: [...source.options] },
    ],
    rows: data.rows.map((row) =>
      source.type === "createdTime" || !(propertyId in row.cells)
        ? row
        : {
            ...row,
            cells: { ...row.cells, [id]: row.cells[propertyId] ?? null },
          },
    ),
  };
}

export function updateProperty(
  data: DatabaseData,
  propertyId: string,
  patch: Partial<Pick<DatabaseProperty, "numberFormat" | "currency">>,
) {
  return mapProperty(data, propertyId, (property) => ({
    ...property,
    ...patch,
  }));
}

const TRUE_WORDS = new Set(["x", "[x]", "yes", "true", "1", "y", "done", "✓"]);

function textOf(
  data: DatabaseData,
  property: DatabaseProperty,
  value: DatabaseCellValue,
): string {
  if (value === null) return "";
  switch (property.type) {
    case "select":
      return property.options.find((option) => option.id === value)?.name ?? "";
    case "multiSelect":
      return (Array.isArray(value) ? value : [])
        .map((id) => property.options.find((option) => option.id === id)?.name)
        .filter(Boolean)
        .join(", ");
    case "member":
      return (Array.isArray(value) ? value : [])
        .map((id) => data.people[id])
        .filter(Boolean)
        .join(", ");
    case "checkbox":
      return value === true ? "[x]" : "";
    default:
      return String(value);
  }
}

function nextColor(index: number): DatabaseOptionColor {
  return (
    DATABASE_OPTION_COLORS[index % DATABASE_OPTION_COLORS.length] ?? "gray"
  );
}

/**
 * Changes a property's type, converting every value it can: select and
 * multi-select both ways, number and progress both ways, and any type to
 * and from text (text values become options, numbers, dates or checks).
 * Values that can't convert are cleared.
 */
export function changePropertyType(
  data: DatabaseData,
  propertyId: string,
  type: Exclude<DatabasePropertyType, "title">,
): DatabaseData {
  const property = data.properties.find((p) => p.id === propertyId);
  if (!property || property.type === "title" || property.type === type) {
    return data;
  }
  const from = property.type;
  const options: DatabaseOption[] = [...property.options];
  const optionId = (name: string): string | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const found = options.find(
      (option) => option.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (found) return found.id;
    if (options.length >= DATABASE_LIMITS.options) return null;
    const created: DatabaseOption = {
      id: newDatabaseId(),
      name: trimmed.slice(0, DATABASE_LIMITS.name),
      color: nextColor(options.length),
      position: positionAfterAll(options),
    };
    options.push(created);
    return created.id;
  };

  const convert = (value: DatabaseCellValue): DatabaseCellValue => {
    if (value === null) return null;
    const isText = (t: DatabasePropertyType) =>
      t === "text" || t === "url" || t === "title";
    if (
      (from === "number" || from === "progress") &&
      (type === "number" || type === "progress")
    ) {
      return typeof value === "number"
        ? type === "progress"
          ? Math.min(100, Math.max(0, value))
          : value
        : null;
    }
    if (from === "select" && type === "multiSelect") {
      return typeof value === "string" ? [value] : null;
    }
    if (from === "multiSelect" && type === "select") {
      return Array.isArray(value) ? (value[0] ?? null) : null;
    }
    const text = textOf(data, property, value);
    switch (type) {
      case "text":
      case "url":
        return text || null;
      case "number": {
        const number = Number(text.replace(/[^0-9.eE+-]/g, ""));
        return text.trim() && Number.isFinite(number) ? number : null;
      }
      case "progress": {
        const number = Number.parseFloat(text);
        return Number.isFinite(number)
          ? Math.min(100, Math.max(0, number))
          : null;
      }
      case "checkbox":
        return TRUE_WORDS.has(text.trim().toLowerCase());
      case "select":
        return isText(from) || from === "number" || from === "checkbox"
          ? optionId(text)
          : null;
      case "multiSelect": {
        if (!isText(from) && from !== "number") return null;
        const ids = text
          .split(",")
          .map(optionId)
          .filter((id): id is string => id !== null);
        return ids.length > 0 ? [...new Set(ids)] : null;
      }
      case "date":
        return isoDate(text.trim().slice(0, 10));
      default:
        return null;
    }
  };

  return {
    ...data,
    properties: data.properties.map((p) =>
      p.id === propertyId ? { ...p, type, options } : p,
    ),
    rows: data.rows.map((row) => {
      const value =
        from === "createdTime"
          ? row.createdAt
          : (row.cells[propertyId] ?? null);
      const next = type === "createdTime" ? null : convert(value);
      const cells = { ...row.cells };
      // An unchecked box is stored as no value.
      if (next === null || next === false) delete cells[propertyId];
      else cells[propertyId] = next;
      return { ...row, cells };
    }),
    views: data.views.map((view) => {
      // A view grouped or placed by this property may no longer be able to.
      const groupOk =
        !view.groupBy ||
        view.groupBy.propertyId !== propertyId ||
        (view.type === "kanban" ? KANBAN_GROUP_TYPES.has(type) : true);
      const dateOk =
        view.dateProperty !== propertyId ||
        type === "date" ||
        type === "createdTime";
      return {
        ...view,
        groupBy: groupOk ? view.groupBy : null,
        dateProperty: dateOk ? view.dateProperty : null,
        filter:
          view.filter.children.length === 0
            ? view.filter
            : {
                ...view.filter,
                children: dropConditionsOn(view.filter.children, propertyId),
              },
      };
    }),
  };
}

function dropConditionsOn(
  nodes: DatabaseView["filter"]["children"],
  propertyId: string,
): DatabaseView["filter"]["children"] {
  return nodes
    .filter((node) => node.type === "group" || node.propertyId !== propertyId)
    .map((node) =>
      node.type === "group"
        ? { ...node, children: dropConditionsOn(node.children, propertyId) }
        : node,
    );
}

/** Kanban groups by these types; table grouping takes any type. */
export const KANBAN_GROUP_TYPES: ReadonlySet<DatabasePropertyType> = new Set([
  "select",
  "multiSelect",
  "checkbox",
  "member",
]);

// ---------------------------------------------------------------------------
// Select options

export function addOption(
  data: DatabaseData,
  propertyId: string,
  name: string,
  {
    id = newDatabaseId(),
    color,
  }: { id?: string; color?: DatabaseOptionColor } = {},
): DatabaseData {
  return mapProperty(data, propertyId, (property) => {
    if (property.options.length >= DATABASE_LIMITS.options) return property;
    return {
      ...property,
      options: [
        ...property.options,
        {
          id,
          name: name.trim().slice(0, DATABASE_LIMITS.name),
          color: color ?? nextColor(property.options.length),
          position: positionAfterAll(property.options),
        },
      ],
    };
  });
}

export function updateOption(
  data: DatabaseData,
  propertyId: string,
  optionId: string,
  patch: Partial<Pick<DatabaseOption, "name" | "color">>,
): DatabaseData {
  return mapProperty(data, propertyId, (property) => ({
    ...property,
    options: property.options.map((option) =>
      option.id === optionId
        ? {
            ...option,
            ...patch,
            name: (patch.name ?? option.name).slice(0, DATABASE_LIMITS.name),
          }
        : option,
    ),
  }));
}

export function deleteOption(
  data: DatabaseData,
  propertyId: string,
  optionId: string,
): DatabaseData {
  const next = mapProperty(data, propertyId, (property) => ({
    ...property,
    options: property.options.filter((option) => option.id !== optionId),
  }));
  return {
    ...next,
    rows: next.rows.map((row) => {
      const value = row.cells[propertyId];
      if (value === optionId) {
        const cells = { ...row.cells };
        delete cells[propertyId];
        return { ...row, cells };
      }
      if (Array.isArray(value) && value.includes(optionId)) {
        const kept = value.filter((id) => id !== optionId);
        const cells = { ...row.cells };
        if (kept.length) cells[propertyId] = kept;
        else delete cells[propertyId];
        return { ...row, cells };
      }
      return row;
    }),
  };
}

export function moveOption(
  data: DatabaseData,
  propertyId: string,
  optionId: string,
  placement: NewRowPlacement,
): DatabaseData {
  return mapProperty(data, propertyId, (property) => {
    const others = property.options.filter((option) => option.id !== optionId);
    const position = placementPosition(others, placement);
    return {
      ...property,
      options: property.options.map((option) =>
        option.id === optionId ? { ...option, position } : option,
      ),
    };
  });
}

// ---------------------------------------------------------------------------
// Views

export function addView(
  data: DatabaseData,
  type: DatabaseViewType,
  name: string,
  id = newDatabaseId(),
): DatabaseData {
  if (data.views.length >= DATABASE_LIMITS.views) return data;
  const view = defaultView(type, name, id, positionAfterAll(data.views));
  if (type === "kanban") {
    const groupable = data.properties.find((p) =>
      KANBAN_GROUP_TYPES.has(p.type),
    );
    if (groupable) {
      view.groupBy = {
        propertyId: groupable.id,
        hideEmpty: false,
        dateBucket: "month",
      };
    }
  }
  if (type === "calendar") {
    view.dateProperty =
      data.properties.find((p) => p.type === "date")?.id ?? null;
  }
  return { ...data, views: [...data.views, view] };
}

export function duplicateView(
  data: DatabaseData,
  viewId: string,
  name: string,
  id = newDatabaseId(),
): DatabaseData {
  const source = data.views.find((view) => view.id === viewId);
  if (!source || data.views.length >= DATABASE_LIMITS.views) return data;
  const ordered = [...data.views].sort((a, b) => a.position - b.position);
  return {
    ...data,
    views: [
      ...data.views,
      {
        ...structuredClone(source),
        id,
        name,
        position: placementPosition(ordered, { afterId: viewId }),
      },
    ],
  };
}

export function deleteView(data: DatabaseData, viewId: string) {
  if (data.views.length <= 1) return data;
  return { ...data, views: data.views.filter((view) => view.id !== viewId) };
}

export function updateView(
  data: DatabaseData,
  viewId: string,
  patch: Partial<Omit<DatabaseView, "id" | "columns">>,
) {
  return mapView(data, viewId, (view) => ({ ...view, ...patch }));
}

export function moveView(
  data: DatabaseData,
  viewId: string,
  placement: NewRowPlacement,
) {
  const others = [...data.views]
    .filter((view) => view.id !== viewId)
    .sort((a, b) => a.position - b.position);
  const position = placementPosition(others, placement);
  return mapView(data, viewId, (view) => ({ ...view, position }));
}

export const DEFAULT_COLUMN: DatabaseViewColumn = {
  width: null,
  hidden: false,
  position: null,
  stat: null,
};

export function setColumn(
  data: DatabaseData,
  viewId: string,
  propertyId: string,
  patch: Partial<DatabaseViewColumn>,
) {
  return mapView(data, viewId, (view) => ({
    ...view,
    columns: {
      ...view.columns,
      [propertyId]: {
        ...DEFAULT_COLUMN,
        ...view.columns[propertyId],
        ...patch,
      },
    },
  }));
}

/** The view's columns in order (hidden ones included), title first. */
export function orderedColumns(
  data: DatabaseData,
  view: DatabaseView,
): DatabaseProperty[] {
  const [title, ...rest] = data.properties;
  const positionOf = (property: DatabaseProperty) =>
    view.columns[property.id]?.position ?? property.position;
  const sorted = [...rest].sort(
    (a, b) => positionOf(a) - positionOf(b) || a.position - b.position,
  );
  return title ? [title, ...sorted] : sorted;
}

/**
 * Moves a column within one view. Every column gets an explicit position
 * there, so the order no longer follows the database's.
 */
export function moveColumn(
  data: DatabaseData,
  viewId: string,
  propertyId: string,
  placement: NewRowPlacement,
): DatabaseData {
  const view = data.views.find((v) => v.id === viewId);
  if (!view) return data;
  const ordered = orderedColumns(data, view);
  if (ordered[0]?.id === propertyId) return data;
  const others = ordered
    .filter((property) => property.id !== propertyId)
    .slice(1)
    .map((property, index) => ({ id: property.id, position: index + 1 }));
  // The title sits at 0, so "after the title" lands before every other column.
  const title = ordered[0]?.id ?? "";
  const position =
    placement.beforeId === title
      ? 0.5
      : placementPosition([{ id: title, position: 0 }, ...others], placement);
  const columns = { ...view.columns };
  for (const item of others) {
    columns[item.id] = {
      ...DEFAULT_COLUMN,
      ...columns[item.id],
      position: item.position,
    };
  }
  columns[propertyId] = { ...DEFAULT_COLUMN, ...columns[propertyId], position };
  return mapView(data, viewId, (v) => ({ ...v, columns }));
}

/**
 * Moves a column one place left (-1) or right (1) among the view's shown
 * columns. The title column stays first, and nothing moves before it.
 */
export function moveColumnBy(
  data: DatabaseData,
  viewId: string,
  propertyId: string,
  offset: -1 | 1,
): DatabaseData {
  const view = data.views.find((v) => v.id === viewId);
  if (!view) return data;
  const shown = orderedColumns(data, view).filter(
    (property) => !view.columns[property.id]?.hidden,
  );
  const index = shown.findIndex((property) => property.id === propertyId);
  const target = shown[index + offset];
  if (index < 1 || !target || index + offset < 1) return data;
  return moveColumn(
    data,
    viewId,
    propertyId,
    offset < 0 ? { beforeId: target.id } : { afterId: target.id },
  );
}
