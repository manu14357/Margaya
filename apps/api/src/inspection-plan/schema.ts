import {
  INSPECTION_CHARACTERISTIC_KINDS,
  INSPECTION_FREQUENCIES,
  INSPECTION_PLAN_STATUSES,
  INSPECTION_PLAN_USAGES,
  INSPECTION_SAMPLING_RULES,
} from "../database/schema";
import { z } from "../openapi";
import { AQL_LEVELS, AQL_VALUES } from "./sampling";
import { MAX_CHARACTERISTICS } from "./service";

const id = (description: string) => z.string().min(1).openapi({ description });
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => text(max).nullable().optional();
const finite = z.number().finite().min(-1e12).max(1e12);

export const workspaceIdParam = z.object({
  workspaceId: id("The workspace's id."),
});
export const planIdParam = z.object({
  planId: id("The inspection plan's id."),
});
export const itemIdParam = z.object({
  workspaceId: id("The workspace's id."),
  itemId: id("The item's id."),
});

export const characteristicBody = z
  .object({
    key: z.string().max(64).nullable().optional().openapi({
      description:
        "Keep the key of a characteristic copied from an earlier revision, so its results line up. Leave out for a new one.",
    }),
    name: text(200).min(1),
    kind: z.enum(INSPECTION_CHARACTERISTIC_KINDS).openapi({
      description:
        "number: a reading checked against inclusive limits. pass_fail: a yes or no check. choice: one of a list, some of which pass.",
    }),
    nominal: finite.nullable().optional(),
    lowerLimit: finite.nullable().optional(),
    upperLimit: finite.nullable().optional(),
    unit: optionalText(40),
    choices: z.array(text(100)).max(30).optional(),
    acceptedChoices: z.array(text(100)).max(30).optional(),
    method: optionalText(500),
    gaugeKind: optionalText(100).openapi({
      description: "The kind of gauge to measure with (caliper, CMM ...).",
    }),
    gaugeId: z.string().min(1).nullable().optional().openapi({
      description: "One named gauge (its asset id) to measure with.",
    }),
    frequency: z.enum(INSPECTION_FREQUENCIES).optional().openapi({
      description:
        "every_lot (default); every_nth_lot: the first lot, then every Nth; first_piece: one sample only.",
    }),
    frequencyN: z.number().int().min(2).max(1000).nullable().optional(),
    critical: z.boolean().optional().openapi({
      description: "A failure rejects the lot whatever the accept number.",
    }),
    reactionPlan: optionalText(1000).openapi({
      description: "What to do when it fails; printed on the control plan.",
    }),
  })
  .openapi("InspectionCharacteristicInput");

export const MAX_PLAN_PARAMETERS = 50;

const planParameters = z
  .array(
    z.object({
      name: text(100).min(1),
      value: text(500),
    }),
  )
  .max(MAX_PLAN_PARAMETERS)
  .refine(
    (rows) =>
      new Set(rows.map((row) => row.name.toLowerCase())).size === rows.length,
    { message: "Each parameter needs a different name" },
  )
  .openapi("InspectionPlanParameters", {
    description:
      "Fixed settings the inspection runs with, in order, such as a CMM program or a test temperature. The whole list; replaces the draft's.",
  });

const planFields = {
  name: text(200).min(1),
  description: optionalText(20_000).openapi({
    description: "Instructions for the inspector, in Markdown.",
  }),
  parameters: planParameters.optional(),
  usage: z.enum(INSPECTION_PLAN_USAGES).openapi({
    description:
      "receipt: goods arriving (an item, a supplier or both). operation: an operation of an item's make method. final: the finished item of a work order.",
  }),
  itemId: z.string().min(1).nullable().optional(),
  operationId: z.string().min(1).nullable().optional().openapi({
    description: "An operation of one of the item's make methods.",
  }),
  supplierId: z.string().min(1).nullable().optional(),
  samplingRule: z.enum(INSPECTION_SAMPLING_RULES).optional().openapi({
    description:
      "all (default), first_n (sampleCount), percent (samplePercent) or aql (aqlLevel and aqlValue, ISO 2859-1 / ANSI Z1.4 single sampling).",
  }),
  sampleCount: z.number().int().min(1).max(100000).nullable().optional(),
  samplePercent: z.number().gt(0).max(100).nullable().optional(),
  aqlLevel: z.enum(AQL_LEVELS).nullable().optional(),
  aqlValue: z
    .number()
    .refine((value) => (AQL_VALUES as readonly number[]).includes(value), {
      message: `one of ${AQL_VALUES.join(", ")}`,
    })
    .nullable()
    .optional(),
  reviewRequired: z.boolean().optional().openapi({
    description:
      "Lot decisions need a second person's approval (not anyone who recorded or decided) before they count.",
  }),
  characteristics: z
    .array(characteristicBody)
    .max(MAX_CHARACTERISTICS)
    .optional()
    .openapi({
      description: "The whole list, in order; replaces the draft's.",
    }),
};

export const createPlanBody = z
  .object(planFields)
  .openapi("CreateInspectionPlan");

export const updatePlanBody = z
  .object({
    ...planFields,
    name: planFields.name.optional(),
    usage: planFields.usage.optional(),
  })
  .openapi("UpdateInspectionPlan");

export const listPlansQuery = z.object({
  status: z
    .enum([...INSPECTION_PLAN_STATUSES, "current"] as const)
    .optional()
    .openapi({
      description:
        "current (default): each plan's draft and active revision. Or one status.",
    }),
  usage: z.enum(INSPECTION_PLAN_USAGES).optional(),
  itemId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  q: z.string().max(200).optional(),
});

export const samplingPreviewQuery = z.object({
  lotSize: z.coerce.number().int().min(1).max(10_000_000),
  level: z.enum(AQL_LEVELS),
  aql: z.coerce
    .number()
    .refine((value) => (AQL_VALUES as readonly number[]).includes(value)),
});
