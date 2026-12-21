import {
  INSPECTION_LOT_SOURCES,
  INSPECTION_LOT_STATUSES,
} from "../database/schema";
import { z } from "../openapi";
import { signatureBodySchema } from "../signature";

const id = (description: string) => z.string().min(1).openapi({ description });

export const workspaceIdParam = z.object({
  workspaceId: id("The workspace's id."),
});
export const lotIdParam = z.object({ lotId: id("The inspection lot's id.") });

export const listLotsQuery = z.object({
  status: z
    .enum([...INSPECTION_LOT_STATUSES, "open", "decided", "all"] as const)
    .optional()
    .openapi({
      description:
        "open (default): pending, in progress and in review. decided: accepted or rejected. all, or one status.",
    }),
  source: z.enum(INSPECTION_LOT_SOURCES).optional(),
  planId: z.string().min(1).optional(),
  itemId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  workOrderId: z.string().min(1).optional(),
  operationId: z.string().min(1).optional(),
  q: z.string().max(200).optional(),
});

const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "a positive number, 6 decimals at most")
  .refine((value) => Number(value) > 0, "above zero");

export const createLotBody = z
  .object({
    planId: id("An active inspection plan."),
    lotSize: quantity.openapi({
      description: "How many pieces the lot has; the sample comes from it.",
      example: "500",
    }),
    reference: z.string().trim().max(200).nullable().optional().openapi({
      description: "What the lot is, for example a delivery note or a batch.",
    }),
  })
  .openapi("CreateInspectionLot");

export const readingBody = z
  .object({
    characteristicId: id("A characteristic this lot checks."),
    sampleIndex: z.number().int().min(1).max(100_000).openapi({
      description: "The sample, counted from 1.",
    }),
    numberValue: z.number().finite().nullable().optional().openapi({
      description: "Number characteristics: the measured value.",
    }),
    result: z.enum(["pass", "fail"]).nullable().optional().openapi({
      description: "Pass/fail characteristics: the result.",
    }),
    choiceValue: z.string().trim().max(200).nullable().optional().openapi({
      description: "Choice characteristics: one of the choices.",
    }),
    gaugeId: z.string().min(1).nullable().optional().openapi({
      description:
        "The gauge measured with. It passes the workspace's gauge gate.",
    }),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi("InspectionReadingInput");

export const recordReadingsBody = z
  .object({
    readings: z.array(readingBody).min(1).max(2000).openapi({
      description:
        "Cells to set. A cell with no value (no number, result or choice) is cleared.",
    }),
    acknowledgedWarnings: z
      .array(z.string().max(100))
      .max(20)
      .optional()
      .openapi({
        description:
          "Codes of gauge warnings to go past (the gauge gate set to warn).",
      }),
  })
  .openapi("RecordInspectionReadings");

export const decideLotBody = z
  .object({
    result: z.enum(["accepted", "rejected"]),
    note: z.string().trim().max(2000).nullable().optional().openapi({
      description: "Needed to reject a lot whose readings pass.",
    }),
    acknowledgedWarnings: z
      .array(z.string().max(100))
      .max(20)
      .optional()
      .openapi({
        description:
          "Warnings to go past when rejected goods move to the reject location.",
      }),
  })
  .openapi("DecideInspectionLot");

export const reviewLotBody = z
  .object({
    approve: z.boolean().openapi({
      description: "true approves the decision; false sends the lot back.",
    }),
    note: z.string().trim().max(2000).nullable().optional().openapi({
      description: "Needed to send a lot back.",
    }),
    signature: signatureBodySchema.optional().openapi({
      description:
        "Your electronic signature, when the workspace asks one for inspection reviews.",
    }),
    acknowledgedWarnings: z.array(z.string().max(100)).max(20).optional(),
  })
  .openapi("ReviewInspectionLot");

export const cancelLotBody = z
  .object({ reason: z.string().trim().min(1).max(500) })
  .openapi("CancelInspectionLot");

export const lotIssueBody = z
  .object({
    projectId: z.string().min(1).optional().openapi({
      description:
        "The NCR's project. A work order's lot uses the order's project when left out.",
    }),
  })
  .openapi("OpenInspectionLotIssue");
