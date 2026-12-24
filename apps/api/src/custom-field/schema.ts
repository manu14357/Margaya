import { z } from "../openapi";
import { CUSTOM_FIELD_TYPES } from "./field-types";

export const projectIdParam = z.object({
  projectId: z.string(),
});

export const taskIdParam = z.object({
  taskId: z.string(),
});

export const customFieldIdParam = z.object({
  id: z.string(),
});

const FORMULA_DESCRIPTION =
  'Formula fields only: `{ "expression": <node> }`, a JSON tree the API checks and computes (never code). Nodes: `{ "type": "number", "value": 3 }`; `{ "type": "field", "fieldId": "…" }` (a number field where a number is needed, a date or date-time field where a date is needed, never another formula); `{ "type": "taskDate", "date": "startDate" | "dueDate" | "createdAt" | "completedAt" }`; `{ "type": "arithmetic", "op": "add" | "subtract" | "multiply" | "divide", "left": <number>, "right": <number> }`; `{ "type": "addDays", "date": <date>, "days": <number>, "unit": "days" | "businessDays" }` (a date); `{ "type": "daysBetween", "from": <date>, "to": <date>, "unit": "days" | "businessDays" }` (to minus from, a number). At most 8 levels, 40 nodes and 10 fields. Business days follow the working days and holidays of the workspace. The result (number or date) is derived and returned as `result`.';

export const formulaInput = z
  .record(z.string(), z.unknown())
  .openapi({ description: FORMULA_DESCRIPTION });

export const createCustomFieldBody = z.object({
  projectId: z.string(),
  name: z.string().trim().min(1).max(255),
  type: z.enum(CUSTOM_FIELD_TYPES).openapi({
    description:
      "multi_select keeps options like dropdown and stores a JSON array of them; person stores a JSON array of user ids (members who can see the project) and can't be required or have a default; url takes an http or https address; datetime takes ISO 8601 with a time zone offset and is stored in UTC; formula is calculated from `formula` and can't be set, required or given a default.",
  }),
  required: z.boolean().optional().default(false),
  defaultValue: z.string().optional(),
  options: z.array(z.string()).optional().openapi({
    description: "Dropdown and multi-select fields: the options, in order.",
  }),
  formula: formulaInput.optional(),
});

const OPTION_MAX_LENGTH = 128;

export const updateCustomFieldBody = z.strictObject({
  name: z.string().trim().min(1).max(255).optional(),
  options: z
    .array(z.string().max(OPTION_MAX_LENGTH))
    .min(1)
    .max(200)
    .optional()
    .openapi({
      description:
        "Dropdown and multi-select fields: the full new list, in display order. An option left out without a rename is removed: tasks keep the value until someone changes it, lists still group and sort by it, and it can't be newly set. Filter menus stop offering it, while a filter already set on it keeps matching.",
    }),
  renamedOptions: z
    .array(
      z.object({
        from: z.string().max(OPTION_MAX_LENGTH),
        to: z.string().max(OPTION_MAX_LENGTH),
      }),
    )
    .max(200)
    .optional()
    .openapi({
      description:
        "Renames applied with options: tasks, the default value, saved view filters, automation conditions and drafts move to the new text. A rename to another listed option merges the two.",
    }),
  formula: formulaInput.optional().openapi({
    description: `${FORMULA_DESCRIPTION} Changing it recomputes every task.`,
  }),
  defaultValue: z.string().nullable().optional().openapi({
    description:
      "The value new tasks start with; null clears it. It must be valid for the field and stay one of the options, and a required field must keep one. It never changes existing tasks.",
  }),
});

export const reorderCustomFieldsBody = z.object({
  fields: z.array(
    z.object({
      id: z.string(),
      position: z.number(),
    }),
  ),
});

const VALUE_DESCRIPTION =
  'The value as text; an empty string clears it. Multi-select and person fields take a JSON array (`["Red","Blue"]`, `["<user id>"]`), date-time fields ISO 8601 with an offset, url fields an http or https address. Formula fields are calculated and refuse any value.';

export const setCustomFieldValueBody = z.object({
  taskId: z.string(),
  fieldId: z.string(),
  value: z.string().openapi({ description: VALUE_DESCRIPTION }),
});

export const bulkSetCustomFieldValueBody = z.object({
  taskIds: z.array(z.string()).min(1).max(5000),
  fieldId: z.string(),
  value: z.string().openapi({
    description: `The new value on every task. ${VALUE_DESCRIPTION}`,
  }),
});
