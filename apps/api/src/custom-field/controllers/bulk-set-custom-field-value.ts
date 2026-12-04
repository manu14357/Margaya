import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";

import db from "../../database";
import {
  customFieldDefinitionTable,
  customFieldValueTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { liveTaskCondition } from "../../task/scope";
import { assertTasksUnlocked } from "../../task-approval/guards";
import { parseListValue } from "../field-types";
import { type FieldValueChange, refreshTaskFormulas } from "../formula-values";
import { assertPeopleAllowed } from "../people";
import { assertCustomFieldValue } from "./set-custom-field-value";

const CHUNK_SIZE = 500;

/** Sets (or, with "", clears) one field on many tasks of its project. */
async function bulkSetCustomFieldValue(
  fieldId: string,
  taskIds: string[],
  value: string,
) {
  // Closed tasks in a locking column are read-only (task-approval/).
  await assertTasksUnlocked(taskIds);
  const [field] = await db
    .select()
    .from(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.id, fieldId))
    .limit(1);

  if (!field) {
    throw new HTTPException(404, { message: "Custom field not found" });
  }

  const normalizedValue = assertCustomFieldValue(field, value.trim());
  if (field.type === "person") {
    await assertPeopleAllowed(field.projectId, parseListValue(normalizedValue));
  }

  const tasks = await db
    .select({ id: taskTable.id, projectId: taskTable.projectId })
    .from(taskTable)
    .where(and(inArray(taskTable.id, taskIds), liveTaskCondition));

  if (tasks.length === 0) {
    throw new HTTPException(404, { message: "No tasks found" });
  }
  if (tasks.some((task) => task.projectId !== field.projectId)) {
    throw new HTTPException(400, {
      message: "Every task must be in the custom field's project",
    });
  }

  // The values before the edit, so automation rules can compare.
  const before = new Map<string, string>();
  for (let i = 0; i < tasks.length; i += CHUNK_SIZE) {
    const rows = await db
      .select({
        taskId: customFieldValueTable.taskId,
        value: customFieldValueTable.value,
      })
      .from(customFieldValueTable)
      .where(
        and(
          eq(customFieldValueTable.fieldId, fieldId),
          inArray(
            customFieldValueTable.taskId,
            tasks.slice(i, i + CHUNK_SIZE).map((task) => task.id),
          ),
        ),
      );
    for (const row of rows) before.set(row.taskId, row.value ?? "");
  }

  await db.transaction(async (tx) => {
    for (let i = 0; i < tasks.length; i += CHUNK_SIZE) {
      await tx
        .insert(customFieldValueTable)
        .values(
          tasks.slice(i, i + CHUNK_SIZE).map((task) => ({
            taskId: task.id,
            fieldId,
            value: normalizedValue,
          })),
        )
        .onConflictDoUpdate({
          target: [customFieldValueTable.taskId, customFieldValueTable.fieldId],
          set: { value: sql`excluded.value` },
        });
    }
  });

  await refreshTaskFormulas({
    projectId: field.projectId,
    taskIds: tasks.map((task) => task.id),
    changedFieldIds: [fieldId],
  });

  const changes: FieldValueChange[] = tasks
    .filter((task) => (before.get(task.id) ?? "") !== normalizedValue)
    .map((task) => ({
      taskId: task.id,
      fieldId,
      from: before.get(task.id) ?? null,
      to: normalizedValue,
    }));
  if (changes.length > 0) {
    await publishEvent("custom_field.task_values_changed", {
      projectId: field.projectId,
      changes,
    });
  }

  await publishEvent("custom_field.values_changed", {
    fieldId,
    projectId: field.projectId,
  });

  return { updatedCount: tasks.length };
}

export default bulkSetCustomFieldValue;
