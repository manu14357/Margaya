import {
  RISK_KINDS,
  RISK_STATUSES,
  RISK_TARGET_TYPES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

const person = z
  .object({ id: z.string(), name: z.string() })
  .nullable()
  .openapi("RiskPerson");

export const riskSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    kind: z.enum(RISK_KINDS),
    likelihood: z.number().int(),
    severity: z.number().int(),
    score: z
      .number()
      .int()
      .openapi({ description: "Likelihood x severity, 1-25." }),
    band: z.enum(["low", "medium", "high"]),
    status: z.enum(RISK_STATUSES),
    owner: person,
    reviewDate: z.string().nullable(),
    overdue: z
      .boolean()
      .openapi({ description: "Open, and its review day has passed." }),
    target: z
      .object({
        type: z.enum(RISK_TARGET_TYPES),
        id: z.string(),
        label: z.string(),
      })
      .nullable(),
    closedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Risk");

export const riskListSchema = z
  .object({ risks: z.array(riskSchema) })
  .openapi("RiskList");

export const fmeaSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    kind: z.enum(["design", "process"]),
    item: z
      .object({ id: z.string(), number: z.string(), name: z.string() })
      .nullable(),
    operation: z
      .object({ id: z.string(), name: z.string(), position: z.number() })
      .nullable(),
    owner: person,
    rowCount: z.number().int(),
    topRpn: z.number().int().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("FmeaSummary");

export const fmeaListSchema = z
  .object({ fmeas: z.array(fmeaSummarySchema) })
  .openapi("FmeaList");

export const fmeaSchema = fmeaSummarySchema
  .extend({
    rows: z.array(
      z.object({
        id: z.string(),
        position: z.number().int(),
        failureMode: z.string(),
        effect: z.string().nullable(),
        cause: z.string().nullable(),
        currentControls: z.string().nullable(),
        severity: z.number().int(),
        occurrence: z.number().int(),
        detection: z.number().int(),
        rpn: z
          .number()
          .int()
          .openapi({ description: "Severity x occurrence x detection." }),
        recommendedAction: z.string().nullable(),
        revisedSeverity: z.number().int().nullable(),
        revisedOccurrence: z.number().int().nullable(),
        revisedDetection: z.number().int().nullable(),
        revisedRpn: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("Fmea");

export const okSchema = z.object({ ok: z.literal(true) }).openapi("RiskOk");
