import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";

import db from "../../database";
import {
  customFieldDefinitionTable,
  customFieldValueTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import {
  normalizeCustomFieldValue,
  validateCustomFieldValue,
} from "../../task/validate-task-fields";
import { assertTaskUnlocked } from "../../task-approval/guards";
import {
  MAX_SELECTED_OPTIONS,
  parseListValue,
  readListInput,
} from "../field-types";
import { refreshTaskFormulas } from "../formula-values";
import { assertPeopleAllowed } from "../people";

/** As typed or exported (1200, -0.5, 1e3), not every form Number() reads. */
const isPlainNumber = (value: string) =>
  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) &&
  Number.isFinite(Number(value));

type ValueField = {
  name: string;
  type: string;
  required: boolean;
  options: unknown;
};

/**
 * The value as it is stored, or a 400 unless `value` (already trimmed) fits
 * the field. `stored` is the task's current value: an option removed from the
 * field can be kept, but not newly set. Whether chosen people may be chosen
 * is checked separately (people.ts), as it needs the database.
 */
export function assertCustomFieldValue(
  field: ValueField,
  value: string,
  stored?: string | null,
): string {
  if (field.type === "formula") {
    throw new HTTPException(400, {
      message: "Formula fields are calculated and can't be set",
    });
  }

  if (value.length === 0) {
    if (field.required) {
      throw new HTTPException(400, {
        message: "This custom field is required",
      });
    }
    return "";
  }

  if (
    field.type === "dropdown" &&
    Array.isArray(field.options) &&
    !field.options.includes(value) &&
    value !== stored
  ) {
    throw new HTTPException(400, {
      message: "Invalid option for this custom field",
    });
  }

  if (field.type === "multi_select") {
    const items = readListInput(value);
    if (!items) {
      throw new HTTPException(400, {
        message: "Value must be a JSON array of options",
      });
    }
    const options = Array.isArray(field.options) ? field.options : [];
    const kept = new Set(parseListValue(stored));
    if (items.some((item) => !options.includes(item) && !kept.has(item))) {
      throw new HTTPException(400, {
        message: "Invalid option for this custom field",
      });
    }
    if (items.length > MAX_SELECTED_OPTIONS) {
      throw new HTTPException(400, { message: "Too many options" });
    }
    return normalizeCustomFieldValue(value, field.type, field.options);
  }

  if (field.type === "number" && !isPlainNumber(value)) {
    throw new HTTPException(400, {
      message: "Value must be a valid number",
    });
  }

  if (field.type === "boolean" && value !== "true" && value !== "false") {
    throw new HTTPException(400, {
      message: "Value must be true or false",
    });
  }

  if (
    field.type === "date" ||
    field.type === "datetime" ||
    field.type === "url" ||
    field.type === "person"
  ) {
    const error = validateCustomFieldValue(value, field.type, field.name);
    if (error) throw new HTTPException(400, { message: error });
  }

  return normalizeCustomFieldValue(value, field.type, field.options);
}

async function setCustomFieldValue(
  taskId: string,
  fieldId: string,
  value: string,
  userId?: string,
) {
  // Closed tasks in a locking column are read-only (task-approval/).
  await assertTaskUnlocked(taskId);
  const [task] = await db
    .select({
      projectId: taskTable.projectId,
    })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);

  if (!task) {
    throw new HTTPException(404, {
      message: "Task not found",
    });
  }

  const [field] = await db
    .select()
    .from(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.id, fieldId))
    .limit(1);

  if (!field || field.projectId !== task.projectId) {
    throw new HTTPException(404, {
      message: "Custom field not found",
    });
  }

  const normalizedValue = value.trim();

  // The stored value judges a value outside the options, and automation
  // rules on field changes compare old with new.
  const [stored] = await db
    .select({ value: customFieldValueTable.value })
    .from(customFieldValueTable)
    .where(
      and(
        eq(customFieldValueTable.taskId, taskId),
        eq(customFieldValueTable.fieldId, fieldId),
      ),
    )
    .limit(1);

  const storedValue = assertCustomFieldValue(
    field,
    normalizedValue,
    stored?.value,
  );
  if (field.type === "person") {
    await assertPeopleAllowed(
      task.projectId,
      parseListValue(storedValue),
      parseListValue(stored?.value),
    );
  }

  const [result] = await db
    .insert(customFieldValueTable)
    .values({
      taskId,
      fieldId,
      value: storedValue,
    })
    .onConflictDoUpdate({
      target: [customFieldValueTable.taskId, customFieldValueTable.fieldId],
      set: {
        value: sql`excluded.value`,
      },
    })
    .returning();

  // Formulas reading this field follow before anyone is told to refetch.
  await refreshTaskFormulas({
    projectId: task.projectId,
    taskIds: [taskId],
    changedFieldIds: [fieldId],
  });

  // Lists group and sort by these values, so other clients must refetch.
  // oldValue/newValue feed automation rules; webhooks never carry custom
  // field data (webhook/catalog.ts) and socket hints carry only ids.
  await publishEvent("task.custom_field_changed", {
    taskId,
    fieldId,
    projectId: task.projectId,
    userId,
    oldValue: stored?.value ?? null,
    newValue: storedValue,
  });

  return result;
}

export default setCustomFieldValue;
