import {
  INSPECTION_LOT_SOURCES,
  INSPECTION_LOT_STATUSES,
  INSPECTION_PLAN_USAGES,
  WORK_ORDER_STATUSES,
} from "../database/schema";
import {
  characteristicSchema,
  planItemRef,
  planSupplierRef,
} from "../inspection-plan/response";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

const ref = z.object({ id: z.string(), number: z.string() });
const person = z
  .object({ id: z.string(), name: z.string() })
  .nullable()
  .openapi("InspectionLotPerson");

const lotBase = {
  id: z.string(),
  number: z.string(),
  status: z.enum(INSPECTION_LOT_STATUSES),
  source: z.enum(INSPECTION_LOT_SOURCES),
  plan: z
    .object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
      revision: z.number(),
      usage: z.enum(INSPECTION_PLAN_USAGES),
    })
    .nullable(),
  item: planItemRef,
  supplier: planSupplierRef,
  document: ref.nullable().openapi({
    description: "The receipt a goods-in lot came from.",
  }),
  workOrder: ref
    .extend({ status: z.enum(WORK_ORDER_STATUSES) })
    .nullable()
    .openapi({ description: "The work order whose pieces it is about." }),
  operation: z
    .object({ id: z.string(), name: z.string(), position: z.number() })
    .nullable(),
  reference: z.string().nullable(),
  lotSize: z.string(),
  sampleSize: z.number(),
  severity: z.enum(["normal", "tightened", "reduced"]),
  codeLetter: z.string().nullable(),
  acceptNumber: z.number(),
  rejectNumber: z.number(),
  reviewRequired: z.boolean(),
  proposedResult: z.enum(["accepted", "rejected"]).nullable(),
  acceptedQuantity: z.string().nullable().openapi({
    description:
      "A partial acceptance: how much of the lot is accepted. Null when the whole lot follows its result.",
  }),
  rejectedQuantity: z.string().nullable().openapi({
    description: "A partial acceptance: the rest of the lot, rejected.",
  }),
  decidedAt: nullableResponseTimestamp,
  reviewedAt: nullableResponseTimestamp,
  qualityIssueId: z.string().nullable(),
  createdAt: responseTimestamp,
  updatedAt: responseTimestamp,
};

export const lotSummarySchema = z
  .object(lotBase)
  .openapi("InspectionLotSummary");

export const lotListSchema = z
  .object({ lots: z.array(lotSummarySchema) })
  .openapi("InspectionLotList");

const gaugeRef = z
  .object({ id: z.string(), name: z.string(), number: z.string() })
  .nullable();

export const measurementSchema = z
  .object({
    id: z.string(),
    characteristicId: z.string(),
    sampleIndex: z.number(),
    numberValue: z.number().nullable(),
    result: z.enum(["pass", "fail"]).nullable(),
    choiceValue: z.string().nullable(),
    gauge: gaugeRef,
    gaugeStatus: z.string().nullable(),
    note: z.string().nullable(),
    recordedBy: person,
    recordedAt: responseTimestamp,
  })
  .openapi("InspectionMeasurement");

export const verdictSchema = z
  .object({
    complete: z.boolean(),
    suggestion: z.enum(["accepted", "rejected"]).nullable(),
    tallies: z.array(
      z.object({
        id: z.string(),
        samples: z.number(),
        recorded: z.number(),
        failed: z.number(),
      }),
    ),
    rejectedBy: z.array(z.string()),
  })
  .openapi("InspectionLotVerdict");

export const lotSchema = z
  .object({
    ...lotBase,
    decidedBy: person,
    decisionNote: z.string().nullable(),
    reviewedBy: person,
    reviewNote: z.string().nullable(),
    createdBy: person,
    characteristics: z.array(
      characteristicSchema.extend({
        samples: z.number().openapi({
          description:
            "How many samples of this characteristic the lot checks.",
        }),
      }),
    ),
    measurements: z.array(measurementSchema),
    verdict: verdictSchema,
    planGuide: z
      .object({
        text: z.string().nullable(),
        parameters: z.array(z.object({ name: z.string(), value: z.string() })),
      })
      .openapi({
        description:
          "The plan revision's instructions for the inspector (Markdown) and its parameters.",
      }),
    sampleLabels: z.record(z.string(), z.string()).openapi({
      description:
        "The piece each sample is: sample number (as text) to its scanned serial or label.",
    }),
    mayReview: z.boolean().openapi({
      description:
        "The caller may review the lot now: it waits for review and they neither recorded a reading nor decided it.",
    }),
    rejectTransfer: ref.nullable().optional().openapi({
      description:
        "After a final rejection of a goods-in lot: the transfer that moved the goods to the reject location.",
    }),
  })
  .openapi("InspectionLot");

export const lotIssueSchema = z
  .object({ issueId: z.string() })
  .openapi("InspectionLotIssue");
