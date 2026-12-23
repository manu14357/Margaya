import { COLUMN_GROUPS } from "../column/groups";
import {
  OPPORTUNITY_OUTCOMES,
  SALES_REASON_KINDS,
  SALES_RULE_CONDITIONS,
  WITHIN_TOLERANCE_MODES,
} from "../database/schema";
import { INTAKE_SOURCES } from "../intake/status";
import { responseTimestamp, z } from "../openapi";

const ref = z.object({ id: z.string(), name: z.string() });
const customerRef = ref.extend({ number: z.string() });

export const salesSettingsSchema = z
  .object({
    quoteValidDays: z.number().int(),
    quoteTerms: z.string().nullable(),
    orderTerms: z.string().nullable(),
    invoiceTerms: z.string().nullable(),
    paymentDays: z.number().int(),
    onlineAnswers: z.boolean(),
    overInvoiceTolerancePct: z.string(),
    overInvoiceWithin: z.enum(WITHIN_TOLERANCE_MODES),
    requireCustomerPo: z.boolean(),
    requirePromisedDate: z.boolean(),
    pipelineProjectId: z.string().nullable(),
    workProjectId: z.string().nullable(),
    approvalProjectId: z.string().nullable(),
    shareLinkDays: z.number().int(),
  })
  .openapi("SalesSettings");

export const salesReasonsSchema = z
  .object({
    reasons: z.array(
      z
        .object({
          id: z.string(),
          kind: z.enum(SALES_REASON_KINDS),
          name: z.string(),
          active: z.boolean(),
          position: z.number().int(),
        })
        .openapi("SalesReason"),
    ),
  })
  .openapi("SalesReasons");

export const salesRulesSchema = z
  .object({
    rules: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          condition: z.enum(SALES_RULE_CONDITIONS),
          value: z.string().nullable().openapi({
            description:
              "Null for not_sold, and for a lowest price without sales_price:read.",
          }),
          item: ref
            .extend({ number: z.string(), revision: z.string() })
            .nullable(),
          category: ref.nullable(),
          customer: customerRef.nullable(),
          customerType: z.string().nullable(),
          message: z.string().nullable(),
          severity: z.enum(["warn", "block"]),
          active: z.boolean(),
        })
        .openapi("SalesRule"),
    ),
  })
  .openapi("SalesRules");

export const opportunitySchema = z
  .object({
    taskId: z.string(),
    key: z.string(),
    title: z.string(),
    projectId: z.string(),
    stage: z.string().openapi({ description: "The slug of its column." }),
    stageName: z.string().nullable(),
    outcome: z.enum(OPPORTUNITY_OUTCOMES),
    customer: customerRef.nullable(),
    contact: ref.nullable(),
    value: z.string().nullable(),
    valueHidden: z.boolean().openapi({
      description:
        "True when you may not see sales prices; value is null then.",
    }),
    currency: z.string().nullable(),
    expectedCloseOn: z.string().nullable(),
    closedAt: responseTimestamp.nullable(),
    lostReason: ref.nullable(),
    lostNote: z.string().nullable(),
    owner: ref.extend({ image: z.string().nullable() }).nullable(),
    quotes: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.number().int(),
        status: z.string(),
      }),
    ),
    createdAt: responseTimestamp,
  })
  .openapi("SalesOpportunity");

export const pipelineSchema = z
  .object({
    project: ref
      .extend({ slug: z.string(), icon: z.string().nullable() })
      .nullable()
      .openapi({ description: "Null until a pipeline project is chosen." }),
    projectHidden: z.boolean().openapi({
      description: "One is chosen, but you can't see it.",
    }),
    stages: z.array(
      z.object({
        slug: z.string(),
        name: z.string(),
        group: z.enum(COLUMN_GROUPS),
        outcome: z.enum(OPPORTUNITY_OUTCOMES),
        count: z.number().int(),
        totals: z
          .array(z.object({ currency: z.string(), value: z.string() }))
          .nullable()
          .openapi({
            description:
              "The value per currency. Null when you may not see sales prices.",
          }),
      }),
    ),
    opportunities: z.array(opportunitySchema),
    total: z.number().int().openapi({
      description: "All that match; at most 500 are listed.",
    }),
  })
  .openapi("SalesPipeline");

export const pipelineProjectSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    created: z.boolean().openapi({
      description: "False when the workspace had a pipeline project already.",
    }),
  })
  .openapi("SalesPipelineProject");

export const pipelineRequestsSchema = z
  .object({
    requests: z.array(
      z
        .object({
          taskId: z.string(),
          key: z.string(),
          title: z.string(),
          projectId: z.string(),
          source: z.enum(INTAKE_SOURCES),
          createdAt: responseTimestamp,
          from: z.object({
            name: z.string().nullable(),
            email: z.string().nullable(),
          }),
          customer: customerRef.nullable().openapi({
            description: "The customer this address belongs to already.",
          }),
        })
        .openapi("SalesPipelineRequest"),
    ),
    formPath: z.string().nullable().openapi({
      description:
        "The path of the project's public request form, when it has one.",
    }),
  })
  .openapi("SalesPipelineRequests");

export const fromRequestSchema = z
  .object({
    taskId: z.string(),
    customerId: z.string(),
    quoteId: z.string().nullable(),
  })
  .openapi("OpportunityFromRequest");
