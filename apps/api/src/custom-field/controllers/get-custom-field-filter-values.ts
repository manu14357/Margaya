import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import db from "../../database";
import {
  customFieldDefinitionTable,
  customFieldValueTable,
} from "../../database/schema";
import { isListFieldType, parseListValue } from "../field-types";

export default async function getCustomFieldFilterValues(projectId: string) {
  const fields = await db
    .select()
    .from(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.projectId, projectId));

  if (fields.length === 0) {
    return [];
  }
  const rows = await db
    .selectDistinct({
      fieldId: customFieldValueTable.fieldId,
      value: customFieldValueTable.value,
    })
    .from(customFieldValueTable)
    .where(
      and(
        inArray(
          customFieldValueTable.fieldId,
          fields.map((field) => field.id),
        ),
        isNotNull(customFieldValueTable.value),
        ne(customFieldValueTable.value, ""),
      ),
    );
  const typeOf = new Map(fields.map((field) => [field.id, field.type]));
  const valuesByField = new Map<string, Set<string>>();
  for (const row of rows) {
    const bucket = valuesByField.get(row.fieldId) ?? new Set<string>();
    // A filter on a list field matches any one element, so it offers them.
    const values = isListFieldType(typeOf.get(row.fieldId) ?? "")
      ? parseListValue(row.value)
      : [row.value as string];
    for (const value of values) bucket.add(value);
    valuesByField.set(row.fieldId, bucket);
  }
  return fields.map((field) => ({
    fieldId: field.id,
    fieldName: field.name,
    fieldType: field.type,
    values: [...(valuesByField.get(field.id) ?? [])],
  }));
}
