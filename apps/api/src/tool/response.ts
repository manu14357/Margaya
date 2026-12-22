import { TOOL_LIFE_ENTRY_KINDS } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { GAUGE_STATUSES } from "../quality/types";
import {
  toolHolderKindSchema,
  toolLifeStateSchema,
  toolStateSchema,
  toolStatusSchema,
} from "./schema";

// Responses of the tool crib. Tools carry no cost or price.

const personRefSchema = z
  .object({ id: z.string(), name: z.string() })
  .openapi("ToolPersonRef");

export const toolHolderSchema = z
  .object({
    kind: toolHolderKindSchema,
    id: z.string().nullable().openapi({
      description:
        "The member, contractor or work order. Null when it was removed, or the work order is in a project the caller can't see.",
    }),
    name: z.string().nullable().openapi({
      description:
        "The person's or contractor's name, or the work order's number.",
    }),
  })
  .openapi("ToolHolder");

export const toolCheckoutSchema = z
  .object({
    id: z.string(),
    holder: toolHolderSchema,
    checkedOutAt: responseTimestamp,
    checkedOutBy: personRefSchema.nullable(),
    dueBackAt: nullableResponseTimestamp,
    note: z.string().nullable(),
    returnedAt: nullableResponseTimestamp,
    returnedBy: personRefSchema.nullable(),
    returnNote: z.string().nullable(),
    overdue: z.boolean(),
  })
  .openapi("ToolCheckout");

export const toolLifeSchema = z
  .object({
    limit: z.number().int().nullable(),
    used: z.number().int(),
    remaining: z.number().int().nullable(),
    dueAt: z.number().int().nullable().openapi({
      description: "The count at which the due notice goes out.",
    }),
    state: toolLifeStateSchema,
    override: z
      .object({ reason: z.string(), at: nullableResponseTimestamp })
      .nullable()
      .openapi({ description: "Why it is allowed past its limit." }),
  })
  .openapi("ToolLife");

export const toolLifeEntrySchema = z
  .object({
    id: z.string(),
    kind: z.enum(TOOL_LIFE_ENTRY_KINDS),
    quantity: z.number().int().openapi({
      description:
        "use: the uses added (negative: a correction); reset: the count before.",
    }),
    usedAfter: z.number().int(),
    workOrder: z
      .object({ id: z.string(), number: z.string() })
      .nullable()
      .openapi({
        description:
          "The work order whose operation counted it; null when counted by hand or the order is in a project you can't see.",
      }),
    note: z.string().nullable(),
    by: personRefSchema.nullable(),
    createdAt: responseTimestamp,
  })
  .openapi("ToolLifeEntry");

export const toolSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    number: z.string(),
    name: z.string(),
    serialNumber: z.string().nullable(),
    item: z
      .object({ id: z.string(), number: z.string(), name: z.string() })
      .nullable(),
    gauge: z
      .object({
        id: z.string(),
        number: z.string(),
        name: z.string(),
        status: z.enum(GAUGE_STATUSES),
        nextCalibrationDue: nullableResponseTimestamp,
      })
      .nullable()
      .openapi({ description: "The gauge this tool stands for, if any." }),
    site: z.object({ id: z.string(), name: z.string() }).nullable(),
    location: z.string().nullable(),
    status: toolStatusSchema,
    notes: z.string().nullable(),
    state: toolStateSchema,
    checkout: toolCheckoutSchema.nullable().openapi({
      description: "Who has it now; null while it is in.",
    }),
    life: toolLifeSchema,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Tool");

export const toolListSchema = z
  .object({
    items: z.array(toolSchema),
    truncated: z.boolean(),
  })
  .openapi("ToolList");

export const toolDetailSchema = toolSchema
  .extend({
    history: z.array(toolCheckoutSchema).openapi({
      description: "Its last hand-outs, newest first.",
    }),
    lifeLog: z.array(toolLifeEntrySchema).openapi({
      description: "Its last 50 life entries, newest first.",
    }),
  })
  .openapi("ToolDetail");

export const toolDeletedSchema = z
  .object({ id: z.string() })
  .openapi("ToolDeleted");
