import {
  CONTRACT_FEE_FREQUENCIES,
  SERVICE_CONTRACT_BILLING,
} from "../database/schema";
import { isCalendarDay } from "../lot/rules";
import { z } from "../openapi";

// Requests of the contract routes.

export const MAX_CONTRACT_NAME = 200;
export const MAX_CONTRACT_NOTES = 5_000;
export const MAX_COVERS = 500;

const id = z.string().min(1).max(64);
const day = z
  .string()
  .max(10)
  .refine(isCalendarDay, { message: "Not a calendar date" })
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const idempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{8,200}$/)
  .optional()
  .openapi({ description: "Sent again with a retry, the change counts once." });

export const workspaceParam = z.object({ workspaceId: z.string() });
export const contractParam = workspaceParam.extend({ contractId: z.string() });

export const CONTRACT_STATES = [
  "current",
  "active",
  "upcoming",
  "expired",
  "cancelled",
  "all",
] as const;

export const listContractsQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Number, name or customer.",
  }),
  customerId: id.optional(),
  unitId: id.optional().openapi({
    description: "Only contracts that cover this unit (or all its customer's).",
  }),
  state: z.enum(CONTRACT_STATES).default("current").openapi({
    description:
      "current: active and upcoming. Expired is worked out from the end date, on the workspace's day.",
  }),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number, zero or more");

const fields = {
  name: z.string().trim().min(1).max(MAX_CONTRACT_NAME),
  projectId: id.nullable().optional().openapi({
    description:
      "A project contract: time on this project's tasks counts against the included hours.",
  }),
  endsOn: day.nullable().optional().openapi({
    description: "The last day it covers; null for no end.",
  }),
  responseHours: z.number().int().min(1).max(8_760).nullable().optional(),
  includedVisits: z.number().int().min(0).max(100_000).nullable().optional(),
  includedHours: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, "Hours, with at most two decimals")
    .nullable()
    .optional(),
  billing: z.enum(SERVICE_CONTRACT_BILLING).optional().openapi({
    description:
      "included: covered work is not billed. contract_rate: labour is billed at the contract's rate.",
  }),
  contractRate: decimal.nullable().optional().openapi({
    description: "Per hour. Needs sales_price:read.",
  }),
  fee: z
    .object({
      amount: decimal.refine((value) => Number(value) > 0, "More than zero"),
      frequency: z.enum(CONTRACT_FEE_FREQUENCIES),
      nextBillingOn: day.openapi({
        description: "The first day of the next period to invoice.",
      }),
    })
    .strict()
    .nullable()
    .optional()
    .openapi({
      description:
        "A fee invoiced every period, in the customer's currency: each period becomes a draft invoice on its first day. Null: no fee. Needs sales_price:read and sales_invoice:create.",
    }),
  renewalNoticeDays: z.number().int().min(0).max(365).optional().openapi({
    description: "How many days before the end people are reminded.",
  }),
  notes: z.string().max(MAX_CONTRACT_NOTES).nullable().optional(),
  unitIds: z.array(id).max(MAX_COVERS).optional().openapi({
    description:
      "The units it covers. With no units and no addresses it covers every unit of the customer.",
  }),
  customerSiteIds: z.array(id).max(MAX_COVERS).optional().openapi({
    description: "Customer addresses it covers: every unit there.",
  }),
};

export const createContractBody = z
  .object({
    idempotencyKey,
    customerId: id,
    startsOn: day,
    ...fields,
  })
  .openapi("CreateServiceContractRequest");

export const updateContractBody = z
  .object({
    ...fields,
    name: fields.name.optional(),
    startsOn: day.optional(),
  })
  .openapi("UpdateServiceContractRequest");

export const renewContractBody = z
  .object({ idempotencyKey, endsOn: day })
  .openapi("RenewServiceContractRequest");

export const contractInvoiceBody = z
  .object({ idempotencyKey })
  .openapi("InvoiceServiceContractRequest");

export const cancelContractBody = z
  .object({ idempotencyKey, reason: z.string().trim().min(1).max(1_000) })
  .openapi("CancelServiceContractRequest");
