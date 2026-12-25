import {
  OPPORTUNITY_OUTCOMES,
  SALES_REASON_KINDS,
  SALES_RULE_CONDITIONS,
  WITHIN_TOLERANCE_MODES,
} from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";

const id = z.string().min(1).max(64);
const day = z.iso
  .date()
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "YYYY-MM-DD" });
const terms = z.string().max(5_000).nullable().optional();
const projectId = id.nullable().optional();
const line = z.string().max(500).nullable().optional();
const decimal = z.string().max(40).openapi({
  description: "A decimal number as text, for example 12.5.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const reasonParam = workspaceParam.extend({ reasonId: z.string() });
export const ruleParam = workspaceParam.extend({ ruleId: z.string() });
export const opportunityParam = workspaceParam.extend({ taskId: z.string() });

export const updateSettingsBody = z
  .object({
    quoteValidDays: z.number().int().min(1).max(365).optional().openapi({
      description: "How long a quote is valid from the day it is sent.",
    }),
    quoteTerms: terms,
    orderTerms: terms,
    invoiceTerms: terms,
    paymentDays: z.number().int().min(0).max(365).optional().openapi({
      description:
        "Days until an invoice is due, unless the customer has its own.",
    }),
    onlineAnswers: z.boolean().optional().openapi({
      description: "Customers may accept or decline a quote on its page.",
    }),
    overInvoiceTolerancePct: z.string().max(10).optional().openapi({
      description:
        "How much more than ordered may be invoiced, in percent from 0 to 100.",
    }),
    overInvoiceWithin: z.enum(WITHIN_TOLERANCE_MODES).optional().openapi({
      description: "Within the tolerance: say so, or say nothing.",
    }),
    requireCustomerPo: z.boolean().optional(),
    requirePromisedDate: z.boolean().optional(),
    pipelineProjectId: projectId.openapi({
      description: "Every task of this project is an opportunity.",
    }),
    workProjectId: projectId.openapi({
      description: "Where work made from order lines goes.",
    }),
    approvalProjectId: projectId.openapi({
      description: "Where the approval tasks of orders go.",
    }),
    shareLinkDays: z.number().int().min(1).max(365).optional(),
  })
  .openapi("UpdateSalesSettingsRequest");

export const createReasonBody = z
  .object({
    kind: z.enum(SALES_REASON_KINDS).openapi({
      description:
        "no_quote: why a line is not quoted; lost: why a deal or quote was lost.",
    }),
    name: z.string().min(1).max(200),
  })
  .openapi("CreateSalesReasonRequest");
export const updateReasonBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
    active: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
  })
  .openapi("UpdateSalesReasonRequest");

const ruleFields = {
  value: decimal.nullable().optional().openapi({
    description:
      "The limit: a quantity, a lowest unit price after discount (any currency), or a percentage. Not for not_sold.",
  }),
  itemId: id.nullable().optional(),
  categoryId: id.nullable().optional().openapi({
    description: "Every item of the category. No item and no category: all.",
  }),
  customerId: id.nullable().optional(),
  customerType: line.openapi({
    description: "Customers of this type. No customer and no type: everyone.",
  }),
  message: line.openapi({
    description: "Shown to the person instead of the standard sentence.",
  }),
  active: z.boolean().optional(),
};
const severity = z.enum(["warn", "block"]);
export const createRuleBody = z
  .object({
    name: z.string().min(1).max(200),
    condition: z.enum(SALES_RULE_CONDITIONS),
    severity,
    ...ruleFields,
  })
  .openapi("CreateSalesRuleRequest");
export const updateRuleBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
    condition: z.enum(SALES_RULE_CONDITIONS).optional(),
    severity: severity.optional(),
    ...ruleFields,
  })
  .openapi("UpdateSalesRuleRequest");

export const pipelineQuery = z.object({
  q: z.string().max(200).optional(),
  outcome: z
    .enum([...OPPORTUNITY_OUTCOMES, "all"])
    .optional()
    .openapi({
      description: "Default open.",
    }),
  customerId: id.optional(),
});

const facts = {
  customerId: id.nullable().optional(),
  contactId: id.nullable().optional(),
  value: decimal.nullable().optional().openapi({
    description: "What the deal may bring in. Needs sales_price:read.",
  }),
  currency: z.string().min(3).max(10).optional(),
  expectedCloseOn: day.nullable().optional(),
};
export const createOpportunityBody = z
  .object({
    title: z.string().min(1).max(500),
    description: z.string().max(20_000).nullable().optional(),
    stage: z.string().max(200).optional().openapi({
      description: "The slug of a column; the first stage when left out.",
    }),
    ownerId: id.nullable().optional(),
    idempotencyKey: z.string().min(8).max(200).optional().openapi({
      description: "Send the same key on a retry: only one is made.",
    }),
    ...facts,
  })
  .openapi("CreateOpportunityRequest");
export const updateOpportunityBody = z
  .object(facts)
  .openapi("UpdateOpportunityRequest");
export const opportunityOutcomeBody = z
  .object({
    outcome: z.enum(OPPORTUNITY_OUTCOMES),
    lostReasonId: id.nullable().optional(),
    lostNote: z.string().max(2_000).nullable().optional(),
  })
  .openapi("OpportunityOutcomeRequest");

export const fromRequestBody = z
  .object({
    taskId: id.openapi({
      description: "The task of a request waiting in the pipeline's Intake.",
    }),
    customerId: id.nullable().optional(),
    newCustomer: z
      .object({
        name: z.string().min(1).max(400),
        email: line,
        phone: line,
      })
      .optional()
      .openapi({
        description:
          "Instead of customerId: a new customer. The sender's address is used when email is left out.",
      }),
    contactName: line.openapi({
      description:
        "Saved as a contact with the sender's address, unless that address is known.",
    }),
    createQuote: z.boolean().optional().openapi({
      description: "Start a draft quote too.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("OpportunityFromRequestRequest");
