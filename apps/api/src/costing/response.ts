import { selfApprovalSchema } from "../approval-policy/self-approval-schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { postingProblemSchema } from "../utils/posting";

const minor = (description: string) => z.number().openapi({ description });

export const costingSettingsSchema = z
  .object({
    currency: z.string(),
    lockDate: z.string().nullable().openapi({
      description: "Costs dated on or before this day are locked.",
    }),
    defaultBillable: z.boolean(),
    accountCodes: z
      .object({
        labour: z.string().optional(),
        machine: z.string().optional(),
        overhead: z.string().optional(),
        expense: z.string().optional(),
        material: z.string().optional(),
      })
      .openapi({
        description:
          "The outside account code of each kind of cost; a kind without one is left out. Written on every line of the cost export.",
      }),
    currencyLocked: z.boolean().openapi({
      description: "True once a cost is recorded: the currency can't change.",
    }),
  })
  .openapi("CostingSettings");

export const lockPreviewSchema = z
  .object({
    date: z.string(),
    currentLockDate: z.string().nullable(),
    costEntries: z.number().openapi({
      description:
        "Cost rows on or before the date that the lock would freeze.",
    }),
    warnings: z.array(postingProblemSchema),
  })
  .openapi("CostingLockPreview");

export const costRateSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["labour", "machine", "overhead", "bill"]),
    subjectType: z.enum(["default", "member", "role", "work_center"]),
    subjectId: z.string().nullable(),
    subjectName: z.string().nullable(),
    rateMinor: minor("Hourly rate in minor units."),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    note: z.string().nullable(),
    used: z.boolean().openapi({
      description:
        "True once the rate priced a cost: its amount and start can't change, only its end.",
    }),
    createdBy: z.string().nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("CostRate");

export const costRateListSchema = z.array(costRateSchema);

export const exchangeRateListSchema = z
  .object({
    companyCurrency: z.string(),
    rates: z.array(
      z.object({
        id: z.string(),
        currency: z.string(),
        rate: z.string().openapi({
          description:
            "What one unit of the currency is worth in the company currency, from validFrom until the next rate of that currency.",
        }),
        validFrom: z.string(),
        createdAt: responseTimestamp,
      }),
    ),
  })
  .openapi("ExchangeRateList");

export const deletedExchangeRateSchema = z
  .object({ id: z.string() })
  .openapi("DeletedExchangeRate");

export const deletedRateSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedCostRate");

const kindTotals = z.object({
  kind: z.enum(["labour", "expense", "material"]),
  amountMinor: z.number(),
  seconds: z.number(),
  entries: z.number(),
});

export const budgetSchema = z
  .object({
    kind: z.enum(["total", "labour", "expense", "material"]),
    amountMinor: z.number().nullable(),
    minutes: z.number().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("ProjectBudget");

export const projectCostSummarySchema = z
  .object({
    projectId: z.string(),
    currency: z.string(),
    totalMinor: minor(
      "Actual cost: the sum of every ledger row, reversals included, plus productionMinor.",
    ),
    productionMinor: minor(
      "Production time on the work orders of these tasks (setup, labour, machine time, overhead), read from each order's own cost ledger, which alone prices it. Rows in another currency count by the exchange rate they kept, or not at all. Included in totalMinor.",
    ),
    billableMinor: minor("What the billable time is worth at bill rates."),
    seconds: z.number().openapi({ description: "Priced labour time." }),
    unpricedSeconds: z.number().openapi({
      description:
        'Finished time with no cost: logged while Costing was off, with no cost rate in force (billable time then shows "No rate"), or stopped on a locked day.',
    }),
    // Released purchase orders of the project, beside the actual cost.
    purchases: z
      .object({
        committedMinor: minor(
          "Totals of the project's released purchase orders (closed ones included), at today's workspace rate. Not in totalMinor.",
        ),
        receivedMinor: minor(
          "What of those orders arrived: received quantity at the order price.",
        ),
        unconverted: z.number().openapi({
          description: "Orders in a currency with no exchange rate, left out.",
        }),
      })
      .openapi("ProjectPurchaseCosts"),
    budgets: z.array(budgetSchema).openapi({
      description: "Empty without budget:read.",
    }),
    byKind: z.array(kindTotals),
    byPerson: z.array(
      z.object({
        userId: z.string().nullable(),
        name: z.string().nullable(),
        amountMinor: z.number(),
        seconds: z.number().nullable().openapi({
          description:
            "The person's priced time. Null without cost_rate:read: next to the amount it would give away their rate.",
        }),
      }),
    ),
    byMonth: z.array(
      z.object({
        month: z.string().openapi({ example: "2026-12" }),
        amountMinor: z.number(),
        seconds: z.number(),
      }),
    ),
    byTask: z.array(
      z.object({
        taskId: z.string().nullable(),
        number: z.number().nullable().openapi({
          description:
            "Null when the task has since moved to a project the caller can't see.",
        }),
        title: z.string().nullable().openapi({
          description:
            "Null when the task has since moved to a project the caller can't see.",
        }),
        key: z.string().nullable().openapi({
          example: "MFG-7",
          description:
            "The task's key in its current project. Null without a task, or when the task has since moved to a project the caller can't see.",
        }),
        amountMinor: z.number(),
        seconds: z.number().nullable().openapi({
          description:
            "The task's priced time. Null without cost_rate:read, as for byPerson.",
        }),
      }),
    ),
  })
  .openapi("ProjectCostSummary");

export const taskCostSummarySchema = z
  .object({
    taskId: z.string(),
    currency: z.string(),
    totalMinor: z.number().openapi({
      description:
        "Every ledger row of the task and its subtasks, plus productionMinor.",
    }),
    productionMinor: minor(
      "Production time on the work orders of these tasks (setup, labour, machine time, overhead), read from each order's own cost ledger, which alone prices it. Rows in another currency count by the exchange rate they kept, or not at all. Included in totalMinor.",
    ),
    ownMinor: z.number().openapi({ description: "Without subtasks." }),
    billableMinor: z.number(),
    seconds: z.number(),
    subtaskCount: z.number(),
    byKind: z.array(kindTotals),
  })
  .openapi("TaskCostSummary");

export const costingProjectListSchema = z
  .object({
    currency: z.string(),
    projects: z.array(
      z.object({
        projectId: z.string(),
        name: z.string(),
        slug: z.string(),
        icon: z.string().nullable(),
        heldAt: nullableResponseTimestamp,
        budgetMinor: z.number().nullable(),
        actualMinor: z.number(),
        billableMinor: z.number(),
        // Released purchase orders of the project.
        committedMinor: z.number(),
      }),
    ),
  })
  .openapi("CostingProjectList");

export const costEntrySchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    taskId: z.string().nullable(),
    taskNumber: z.number().nullable().openapi({
      description:
        "Null when the task has since moved to a project the caller can't see.",
    }),
    taskTitle: z.string().nullable().openapi({
      description:
        "Null when the task has since moved to a project the caller can't see.",
    }),
    taskKey: z.string().nullable().openapi({
      example: "MFG-7",
      description:
        "The task's key in its current project. Null without a task, or when the task has since moved to a project the caller can't see.",
    }),
    kind: z.enum(["labour", "expense", "material"]),
    sourceType: z.enum(["time_entry", "expense"]),
    sourceId: z.string(),
    userId: z.string().nullable(),
    userName: z.string().nullable(),
    entryDate: z.string(),
    seconds: z.number().nullable().openapi({
      description:
        "Priced time; null for expenses, and for every row without cost_rate:read (with the amount it would give away the person's rate).",
    }),
    amountMinor: z.number(),
    noRate: z.boolean().openapi({
      description:
        'Labour with no cost rate that day: billable time kept for what it is worth, its cost shown as "No rate" (amountMinor 0). Pricing the project\'s time fills it in once a rate covers the day.',
    }),
    billable: z.boolean(),
    billAmountMinor: z.number().nullable(),
    description: z.string().nullable(),
    reversesId: z.string().nullable(),
    reversedBy: z.string().nullable().openapi({
      description: "The row that reversed this one, if any.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("CostEntry");

export const costEntryPageSchema = z
  .object({
    currency: z.string(),
    entries: z.array(costEntrySchema),
    total: z.number(),
  })
  .openapi("CostEntryPage");

export const expenseSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    projectId: z.string(),
    projectName: z.string().nullable(),
    taskId: z.string().nullable(),
    taskTitle: z.string().nullable().openapi({
      description:
        "Null when the task has since moved to a project the caller can't see.",
    }),
    kind: z.enum(["expense", "material"]),
    description: z.string(),
    amountMinor: z.number(),
    entryDate: z.string(),
    billable: z.boolean(),
    status: z.enum([
      "submitted",
      "approved",
      "rejected",
      "withdrawn",
      "voided",
    ]),
    submittedBy: z.string().nullable(),
    submittedByName: z.string().nullable(),
    submittedAt: responseTimestamp,
    decidedBy: z.string().nullable(),
    decidedAt: nullableResponseTimestamp,
    decisionNote: z.string().nullable(),
    receiptCount: z.number().int().openapi({
      description:
        "Receipt files on the claim (record type expense, a photo or a PDF). The claimant adds them while it waits; the claimant and holders of expense:read open them through the record file routes.",
    }),
  })
  .openapi("Expense");

export const expenseListSchema = z
  .object({
    currency: z.string(),
    selfApproval: selfApprovalSchema,
    expenses: z.array(expenseSchema),
  })
  .openapi("ExpenseList");

export const costExportSchema = z
  .object({
    id: z.string(),
    fromDate: z.string(),
    toDate: z.string(),
    format: z.enum(["detail", "summary"]),
    rowCount: z.number(),
    totalMinor: z.number(),
    lockedThrough: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdByName: z.string().nullable(),
    createdAt: responseTimestamp,
  })
  .openapi("CostExport");

export const costExportListSchema = z.array(costExportSchema);

// --- Billing runs --------------------------------------------------------

export const billingPreviewSchema = z
  .object({
    currency: z.string().openapi({ description: "The customer's currency." }),
    invoiceDate: z.string(),
    projects: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        lines: z.array(
          z.object({
            kind: z.enum(["time", "expense"]),
            description: z.string(),
            quantity: z.string(),
            unitPrice: z.string(),
            amount: z.string(),
          }),
        ),
        total: z.string(),
        rows: z.number().int().openapi({
          description: "Time and expense rows it bills.",
        }),
      }),
    ),
    total: z.string().openapi({ description: "Before tax." }),
    rows: z.number().int(),
  })
  .openapi("BillingPreview");

export const billingRunSchema = z
  .object({
    invoices: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        projectIds: z.array(z.string()),
      }),
    ),
  })
  .openapi("BillingRun");
