import {
  CONTRACT_FEE_FREQUENCIES,
  SERVICE_CONTRACT_BILLING,
} from "../database/schema";
import { responseTimestamp, z } from "../openapi";

// Answers of the contract routes. The rate is null for people without
// sales_price:read; everything else is open to service_contract:read.

const ref = z.object({ id: z.string(), number: z.string(), name: z.string() });

const use = z.object({
  visits: z.number().int(),
  hours: z.string().openapi({ description: "Finished hours, two decimals." }),
});

export const contractSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    name: z.string(),
    customer: ref,
    state: z.enum(["upcoming", "active", "expired", "cancelled"]),
    startsOn: z.string(),
    endsOn: z.string().nullable(),
    responseHours: z.number().int().nullable(),
    includedVisits: z.number().int().nullable(),
    includedHours: z.string().nullable(),
    billing: z.enum(SERVICE_CONTRACT_BILLING),
    used: use,
    /** The end is within the renewal notice days. */
    endingSoon: z.boolean(),
    covers: z.object({ units: z.number().int(), sites: z.number().int() }),
    fee: z
      .object({
        amount: z.string(),
        currency: z.string(),
        frequency: z.enum(CONTRACT_FEE_FREQUENCIES),
        nextBillingOn: z.string(),
      })
      .nullable()
      .openapi({
        description:
          "The fee invoiced every period. Null without one, or without sales_price:read.",
      }),
    contractValue: z.string().nullable().openapi({
      description:
        "The fee over the whole contract, one per period from its start to its end. Null without a fee or an end, or without sales_price:read.",
    }),
    invoicedToDate: z.string().nullable().openapi({
      description:
        "What the fee's invoices came to before tax, voided ones left out. Null without sales_price:read.",
    }),
  })
  .openapi("ServiceContractSummary");

export const contractListSchema = z
  .object({
    contracts: z.array(contractSummarySchema),
    total: z.number().int(),
  })
  .openapi("ServiceContractList");

export const contractDetailSchema = contractSummarySchema
  .extend({
    project: z.object({ id: z.string(), name: z.string() }).nullable(),
    contractRate: z.string().nullable(),
    pricesHidden: z.boolean(),
    renewalNoticeDays: z.number().int(),
    notes: z.string().nullable(),
    cancelReason: z.string().nullable(),
    nextTermStartsOn: z.string().nullable().openapi({
      description:
        "Renewed before its end: when the next term starts. Null otherwise.",
    }),
    units: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        serialNumber: z.string().nullable(),
        moved: z.boolean().openapi({
          description:
            "It belongs to another customer now, so this contract no longer covers it.",
        }),
      }),
    ),
    sites: z.array(z.object({ id: z.string(), name: z.string() })),
    jobs: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        status: z.string(),
        coverage: z.string(),
        createdAt: responseTimestamp,
      }),
    ),
    plannedInvoices: z
      .array(
        z.object({
          periodStart: z.string(),
          periodEnd: z.string(),
          amount: z.string(),
        }),
      )
      .openapi({
        description:
          "The next periods of the fee still to invoice (at most 12). Empty without sales_price:read.",
      }),
    invoices: z
      .array(
        z.object({
          invoiceId: z.string(),
          number: z.string(),
          status: z.string(),
          periodStart: z.string(),
          periodEnd: z.string(),
        }),
      )
      .openapi({
        description:
          "The fee's invoices, newest first (at most 24). Empty without sales_price:read.",
      }),
    allowedActions: z.array(
      z.enum(["update", "renew", "cancel", "restart", "delete", "invoice"]),
    ),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("ServiceContract");

export const contractInvoiceSchema = z
  .object({ invoiceId: z.string(), number: z.string() })
  .openapi("ServiceContractInvoice");

/** What a job shows of its contract. */
export const jobContractSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    name: z.string(),
    billing: z.enum(SERVICE_CONTRACT_BILLING),
    respondBy: responseTimestamp.nullable(),
    includedVisits: z.number().int().nullable(),
    includedHours: z.string().nullable(),
    used: use,
  })
  .openapi("ServiceJobContract");
