import { SCAR_SECTIONS } from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { SCAR_TEXT_MAX } from "./types";

const id = z.string().min(1).max(64);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE);

export const workspaceIdParam = z.object({ workspaceId: id });
export const scarParam = z.object({ scarId: id });
export const issueParam = z.object({ issueId: id });
export const supplierParam = z.object({ workspaceId: id, supplierId: id });

export const issueSupplierBody = z
  .object({
    supplierId: id.nullable().openapi({
      description: "A supplier of the workspace, or null to clear it.",
    }),
  })
  .openapi("SetQualityIssueSupplier");

const scarFields = {
  sections: z.array(z.enum(SCAR_SECTIONS)).min(1).max(5).optional().openapi({
    description:
      "What the supplier must answer, in order: containment, root_cause, corrective_action, preventive_action, verification. All five when left out on create.",
  }),
  request: z.string().max(SCAR_TEXT_MAX).nullable().optional().openapi({
    description: "What the supplier reads: the problem and what you expect.",
  }),
  dueDate: isoDate.nullable().optional().openapi({
    description: "When the answer is due (YYYY-MM-DD).",
  }),
};

export const createScarBody = z.object(scarFields).openapi("CreateScar");
export const updateScarBody = z.object(scarFields).openapi("UpdateScar");

export const decideScarBody = z
  .object({
    decision: z.enum(["accept", "reject"]),
    note: z.string().max(SCAR_TEXT_MAX).nullable().optional().openapi({
      description:
        "Required to send it back: what the supplier must change. They read it.",
    }),
  })
  .openapi("DecideScar");

export const listScarsQuery = z.object({
  status: z.enum(["open", "closed", "waiting"]).optional().openapi({
    description: "open: not closed; waiting: answered by the supplier.",
  }),
  supplierId: id.optional(),
  issueId: id.optional(),
  cursor: z.string().min(1).max(200).optional(),
});

export const scorecardQuery = z.object({
  period: z.enum(["month", "quarter"]).optional().openapi({
    description: "The length of a period (default month).",
  }),
  date: isoDate.optional().openapi({
    description: "Any day in the period (default today, workspace time).",
  }),
});

export const supplierTrendQuery = z.object({
  period: z.enum(["month", "quarter"]).optional(),
});

export const publicAnswerBody = z
  .object({
    name: z.string().trim().min(1).max(200).openapi({
      description: "Who answers, at the supplier.",
    }),
    revision: z.number().int().min(1).openapi({
      description:
        "The revision the page showed; 409 when the request changed since",
    }),
    responses: z
      .object(
        Object.fromEntries(
          SCAR_SECTIONS.map((section) => [
            section,
            z.string().max(SCAR_TEXT_MAX).optional(),
          ]),
        ) as Record<(typeof SCAR_SECTIONS)[number], z.ZodOptional<z.ZodString>>,
      )
      .openapi({ description: "One answer per section asked." }),
  })
  .openapi("PublicScarAnswer");
