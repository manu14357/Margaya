import { z } from "../openapi";
import { RECORD_FIELD_TYPES } from "./values";

export const recordFieldDefinitionSchema = z
  .object({
    id: z.string(),
    recordType: z.string(),
    key: z.string(),
    name: z.string(),
    type: z.enum(RECORD_FIELD_TYPES),
    options: z.array(z.string()),
    required: z.boolean(),
    position: z.number(),
    active: z.boolean(),
  })
  .openapi("RecordFieldDefinition");

export const recordFieldDefinitionListSchema = z
  .object({ fields: z.array(recordFieldDefinitionSchema) })
  .openapi("RecordFieldDefinitionList");

export const recordFieldValuesSchema = z
  .object({
    fields: z.array(
      recordFieldDefinitionSchema.extend({
        value: z.string().nullable().openapi({
          description:
            "The value as text (lists as a JSON array), or null when unset.",
        }),
      }),
    ),
    canEdit: z.boolean(),
  })
  .openapi("RecordFieldValues");

export const recordTagsSchema = z
  .object({ tags: z.array(z.string()), canEdit: z.boolean() })
  .openapi("RecordTags");

export const tagSuggestionsSchema = z
  .object({ tags: z.array(z.string()) })
  .openapi("RecordTagSuggestions");

export const deletedSchema = z
  .object({ deleted: z.boolean() })
  .openapi("RecordFieldDeleted");
