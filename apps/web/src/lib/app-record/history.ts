// Pure helpers behind <RecordHistory>: what one history entry says.

export type FieldChangeView = { field: string; from: string; to: string };

/** A stored value as text: names, numbers and keys win over ids. */
export function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(displayValue).filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["key", "number", "name", "title", "label", "id"]) {
      const candidate = record[key];
      if (typeof candidate === "string" && candidate) {
        const title = record.title;
        return key === "key" && typeof title === "string" && title
          ? `${candidate} ${title}`
          : candidate;
      }
    }
  }
  return "";
}

function isFieldChange(
  value: unknown,
): value is { from: unknown; to: unknown } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "from" in (value as object) &&
    "to" in (value as object)
  );
}

/** The { field: { from, to } } entries of `changes`, as text. */
export function fieldChanges(
  changes: Record<string, unknown> | null | undefined,
): FieldChangeView[] {
  return Object.entries(changes ?? {})
    .filter(([, value]) => isFieldChange(value))
    .map(([field, value]) => {
      const change = value as { from: unknown; to: unknown };
      return {
        field,
        from: displayValue(change.from),
        to: displayValue(change.to),
      };
    });
}

/** The warnings of a "warnings_acknowledged" entry, with what they named. */
export function acknowledgedWarnings(
  changes: Record<string, unknown> | null | undefined,
): { code: string; values: Record<string, unknown> }[] {
  const warnings = changes?.warnings;
  if (!Array.isArray(warnings)) return [];
  return warnings.flatMap((warning) => {
    const { code, values } = (warning ?? {}) as Record<string, unknown>;
    return typeof code === "string"
      ? [{ code, values: (values ?? {}) as Record<string, unknown> }]
      : [];
  });
}

/**
 * One changed field of a "created" or "updated" entry. Apps save either
 * { field: { from, to } } or just { field: newValue }; a field that holds
 * only ids (workCenterId, extraWorkCenterIds) says that it changed, never
 * the raw id.
 */
export type FieldUpdateView =
  | { field: string; kind: "change"; from: string; to: string }
  | { field: string; kind: "set"; to: string }
  | { field: string; kind: "reference" };

function isReferenceField(field: string) {
  return /[a-z](Id|Ids)$/.test(field) || field === "id";
}

/** Ids carry no meaning to a reader; names and keys do. */
function onlyIds(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value === "string") return true;
  if (Array.isArray(value)) return value.every(onlyIds);
  return false;
}

export function fieldUpdates(
  changes: Record<string, unknown> | null | undefined,
): FieldUpdateView[] {
  return Object.entries(changes ?? {}).map(([field, value]) => {
    if (isFieldChange(value)) {
      if (isReferenceField(field) && onlyIds(value.from) && onlyIds(value.to)) {
        return { field, kind: "reference" } as const;
      }
      return {
        field,
        kind: "change",
        from: displayValue(value.from),
        to: displayValue(value.to),
      } as const;
    }
    if (isReferenceField(field) && onlyIds(value)) {
      return { field, kind: "reference" } as const;
    }
    return { field, kind: "set", to: displayValue(value) } as const;
  });
}

/** "workCenterId" → "Work center", for fields an app does not name itself. */
export function humanizeField(field: string): string {
  const words = field
    .replace(/Ids$/, "s")
    .replace(/Id$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : field;
}

/**
 * A `describeValue` for records whose "updated" entries save only which
 * fields changed ({ fields: ["kind", "note"] }): names them by `labels`.
 */
export function namedFields(labels: Record<string, string>) {
  return (field: string, value: string): string | null =>
    field === "fields"
      ? value
          .split(", ")
          .map((name) => labels[name] ?? humanizeField(name))
          .join(", ")
      : null;
}

/** A saved ISO date or timestamp, which reads better formatted. */
export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(
    value,
  );
}
