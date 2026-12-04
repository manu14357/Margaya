import { eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  customFieldDefinitionTable,
  customFieldValueTable,
  projectTable,
  taskTable,
} from "../../database/schema";

import { publishEvent } from "../../events";
import {
  normalizeCustomFieldValue,
  validateCustomFieldValue,
} from "../../task/validate-task-fields";
import { isOptionFieldType } from "../field-types";
import { FormulaError, parseFormulaDefinition } from "../formula";
import { refreshFormulaValues } from "../formula-values";

function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

/** A formula checked against the project's other fields, for a 400 early. */
export async function checkFormula(
  projectId: string,
  formula: unknown,
  selfId?: string,
) {
  const fields = await db
    .select({
      id: customFieldDefinitionTable.id,
      type: customFieldDefinitionTable.type,
    })
    .from(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.projectId, projectId));
  const byId = new Map(
    fields.filter((field) => field.id !== selfId).map((f) => [f.id, f]),
  );
  try {
    return parseFormulaDefinition(formula, (id) => byId.get(id)).definition;
  } catch (error) {
    if (error instanceof FormulaError) badRequest(error.message);
    throw error;
  }
}

async function createCustomField(
  projectId: string,
  name: string,
  type: string,
  required: boolean,
  defaultValue?: string,
  options?: string[],
  formula?: unknown,
) {
  const [project] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);

  if (!project) {
    throw new HTTPException(404, { message: "Project not found" });
  }

  const hasDefault =
    defaultValue !== undefined &&
    defaultValue !== null &&
    defaultValue.trim() !== "";

  if (type === "formula") {
    if (required)
      badRequest("Formula fields are calculated and can't be required");
    if (hasDefault) badRequest("Formula fields can't have a default value");
    if (options?.length) badRequest("Formula fields have no options");
    if (formula === undefined || formula === null) {
      badRequest("Formula fields need a formula");
    }
  } else if (formula !== undefined && formula !== null) {
    badRequest("Only formula fields have a formula");
  }
  if (type === "person" && (required || hasDefault)) {
    badRequest("Person fields can't be required or have a default value");
  }
  if (options?.length && !isOptionFieldType(type)) {
    badRequest("Only dropdown and multi-select fields have options");
  }

  if (required && !hasDefault) {
    badRequest("Required fields must have a default value");
  }

  const trimmedOptions = options?.map((option) => option.trim());
  if (
    isOptionFieldType(type) &&
    (!trimmedOptions ||
      trimmedOptions.length === 0 ||
      trimmedOptions.some((option) => !option))
  ) {
    badRequest(
      type === "dropdown"
        ? "Dropdown fields must have at least one option"
        : "Multi-select fields must have at least one option",
    );
  }
  if (
    trimmedOptions &&
    new Set(trimmedOptions).size !== trimmedOptions.length
  ) {
    badRequest("Options must be different from each other");
  }

  let storedDefaultValue: string | undefined = defaultValue;
  if (hasDefault && defaultValue !== undefined) {
    const trimmedValue = defaultValue.trim();
    if (type === "number") {
      const numberRegex = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
      const parsed = Number(trimmedValue);
      if (
        !numberRegex.test(trimmedValue) ||
        Number.isNaN(parsed) ||
        !Number.isFinite(parsed)
      ) {
        badRequest(
          "Default value must be a valid number for number type fields",
        );
      }
    } else if (type === "boolean") {
      if (trimmedValue !== "true" && trimmedValue !== "false") {
        badRequest(
          "Default value must be 'true' or 'false' for boolean type fields",
        );
      }
    } else if (type === "dropdown") {
      if (!trimmedOptions?.includes(trimmedValue)) {
        badRequest("Default value must be one of the dropdown options");
      }
    } else if (type !== "text") {
      const error = validateCustomFieldValue(
        trimmedValue,
        type,
        name,
        trimmedOptions,
      );
      if (error) badRequest(error);
    }
    storedDefaultValue =
      type === "text"
        ? defaultValue
        : normalizeCustomFieldValue(trimmedValue, type, trimmedOptions);
  }

  const definition =
    type === "formula" ? await checkFormula(projectId, formula) : null;

  const [maxPositionResult] = await db
    .select({ maxPosition: max(customFieldDefinitionTable.position) })
    .from(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.projectId, projectId));

  const field = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(customFieldDefinitionTable)
      .values({
        projectId,
        name,
        type,
        required,
        defaultValue: storedDefaultValue ?? null,
        options: trimmedOptions ?? null,
        formula: definition,
        position: (maxPositionResult?.maxPosition ?? 0) + 1,
      })
      .returning();

    if (!created) {
      throw new HTTPException(500, {
        message: "Failed to create custom field",
      });
    }

    if (storedDefaultValue != null && storedDefaultValue.trim() !== "") {
      const tasks = await tx
        .select({ id: taskTable.id })
        .from(taskTable)
        .where(eq(taskTable.projectId, projectId));

      const CHUNK_SIZE = 500;
      for (let i = 0; i < tasks.length; i += CHUNK_SIZE) {
        await tx
          .insert(customFieldValueTable)
          .values(
            tasks.slice(i, i + CHUNK_SIZE).map((task) => ({
              taskId: task.id,
              fieldId: created.id,
              value: storedDefaultValue,
            })),
          )
          .onConflictDoNothing();
      }
    }

    // A new formula starts with its value on every task.
    if (definition) {
      await refreshFormulaValues(
        { projectId, formulaFieldIds: [created.id] },
        tx,
      );
    }

    return created;
  });

  await publishEvent("custom_field.created", {
    fieldId: field.id,
    projectId: field.projectId,
  });

  return field;
}

export default createCustomField;
