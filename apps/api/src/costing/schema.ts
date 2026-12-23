import { COST_ACCOUNT_KINDS, type CostAccountKind } from "../database/schema";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  BUDGET_KINDS,
  COST_KINDS,
  COST_RATE_KINDS,
  isIsoDate,
  MAX_EXPENSE_MINOR,
  MAX_RATE_MINOR,
  RATE_SUBJECT_TYPES,
} from "./money";

const isoDate = z
  .string()
  .refine(isIsoDate, "Expected a date written YYYY-MM-DD")
  .openapi({ format: "date", example: "2026-12-01" });

export const workspaceIdParam = z.object({ workspaceId: z.string().min(1) });
export const projectIdParam = z.object({ projectId: z.string().min(1) });
export const taskIdParam = z.object({ taskId: z.string().min(1) });
export const rateParam = z.object({
  workspaceId: z.string().min(1),
  rateId: z.string().min(1),
});
export const expenseParam = z.object({ id: z.string().min(1) });
export const exchangeRateParam = z.object({
  workspaceId: z.string().min(1),
  exchangeRateId: z.string().min(1),
});

export const createExchangeRateBody = z
  .object({
    currency: z.string().length(3).openapi({ example: "USD" }),
    rate: z.string().max(40).openapi({
      example: "0.92",
      description:
        "What one unit of the currency is worth in the company currency.",
    }),
    validFrom: z.string().openapi({ example: "2027-01-01" }),
  })
  .openapi("CreateExchangeRateRequest");

// Letters, digits and a few separators: a code an accounting system takes,
// which no spreadsheet reads as a formula.
const accountCode = z
  .string()
  .trim()
  .max(40)
  .regex(
    /^$|^[A-Za-z0-9][A-Za-z0-9 ._:/-]*$/,
    "Letters, digits, spaces and . _ : / -, starting with a letter or digit",
  )
  .nullable();

export const costingSettingsBody = z.object({
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, "Expected an ISO 4217 code such as USD")
    .optional()
    .openapi({
      description:
        "ISO 4217 code. Locked once the first cost is recorded, since amounts are stored in it.",
    }),
  defaultBillable: z.boolean().optional().openapi({
    description: "Whether new time entries start billable.",
  }),
  lockDate: isoDate.nullable().optional().openapi({
    description:
      "Costs dated on or before this day are locked: time entries and expenses there can no longer change. Not in the future. Null clears it. Moving it forward answers 409 with warnings (running timers, expenses awaiting a decision) until acknowledgedWarnings lists every warning code.",
  }),
  accountCodes: z
    .object(
      Object.fromEntries(
        COST_ACCOUNT_KINDS.map((kind) => [kind, accountCode]),
      ) as Record<CostAccountKind, typeof accountCode>,
    )
    .partial()
    .strict()
    .optional()
    .openapi({
      description:
        "The outside account code of each kind of cost (labour, machine, overhead, expense, material), written on every line of the cost export. A code sets it, null or an empty string removes it, a kind left out keeps its code.",
    }),
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const lockPreviewQuery = z.object({ date: isoDate });

export const listRatesQuery = z.object({
  kind: z.enum(COST_RATE_KINDS).optional(),
  subjectType: z.enum(RATE_SUBJECT_TYPES).optional(),
});

const rateMinor = z.number().int().min(0).max(MAX_RATE_MINOR).openapi({
  description: "Hourly rate in minor units of the workspace currency.",
});

export const createRateBody = z.object({
  kind: z.enum(COST_RATE_KINDS).openapi({
    description:
      "labour, machine or overhead (cost per hour) or bill (what billable time is worth per hour). People and roles take labour and bill rates; work centers take labour, machine and overhead rates.",
  }),
  subjectType: z.enum(RATE_SUBJECT_TYPES),
  subjectId: z.string().max(200).nullable().optional().openapi({
    description:
      "A member's user id, a role name or a work center id. Omitted for the workspace default.",
  }),
  rateMinor,
  validFrom: isoDate,
  validTo: isoDate.nullable().optional().openapi({
    description:
      "Last day the rate applies (inclusive). Omitted or null: open-ended.",
  }),
  note: z.string().max(500).nullable().optional(),
});

export const updateRateBody = z.object({
  rateMinor: rateMinor.optional(),
  validFrom: isoDate.optional(),
  validTo: isoDate.nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});

export const projectBudgetBody = z.object({
  budgets: z
    .array(
      z.object({
        kind: z.enum(BUDGET_KINDS),
        amountMinor: z.number().int().min(0).max(MAX_EXPENSE_MINOR).nullable(),
        minutes: z.number().int().min(0).max(100_000_000).nullable().optional(),
      }),
    )
    .max(BUDGET_KINDS.length)
    .openapi({
      description:
        "The budgets to set. A kind with a null amount and no minutes is cleared; kinds left out keep their value.",
    }),
});

export const costEntriesQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  kind: z.enum(COST_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});

export const createExpenseBody = z.object({
  taskId: z.string().min(1).nullable().optional(),
  kind: z.enum(["expense", "material"]).optional().openapi({
    description: "expense (default) or material bought for the work.",
  }),
  description: z.string().trim().min(1).max(500),
  amountMinor: z.number().int().min(1).max(MAX_EXPENSE_MINOR).openapi({
    description: "Amount in minor units of the workspace currency.",
  }),
  entryDate: isoDate.openapi({ description: "The day the cost was incurred." }),
  billable: z.boolean().optional(),
  // Budget control warnings the caller accepts.
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const listExpensesQuery = z.object({
  status: z
    .enum(["submitted", "approved", "rejected", "withdrawn", "voided"])
    .optional(),
  projectId: z.string().optional(),
  mine: z.enum(["true", "false"]).optional().openapi({
    description: "Only the caller's own expenses.",
  }),
});

export const decideExpenseBody = z.object({
  note: z.string().max(500).optional(),
  // Approving checks the budget again (approve only).
  acknowledgedWarnings: acknowledgedWarningsField,
});

export const createExportBody = z.object({
  from: isoDate,
  to: isoDate,
  format: z.enum(["detail", "summary"]).openapi({
    description:
      "detail: one line per cost row. summary: one line per day and cost kind (a journal summary).",
  }),
  advanceLock: z.boolean().optional().openapi({
    description:
      "Also move the lock date to `to`, so exported costs stop changing. Needs workspace:manage_settings.",
  }),
  acknowledgedWarnings: acknowledgedWarningsField,
});

// --- Billing runs --------------------------------------------------------

const billingScope = {
  customerId: z.string().min(1).openapi({ description: "Who is billed." }),
  from: isoDate,
  to: isoDate,
};

export const billingPreviewQuery = z.object({
  ...billingScope,
  projectIds: z
    .string()
    .min(1)
    .openapi({ description: "The projects, comma separated (at most 50)." }),
});

export const billingRunBody = z
  .object({
    ...billingScope,
    projectIds: z.array(z.string().min(1)).min(1).max(50),
    split: z.enum(["customer", "project"]).openapi({
      description:
        "customer: one invoice for all the projects; project: one per project.",
    }),
  })
  .strict();
