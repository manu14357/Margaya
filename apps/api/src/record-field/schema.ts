import { z } from "../openapi";
import {
  MAX_FIELD_OPTIONS,
  MAX_RECORD_TAGS,
  RECORD_FIELD_TYPES,
} from "./values";

const recordType = z.string().max(64).openapi({
  description: "The app record type, for example item.",
});

export const fieldTypeParam = z.object({ workspaceId: z.string(), recordType });

export const fieldDefinitionParam = fieldTypeParam.extend({
  fieldId: z.string().max(64),
});

export const recordParam = z.object({
  workspaceId: z.string(),
  recordType,
  recordId: z.string().max(64),
});

export const listDefinitionsQuery = z.object({
  includeArchived: z.enum(["true", "false"]).optional().openapi({
    description: "true lists archived fields too (for settings).",
  }),
});

const name = z.string().trim().min(1).max(80);
const options = z.array(z.string().max(100)).max(MAX_FIELD_OPTIONS);

export const createFieldDefinitionBody = z
  .object({
    name,
    type: z.enum(RECORD_FIELD_TYPES),
    options: options.optional(),
    required: z.boolean().optional(),
  })
  .openapi("CreateRecordFieldRequest");

export const updateFieldDefinitionBody = z
  .object({
    name: name.optional(),
    options: options.optional().openapi({
      description:
        "The full list of choices for dropdown and multi-select fields. Removing a choice that records use is refused.",
    }),
    required: z.boolean().optional(),
    active: z.boolean().optional().openapi({
      description: "false archives the field: hidden on records, values kept.",
    }),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .openapi("UpdateRecordFieldRequest");

export const setFieldValuesBody = z
  .object({
    values: z
      .record(z.string().max(64), z.string().max(10_000).nullable())
      .openapi({
        description:
          "Field id to value as text: numbers as digits, dates as YYYY-MM-DD, booleans as true or false, multi-select as a JSON array of options. null or an empty string clears the value. Fields left out keep their value.",
      }),
  })
  .openapi("SetRecordFieldValuesRequest");

export const setTagsBody = z
  .object({
    tags: z.array(z.string().max(200)).max(MAX_RECORD_TAGS).openapi({
      description:
        "The record's full tag list; tags are trimmed and unique ignoring case.",
    }),
  })
  .openapi("SetRecordTagsRequest");

export const tagSuggestionQuery = z.object({
  q: z.string().max(40).optional(),
});
