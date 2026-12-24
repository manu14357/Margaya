import { SCAR_SECTIONS, SCAR_STATUSES } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

const supplierRef = z
  .object({ id: z.string(), number: z.string(), name: z.string() })
  .openapi("ScarSupplier");
const personRef = z.object({ id: z.string(), name: z.string() }).nullable();
const responses = z
  .record(z.string(), z.string())
  .openapi({ description: "The supplier's answer per section asked." });

export const scarSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: z.enum(SCAR_STATUSES),
    supplier: supplierRef,
    issue: z.object({ id: z.string(), number: z.string(), title: z.string() }),
    dueDate: z.string().nullable(),
    sentAt: nullableResponseTimestamp,
    respondedAt: nullableResponseTimestamp,
    closedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("ScarSummary");

export const scarSchema = scarSummarySchema
  .extend({
    sections: z.array(z.enum(SCAR_SECTIONS)),
    request: z.string().nullable(),
    responses,
    responderName: z.string().nullable(),
    responseCount: z.number(),
    decisionNote: z.string().nullable(),
    decidedAt: nullableResponseTimestamp,
    sentBy: personRef,
    decidedBy: personRef,
    projectId: z.string(),
  })
  .openapi("Scar");

export const scarListSchema = z
  .object({
    scars: z.array(scarSummarySchema),
    nextCursor: z.string().nullable(),
  })
  .openapi("ScarList");

export const deletedSchema = z.object({ deleted: z.literal(true) });
export const okSchema = z.object({ ok: z.literal(true) });

const rate = z.number().nullable();
export const scorecardRowSchema = z
  .object({
    supplier: supplierRef,
    receiptLines: z.number(),
    inspectedQuantity: z.number(),
    rejectedQuantity: z.number(),
    lotsAccepted: z.number(),
    lotsRejected: z.number(),
    dueLines: z.number(),
    onTimeLines: z.number(),
    ncrs: z.number(),
    scarsSent: z.number(),
    scarsAnswered: z.number(),
    scarsDue: z.number().openapi({
      description: "SCARs that are answered, or whose due date has passed.",
    }),
    scarsAnsweredOnTime: z.number(),
    averageResponseDays: z.number().nullable(),
    rejectRate: rate.openapi({
      description: "Rejected over inspected quantity (0 to 1).",
    }),
    onTimeRate: rate.openapi({
      description: "Receipt lines in by their promised date (0 to 1).",
    }),
    responseRate: rate.openapi({
      description:
        "SCARs answered by their due date (0 to 1), of those that are due.",
    }),
    score: z.number().nullable().openapi({
      description: "The average of the rates it has, 0 to 100.",
    }),
  })
  .openapi("SupplierScorecardRow");

export const scorecardSchema = z
  .object({
    period: z.enum(["month", "quarter"]),
    start: z.string(),
    end: z.string().openapi({ description: "The next period's first day." }),
    rows: z.array(scorecardRowSchema),
  })
  .openapi("SupplierScorecard");

export const supplierTrendSchema = z
  .object({
    period: z.enum(["month", "quarter"]),
    supplierId: z.string(),
    periods: z.array(
      z.object({
        start: z.string(),
        end: z.string(),
        row: scorecardRowSchema.nullable(),
      }),
    ),
  })
  .openapi("SupplierScorecardTrend");

export const publicScarSchema = z
  .object({
    company: z.object({
      name: z.string(),
      address: z.array(z.string()),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      website: z.string().nullable(),
    }),
    number: z.string(),
    issueNumber: z.string(),
    supplierName: z.string(),
    status: z.enum(SCAR_STATUSES),
    revision: z.number().int().openapi({
      description: "Goes up when the request changes; send it with the answer.",
    }),
    sections: z.array(z.enum(SCAR_SECTIONS)),
    request: z.string().nullable(),
    dueDate: z.string().nullable(),
    responses,
    responderName: z.string().nullable(),
    respondedAt: nullableResponseTimestamp,
    decisionNote: z.string().nullable(),
    canAnswer: z.boolean(),
  })
  .openapi("PublicScar");
