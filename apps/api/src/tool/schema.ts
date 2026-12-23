import { z } from "../openapi";
import {
  MAX_LOCATION,
  MAX_NOTES,
  MAX_SERIAL,
  MAX_TOOL_LIFE,
  MAX_TOOL_NAME,
  TOOL_HOLDER_KINDS,
  TOOL_LIFE_STATES,
  TOOL_STATES,
  TOOL_STATUSES,
} from "./types";

// Request shapes of the tool crib.

const id = z.string().min(1).max(64);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) =>
      value ? value : value === undefined ? undefined : null,
    );

export const toolStatusSchema = z.enum(TOOL_STATUSES).openapi({
  description:
    "active: in use. lost: can't be found; it can't go out until marked active again. retired: kept for its history only.",
});
export const toolStateSchema = z.enum(TOOL_STATES).openapi({
  description:
    "in: in the crib. out: handed out. overdue: handed out and past its due-back time. Worked out on read.",
});
export const toolHolderKindSchema = z.enum(TOOL_HOLDER_KINDS);

export const toolLifeStateSchema = z.enum(TOOL_LIFE_STATES).openapi({
  description:
    "none: no limit; ok; due: from 90 % of the limit; spent: at the limit, can't be handed out; overridden: at the limit but allowed past it until reset.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const toolParam = z.object({ id: z.string() });

export const listToolsQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z
    .enum([...TOOL_STATUSES, "all"])
    .optional()
    .openapi({ description: "Default: active." }),
  state: toolStateSchema.optional(),
  holderUserId: id.optional().openapi({
    description: "Only tools out with this member.",
  }),
});

export const createToolBody = z.object({
  name: z.string().trim().min(1).max(MAX_TOOL_NAME),
  serialNumber: optionalText(MAX_SERIAL),
  itemId: id.nullable().optional().openapi({
    description: "An item of kind tool: what kind of tool this is.",
  }),
  gaugeId: id.nullable().optional().openapi({
    description:
      "A gauge (its register item id) this tool stands for; its calibration then decides whether the tool can go out.",
  }),
  siteId: id.nullable().optional(),
  location: optionalText(MAX_LOCATION),
  notes: optionalText(MAX_NOTES),
  lifeLimit: z
    .number()
    .int()
    .min(1)
    .max(MAX_TOOL_LIFE)
    .nullable()
    .optional()
    .openapi({
      description:
        "Uses (cycles, pieces) before it needs regrinding or replacing; null: no limit. At 90 % a notice goes out; at the limit it can't be handed out.",
    }),
});

export const updateToolBody = createToolBody.partial().extend({
  status: toolStatusSchema.optional(),
});

export const checkOutBody = z
  .object({
    holderKind: toolHolderKindSchema,
    userId: id.optional(),
    contractorId: id.optional(),
    workOrderId: id.optional(),
    dueBackAt: z.iso
      .datetime({ offset: true })
      .nullable()
      .optional()
      .openapi({ description: "When it should be back; null: no due time." }),
    note: optionalText(MAX_NOTES),
  })
  .refine(
    (body) =>
      (body.holderKind === "member" && Boolean(body.userId)) ||
      (body.holderKind === "contractor" && Boolean(body.contractorId)) ||
      (body.holderKind === "work_order" && Boolean(body.workOrderId)),
    { message: "Name the member, contractor or work order the tool goes to" },
  );

export const checkInBody = z.object({
  note: optionalText(MAX_NOTES),
});

export const recordUsesBody = z
  .object({
    quantity: z
      .number()
      .int()
      .min(-MAX_TOOL_LIFE)
      .max(MAX_TOOL_LIFE)
      .refine((value) => value !== 0, "Count at least one use")
      .openapi({
        description:
          "Uses to add; a negative number corrects a miscount (the count never drops below zero). Bringing a tool at its limit back below it needs tool:update.",
      }),
    note: optionalText(MAX_NOTES),
  })
  .openapi("RecordToolUses");

export const resetLifeBody = z
  .object({
    // What was done, for example reground or replaced.
    note: optionalText(MAX_NOTES),
  })
  .openapi("ResetToolLife");

export const overrideLifeBody = z
  .object({ reason: z.string().trim().min(1).max(MAX_NOTES) })
  .openapi("OverrideToolLife");
