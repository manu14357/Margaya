import { inArray, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  customFieldDefinitionTable,
  customFieldValueTable,
  taskTable,
} from "../../database/schema";
import { textArray } from "../context";
import type { SetFilterKey } from "./registry";

const VALUE_ALIAS = "custom_field_value_filter";
const fieldValue = alias(customFieldValueTable, VALUE_ALIAS);

function valueExists(fieldId: string, condition: SQL): SQL {
  return sql`exists (
    select 1 from ${customFieldValueTable} as ${sql.identifier(VALUE_ALIAS)}
    where ${fieldValue.taskId} = ${taskTable.id}
      and ${fieldValue.fieldId} = ${fieldId}
      and (${condition})
  )`;
}

/** The task's stored value of a field, with "" read as no value; never rows. */
export function customFieldValueSql(fieldId: string): SQL<string | null> {
  return sql<string | null>`(
    select nullif(${fieldValue.value}, '')
    from ${customFieldValueTable} as ${sql.identifier(VALUE_ALIAS)}
    where ${fieldValue.taskId} = ${taskTable.id}
      and ${fieldValue.fieldId} = ${fieldId}
  )`;
}

/** True when the field stores JSON lists (multi-select, person). */
function isListField(fieldId: string): SQL {
  return sql`exists (
    select 1 from ${customFieldDefinitionTable}
    where ${customFieldDefinitionTable.id} = ${fieldId}
      and ${customFieldDefinitionTable.type} in ('multi_select', 'person')
  )`;
}

/**
 * The elements of a list field's stored value, as a text array (empty when
 * there is none). Only list fields hold JSON, so other values never parse.
 */
export function customFieldListSql(fieldId: string): SQL<string[]> {
  return sql<string[]>`coalesce((
    select array_agg(element)
    from ${customFieldValueTable} as ${sql.identifier(VALUE_ALIAS)},
      jsonb_array_elements_text(${fieldValue.value}::jsonb) as element
    where ${fieldValue.taskId} = ${taskTable.id}
      and ${fieldValue.fieldId} = ${fieldId}
      and left(${fieldValue.value}, 1) = '['
  ), '{}'::text[])`;
}

// Values compare exactly as stored; no row, null and "" all count as no value
// (the board's rule). A list field (multi-select, person) matches when any
// one of its elements is among the values.
export const customFieldKey: SetFilterKey = {
  key: "customField",
  kind: "set",
  needsFieldId: true,
  matchAny: (values, _context, condition) => {
    const fieldId = condition.fieldId ?? "";
    return valueExists(
      fieldId,
      sql`${inArray(fieldValue.value, [...values])} or (case when ${isListField(fieldId)} and left(${fieldValue.value}, 1) = '[' then ${fieldValue.value}::jsonb ?| ${textArray(values)} else false end)`,
    );
  },
  isEmpty: (_context, condition) =>
    sql`not ${valueExists(
      condition.fieldId ?? "",
      sql`${fieldValue.value} is not null and ${fieldValue.value} <> ''`,
    )}`,
};
