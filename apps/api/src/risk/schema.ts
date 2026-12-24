import {
  RISK_KINDS,
  RISK_STATUSES,
  RISK_TARGET_TYPES,
} from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";

const id = (description: string) => z.string().min(1).openapi({ description });

export const workspaceIdParam = z.object({
  workspaceId: id("The workspace's id."),
});
export const riskIdParam = z.object({ riskId: id("The risk's id.") });
export const fmeaIdParam = z.object({ fmeaId: id("The FMEA's id.") });
export const fmeaRowParam = fmeaIdParam.extend({ rowId: id("The row's id.") });

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({
    description: "A calendar day, YYYY-MM-DD.",
    example: "2027-03-31",
  });
const scale5 = z.number().int().min(1).max(5);
const scale10 = z.number().int().min(1).max(10);
const text = (max: number) => z.string().max(max).nullable().optional();

export const listRisksQuery = z.object({
  q: z
    .string()
    .max(200)
    .optional()
    .openapi({ description: "Number or title." }),
  status: z
    .enum([...RISK_STATUSES, "active"])
    .optional()
    .openapi({ description: "active: every status but closed." }),
  band: z.enum(["low", "medium", "high"]).optional(),
  kind: z.enum(RISK_KINDS).optional(),
  ownerId: z.string().optional(),
  itemId: z.string().optional(),
  supplierId: z.string().optional(),
  workCenterId: z.string().optional(),
  overdue: z.enum(["true", "false"]).optional(),
});

const riskFields = {
  description: text(4000),
  kind: z.enum(RISK_KINDS).optional().openapi({
    description:
      "risk (the default) or opportunity. An opportunity's severity is its benefit.",
  }),
  likelihood: scale5.optional(),
  severity: scale5.optional(),
  status: z.enum(RISK_STATUSES).optional(),
  ownerId: z.string().nullable().optional(),
  reviewDate: day.nullable().optional(),
  targetType: z.enum(RISK_TARGET_TYPES).optional().openapi({
    description: "What the risk is about; the matching id below names it.",
  }),
  itemId: z.string().nullable().optional(),
  supplierId: z.string().nullable().optional(),
  workCenterId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
};

export const createRiskBody = z
  .object({ title: z.string().trim().min(1).max(200), ...riskFields })
  .openapi("CreateRisk");
export const updateRiskBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    ...riskFields,
  })
  .openapi("UpdateRisk");

export const listFmeasQuery = z.object({
  q: z.string().max(200).optional(),
  itemId: z.string().optional(),
  kind: z.enum(["design", "process"]).optional(),
});

const fmeaFields = {
  kind: z.enum(["design", "process"]).optional(),
  itemId: z.string().nullable().optional(),
  operationId: z.string().nullable().optional().openapi({
    description: "An operation of the item's make method.",
  }),
  ownerId: z.string().nullable().optional(),
};

export const createFmeaBody = z
  .object({ title: z.string().trim().min(1).max(200), ...fmeaFields })
  .openapi("CreateFmea");
export const updateFmeaBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    ...fmeaFields,
  })
  .openapi("UpdateFmea");

const rowFields = {
  effect: text(1000),
  cause: text(1000),
  currentControls: text(1000),
  severity: scale10.optional(),
  occurrence: scale10.optional(),
  detection: scale10.optional(),
  recommendedAction: text(1000),
  revisedSeverity: scale10.nullable().optional(),
  revisedOccurrence: scale10.nullable().optional(),
  revisedDetection: scale10.nullable().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
};

export const createFmeaRowBody = z
  .object({ failureMode: z.string().trim().min(1).max(500), ...rowFields })
  .openapi("CreateFmeaRow");
export const updateFmeaRowBody = z
  .object({
    failureMode: z.string().trim().min(1).max(500).optional(),
    ...rowFields,
  })
  .openapi("UpdateFmeaRow");
