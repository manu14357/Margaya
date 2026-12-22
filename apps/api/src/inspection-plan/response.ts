import {
  INSPECTION_CHARACTERISTIC_KINDS,
  INSPECTION_FREQUENCIES,
  INSPECTION_PLAN_STATUSES,
  INSPECTION_PLAN_USAGES,
  INSPECTION_SAMPLING_RULES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const planItemRef = z
  .object({
    id: z.string(),
    number: z.string(),
    name: z.string(),
    revision: z.string().nullable(),
  })
  .nullable()
  .openapi("InspectionPlanItemRef");

export const planSupplierRef = z
  .object({ id: z.string(), number: z.string(), name: z.string() })
  .nullable()
  .openapi("InspectionPlanSupplierRef");

const operationRef = z
  .object({ id: z.string(), name: z.string(), position: z.number() })
  .nullable();

export const characteristicSchema = z
  .object({
    id: z.string(),
    key: z.string(),
    position: z.number(),
    name: z.string(),
    kind: z.enum(INSPECTION_CHARACTERISTIC_KINDS),
    nominal: z.number().nullable(),
    lowerLimit: z.number().nullable(),
    upperLimit: z.number().nullable(),
    unit: z.string().nullable(),
    choices: z.array(z.string()),
    acceptedChoices: z.array(z.string()),
    method: z.string().nullable(),
    gaugeKind: z.string().nullable(),
    gauge: z
      .object({ id: z.string(), name: z.string(), number: z.string() })
      .nullable(),
    frequency: z.enum(INSPECTION_FREQUENCIES),
    frequencyN: z.number().nullable(),
    critical: z.boolean(),
    reactionPlan: z.string().nullable(),
    balloonNumber: z.number().nullable().openapi({
      description: "Its balloon on the drawing, when it was made from one.",
    }),
    drawingId: z.string().nullable().openapi({
      description:
        "The drawing revision that shows the balloon: the one whose `key` is this characteristic's.",
    }),
  })
  .openapi("InspectionCharacteristic");

const planBase = {
  id: z.string(),
  familyId: z.string(),
  number: z.string(),
  revision: z.number(),
  status: z.enum(INSPECTION_PLAN_STATUSES),
  name: z.string(),
  description: z
    .string()
    .nullable()
    .openapi({ description: "Instructions for the inspector, in Markdown." }),
  parameters: z.array(z.object({ name: z.string(), value: z.string() })),
  usage: z.enum(INSPECTION_PLAN_USAGES),
  item: planItemRef,
  operation: operationRef,
  supplier: planSupplierRef,
  samplingRule: z.enum(INSPECTION_SAMPLING_RULES),
  sampleCount: z.number().nullable(),
  samplePercent: z.number().nullable(),
  aqlLevel: z.string().nullable(),
  aqlValue: z.number().nullable(),
  reviewRequired: z.boolean(),
  activatedAt: nullableResponseTimestamp,
  archivedAt: nullableResponseTimestamp,
  createdAt: responseTimestamp,
  updatedAt: responseTimestamp,
};

export const planSummarySchema = z
  .object({ ...planBase, characteristicCount: z.number() })
  .openapi("InspectionPlanSummary");

export const planListSchema = z
  .object({ plans: z.array(planSummarySchema) })
  .openapi("InspectionPlanList");

export const planSchema = z
  .object({
    ...planBase,
    lotCount: z.number(),
    characteristics: z.array(characteristicSchema),
    revisions: z.array(
      z.object({
        id: z.string(),
        revision: z.number(),
        status: z.enum(INSPECTION_PLAN_STATUSES),
        activatedAt: nullableResponseTimestamp,
        archivedAt: nullableResponseTimestamp,
      }),
    ),
  })
  .openapi("InspectionPlan");

export const controlPlanSchema = z
  .object({
    item: z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      revision: z.string().nullable(),
    }),
    stages: z.array(
      z.object({
        stage: z.enum(INSPECTION_PLAN_USAGES),
        plan: z.object(planBase),
        characteristics: z.array(characteristicSchema),
      }),
    ),
  })
  .openapi("ControlPlan");

export const samplingPreviewSchema = z
  .object({
    severity: z.enum(["normal", "tightened", "reduced"]),
    codeLetter: z.string().nullable(),
    sampleSize: z.number(),
    accept: z.number(),
    reject: z.number(),
  })
  .array()
  .openapi("SamplingPreview");

export const deletedSchema = z
  .object({ deleted: z.literal(true) })
  .openapi("InspectionPlanDeleted");
