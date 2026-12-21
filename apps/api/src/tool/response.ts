import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { GAUGE_STATUSES } from "../quality/types";
import {
  toolHolderKindSchema,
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
  })
  .openapi("ToolDetail");

export const toolDeletedSchema = z
  .object({ id: z.string() })
  .openapi("ToolDeleted");
