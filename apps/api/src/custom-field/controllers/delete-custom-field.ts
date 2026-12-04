import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  customFieldDefinitionTable,
  projectTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { formulaFieldIds } from "../formula";

async function deleteCustomField(id: string) {
  const [field] = await db
    .select({
      projectId: customFieldDefinitionTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(customFieldDefinitionTable)
    .innerJoin(
      projectTable,
      eq(projectTable.id, customFieldDefinitionTable.projectId),
    )
    .where(eq(customFieldDefinitionTable.id, id))
    .limit(1);

  if (!field) {
    throw new HTTPException(404, {
      message: "Custom field or project not found",
    });
  }

  if (!field.workspaceId) {
    throw new HTTPException(400, {
      message: "The project is not associated with a workspace",
    });
  }

  // Formulas never lose an input silently: the formula changes first.
  const formulas = await db
    .select({
      name: customFieldDefinitionTable.name,
      formula: customFieldDefinitionTable.formula,
    })
    .from(customFieldDefinitionTable)
    .where(
      and(
        eq(customFieldDefinitionTable.projectId, field.projectId),
        eq(customFieldDefinitionTable.type, "formula"),
      ),
    );
  const reader = formulas.find((formula) =>
    formulaFieldIds(formula.formula).includes(id),
  );
  if (reader) {
    throw new HTTPException(400, {
      message: `The formula field "${reader.name}" uses this field. Change that formula first.`,
    });
  }

  const [deleted] = await db
    .delete(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.id, id))
    .returning();

  if (!deleted) {
    throw new HTTPException(404, {
      message: "Custom field not found",
    });
  }

  await publishEvent("custom_field.deleted", {
    fieldId: id,
    projectId: field.projectId,
  });

  return {
    ...deleted,
    workspaceId: field.workspaceId,
  };
}

export default deleteCustomField;
