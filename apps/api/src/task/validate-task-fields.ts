import { and, asc, eq, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  MAX_PEOPLE,
  MAX_SELECTED_OPTIONS,
  normalizeDateTime,
  normalizeUrl,
  orderByOptions,
  parseListValue,
  readListInput,
} from "../custom-field/field-types";
import { assertPeopleAllowed } from "../custom-field/people";
import db from "../database";
import { columnTable, customFieldDefinitionTable } from "../database/schema";

function optionList(options: unknown): string[] {
  if (typeof options === "string") {
    try {
      const parsed: unknown = JSON.parse(options);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(options) ? options : [];
}

/**
 * Why a non-empty value doesn't fit a field of `type`, or null when it does.
 * Person values are checked for shape here; whether each person may be
 * chosen needs the database (custom-field/people.ts).
 */
export function validateCustomFieldValue(
  value: string,
  type: string,
  fieldName: string,
  options?: unknown,
): string | null {
  if (type === "formula") {
    return `Custom field "${fieldName}" is calculated and can't be set.`;
  }

  if (type === "url") {
    return normalizeUrl(value.trim())
      ? null
      : `Custom field "${fieldName}" expects a web address starting with http:// or https://.`;
  }

  if (type === "datetime") {
    return normalizeDateTime(value.trim())
      ? null
      : `Custom field "${fieldName}" expects a date and time in ISO 8601 format with a time zone offset, got "${value}".`;
  }

  if (type === "multi_select" || type === "person") {
    const items = readListInput(value.trim());
    if (!items) {
      return `Custom field "${fieldName}" expects a JSON array of ${type === "person" ? "user ids" : "options"}.`;
    }
    if (type === "person") {
      if (items.length > MAX_PEOPLE || items.some((id) => id.length > 64)) {
        return `Custom field "${fieldName}" accepts at most ${MAX_PEOPLE} people.`;
      }
      return null;
    }
    const known = optionList(options);
    if (items.length > MAX_SELECTED_OPTIONS) {
      return `Custom field "${fieldName}" accepts at most ${MAX_SELECTED_OPTIONS} options.`;
    }
    const unknown = items.find((item) => !known.includes(item));
    if (unknown !== undefined) {
      return `Custom field "${fieldName}" expects options from: ${known.join(", ")}, got "${unknown}".`;
    }
    return null;
  }

  if (type === "number") {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return `Custom field "${fieldName}" expects a number, got "${value}".`;
    }
  }

  if (type === "boolean") {
    if (!["true", "false"].includes(value)) {
      return `Custom field "${fieldName}" expects "true" or "false", got "${value}".`;
    }
  }

  if (type === "date") {
    const isoMatch =
      /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}:\d{2}(\.\d{3})?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
        value,
      );

    if (!isoMatch) {
      return `Custom field "${fieldName}" expects a date in YYYY-MM-DD or ISO 8601 format, got "${value}".`;
    }

    const timestamp = Date.parse(value);
    if (Number.isNaN(timestamp)) {
      return `Custom field "${fieldName}" expects a valid ISO 8601 date, got "${value}".`;
    }

    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);

    const calendarDate = new Date(0);
    calendarDate.setUTCFullYear(year, month - 1, day);
    calendarDate.setUTCHours(0, 0, 0, 0);

    if (
      calendarDate.getUTCFullYear() !== year ||
      calendarDate.getUTCMonth() !== month - 1 ||
      calendarDate.getUTCDate() !== day
    ) {
      return `Custom field "${fieldName}" expects a valid ISO 8601 date, got "${value}".`;
    }
  }

  if (type === "dropdown") {
    let parsedOptions: string[] = Array.isArray(options) ? options : [];

    if (typeof options === "string") {
      try {
        parsedOptions = JSON.parse(options);
      } catch {
        return `Custom field "${fieldName}" has invalid dropdown options.`;
      }
    }

    if (!parsedOptions.includes(value.trim())) {
      return `Custom field "${fieldName}" expects one of: ${parsedOptions.join(", ")}, got "${value}".`;
    }
  }

  return null;
}

/**
 * A valid value as it is stored: list values in a canonical order, web
 * addresses and date-times normalised, everything else trimmed.
 */
export function normalizeCustomFieldValue(
  value: string,
  type: string,
  options?: unknown,
): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  switch (type) {
    case "multi_select": {
      const items = readListInput(trimmed) ?? [];
      return items.length === 0
        ? ""
        : JSON.stringify(orderByOptions(items, optionList(options)));
    }
    case "person": {
      const items = readListInput(trimmed) ?? [];
      return items.length === 0 ? "" : JSON.stringify(items);
    }
    case "url":
      return normalizeUrl(trimmed) ?? trimmed;
    case "datetime":
      return normalizeDateTime(trimmed) ?? trimmed;
    default:
      return trimmed;
  }
}

/**
 * 400 unless every given value fits its field and every required field is
 * satisfied. Normalises the given values in place, as they are stored.
 */
export async function assertRequiredCustomFields(
  projectId: string,
  customFields: { fieldId: string; value: string }[] = [],
): Promise<void> {
  const allFields = await db
    .select({
      id: customFieldDefinitionTable.id,
      name: customFieldDefinitionTable.name,
      type: customFieldDefinitionTable.type,
      required: customFieldDefinitionTable.required,
      defaultValue: customFieldDefinitionTable.defaultValue,
      options: customFieldDefinitionTable.options,
    })
    .from(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.projectId, projectId));

  const validFieldIds = new Set(allFields.map((f) => f.id));

  for (const cf of customFields) {
    if (!validFieldIds.has(cf.fieldId)) {
      throw new HTTPException(400, {
        message: `Field "${cf.fieldId}" does not belong to this project.`,
      });
    }
  }

  for (const cf of customFields) {
    if (cf.value.trim() === "") continue;
    const def = allFields.find((f) => f.id === cf.fieldId);
    if (!def) continue;

    const error = validateCustomFieldValue(
      cf.value,
      def.type,
      def.name,
      def.options,
    );

    if (error) {
      throw new HTTPException(400, { message: error });
    }
    cf.value = normalizeCustomFieldValue(cf.value, def.type, def.options);
  }

  const people = customFields.flatMap((cf) =>
    allFields.find((f) => f.id === cf.fieldId)?.type === "person"
      ? parseListValue(cf.value)
      : [],
  );
  if (people.length > 0) await assertPeopleAllowed(projectId, people);

  const providedIds = new Set(
    customFields.filter((f) => f.value.trim() !== "").map((f) => f.fieldId),
  );

  for (const field of allFields.filter((f) => f.required)) {
    const isSatisfied =
      providedIds.has(field.id) ||
      (field.defaultValue != null && field.defaultValue.trim() !== "");

    if (!isSatisfied) {
      throw new HTTPException(400, {
        message: `Custom field "${field.name}" is required to create a task.`,
      });
    }
  }
}

/** As long as an intake request's title, so accepting one never cuts it. */
export const MAX_TASK_TITLE = 500;

export function assertTaskTitle(title: string): void {
  if (!title.trim()) {
    throw new HTTPException(400, { message: "Give the task a title" });
  }
  if (title.length > MAX_TASK_TITLE) {
    throw new HTTPException(400, {
      message: `Keep the title under ${MAX_TASK_TITLE} characters`,
    });
  }
}

export const VALID_PRIORITIES = [
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
] as const;

export const VIRTUAL_STATUSES = ["planned", "archived"] as const;

export function assertValidPriority(priority: string): void {
  if (!(VALID_PRIORITIES as readonly string[]).includes(priority)) {
    throw new HTTPException(400, {
      message: `Invalid priority "${priority}". Valid values: ${VALID_PRIORITIES.join(", ")}`,
    });
  }
}

export async function getValidTaskStatuses(
  projectId: string,
): Promise<string[]> {
  // Triage columns belong to intake; ordinary task writes can't target them.
  const columns = await db
    .select({ slug: columnTable.slug })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, projectId),
        ne(columnTable.group, "triage"),
      ),
    )
    .orderBy(asc(columnTable.position));

  return [...columns.map((c) => c.slug), ...VIRTUAL_STATUSES];
}

export async function assertValidTaskStatus(
  status: string,
  projectId: string,
): Promise<void> {
  const validStatuses = await getValidTaskStatuses(projectId);

  if (!validStatuses.includes(status)) {
    throw new HTTPException(400, {
      message: `Invalid status "${status}". Valid statuses for this project: ${validStatuses.join(", ")}`,
    });
  }
}

export function coerceStatus(
  status: string,
  validStatuses: string[],
): { status: string; warning?: string } {
  if (validStatuses.includes(status)) {
    return { status };
  }
  return {
    status: "planned",
    warning: `Unknown status "${status}" mapped to "planned"`,
  };
}

export function coercePriority(priority: string): {
  priority: string;
  warning?: string;
} {
  if ((VALID_PRIORITIES as readonly string[]).includes(priority)) {
    return { priority };
  }
  return {
    priority: "no-priority",
    warning: `Unknown priority "${priority}" mapped to "no-priority"`,
  };
}
