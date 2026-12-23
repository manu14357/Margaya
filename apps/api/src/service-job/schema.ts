import {
  SERVICE_BILLING_METHODS,
  SERVICE_COVERAGES,
  SERVICE_ESTIMATE_STATUSES,
  SERVICE_JOB_STATUSES,
  SERVICE_LINE_KINDS,
  SERVICE_WORK_SITES,
} from "../database/schema";
import { z } from "../openapi";
import { isValidDateString } from "../utils/calendar-date";
import { ccField } from "../utils/document-email";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  DEFAULT_LIST_LIMIT,
  MAX_BOARD_DAYS,
  MAX_DESCRIPTION,
  MAX_ESTIMATE_LINES,
  MAX_LIST_LIMIT,
  MAX_NOTES,
  MAX_REASON,
  MAX_RECIPIENTS,
  MAX_TEXT,
} from "./limits";

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number, zero or more")
  .openapi({ description: "A decimal number as text, for example 12.5." });
const day = z
  .string()
  .refine(isValidDateString, { message: "Not a calendar date (YYYY-MM-DD)" })
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const text = z.string().trim().max(MAX_TEXT).nullable().optional();
const notes = z.string().max(MAX_NOTES).nullable().optional();
const reason = z.string().trim().max(MAX_REASON).nullable().optional();
const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
});
const lots = z
  .array(z.object({ lotId: id, quantity: decimal }))
  .max(200)
  .optional()
  .openapi({
    description: "Batches or serial numbers, adding up to the quantity.",
  });
const price = decimal.openapi({
  description: "Per one, in the job's currency. Needs sales_price:read.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const jobParam = workspaceParam.extend({ jobId: z.string() });
export const lineParam = jobParam.extend({ lineId: z.string() });
export const taskParam = workspaceParam.extend({ taskId: z.string() });
export const visitParam = workspaceParam.extend({ visitId: z.string() });

// --- list ----------------------------------------------------------------

export const filterFields = {
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description: "Number, title, customer, unit or customer reference.",
  }),
  status: z
    .string()
    .max(200)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(
      z
        .array(z.enum([...SERVICE_JOB_STATUSES, "active", "overdue"]))
        .optional(),
    )
    .openapi({
      description:
        "Statuses, separated by commas. active: not finished yet. overdue: not finished and past its due date.",
      type: "string",
      example: "active",
    }),
  coverage: z.enum(SERVICE_COVERAGES).optional(),
  estimate: z.enum(SERVICE_ESTIMATE_STATUSES).optional(),
  workSite: z.enum(SERVICE_WORK_SITES).optional(),
  customerId: id.optional(),
  unitId: id.optional(),
  projectId: id.optional(),
  personId: id.optional().openapi({
    description:
      "On the job's task, or planned to go there from today on. me: yourself.",
  }),
};

export const listJobsQuery = z.object({
  ...filterFields,
  sort: z
    .enum([
      "created",
      "number",
      "customer",
      "due",
      "priority",
      "-created",
      "-number",
      "-customer",
      "-due",
      "-priority",
    ])
    .default("-created")
    .openapi({ description: "A field, with - in front for the last first." }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LIST_LIMIT)
    .default(DEFAULT_LIST_LIMIT),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

// --- write ---------------------------------------------------------------

const title = z.string().trim().min(1).max(MAX_TEXT);

export const createJobBody = z
  .object({
    title,
    customerId: id,
    contactId: id.nullable().optional(),
    customerSiteId: id.nullable().optional(),
    unitId: id.nullable().optional(),
    returnId: id.nullable().optional().openapi({
      description: "The return this job is for.",
    }),
    taskId: id.optional().openapi({
      description:
        "An existing task that becomes the job's card; its project and title count.",
    }),
    projectId: id.optional().openapi({
      description:
        "Where the job's task goes; the settings' project when left out.",
    }),
    problem: notes,
    coverage: z.enum(SERVICE_COVERAGES).optional().openapi({
      description: "Worked out from the unit's warranty when left out.",
    }),
    workSite: z.enum(SERVICE_WORK_SITES).optional(),
    billing: z.enum(SERVICE_BILLING_METHODS).optional(),
    customerReference: text,
    dueDate: day.nullable().optional(),
    priority: z
      .enum(["no-priority", "low", "medium", "high", "urgent"])
      .optional(),
    assigneeIds: z.array(id).max(50).optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("CreateServiceJobInput");

export const updateJobBody = z
  .object({
    title: title.optional(),
    dueDate: day.nullable().optional(),
    contactId: id.nullable().optional(),
    customerSiteId: id.nullable().optional(),
    unitId: id.nullable().optional(),
    coverage: z.enum(SERVICE_COVERAGES).optional(),
    coverageReason: reason.openapi({
      description: "Why the coverage changes; required with another coverage.",
    }),
    workSite: z.enum(SERVICE_WORK_SITES).optional(),
    billing: z.enum(SERVICE_BILLING_METHODS).optional(),
    billRate: decimal.nullable().optional().openapi({
      description: "Per hour. Needs sales_price:read.",
    }),
    fixedPrice: decimal.nullable().optional().openapi({
      description: "For the whole job, before tax. Needs sales_price:read.",
    }),
    customerReference: text,
    problem: notes,
    findings: notes,
    resolution: notes,
    customerMessage: z.string().max(MAX_DESCRIPTION).nullable().optional(),
    signedByName: text,
  })
  .openapi("UpdateServiceJobInput");

export const deleteJobQuery = z.object({
  task: z.enum(["keep", "trash"]).default("keep").openapi({
    description: "What happens to the job's task.",
  }),
});

export const actionBody = z
  .object({ reason, idempotencyKey })
  .openapi("ServiceJobActionInput");
export const cancelBody = z
  .object({
    reason,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("CancelServiceJobInput");
export const completeBody = z
  .object({
    findings: notes,
    resolution: notes.openapi({
      description:
        "What was done. Required, here or written down on the job before.",
    }),
    signedByName: text.openapi({
      description: "Who took the work over, for the service report.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("CompleteServiceJobInput");
export const workBody = z
  .object({ findings: notes, resolution: notes })
  .openapi("ServiceJobWorkInput");

// --- estimate ------------------------------------------------------------

export const estimateBody = z
  .object({
    lines: z
      .array(
        z.object({
          id: id.optional().openapi({
            description:
              "The line it was: it keeps its price when unitPrice is left out.",
          }),
          kind: z.enum(SERVICE_LINE_KINDS),
          itemId: id.nullable().optional(),
          description: z
            .string()
            .trim()
            .max(MAX_DESCRIPTION)
            .nullable()
            .optional()
            .openapi({ description: "The item's name when left out." }),
          quantity: decimal.openapi({ description: "Hours for labour." }),
          unitPrice: price.optional(),
        }),
      )
      .max(MAX_ESTIMATE_LINES),
  })
  .openapi("ServiceEstimateInput");

const paper = z.enum(["A4", "LETTER"]).optional();
export const localeQuery = z.object({
  locale: z.string().max(35).optional(),
});
export const pdfQuery = localeQuery.extend({ paper });

export const sendEstimateBody = z
  .object({
    to: z.array(z.email().max(320)).max(MAX_RECIPIENTS).default([]).openapi({
      description: "Email addresses. Empty: only make the link.",
    }),
    cc: ccField,
    subject: z.string().trim().max(MAX_TEXT).optional(),
    message: z.string().trim().max(5_000).optional(),
    expiresInDays: z.number().int().min(1).max(365).optional(),
    locale: z.string().max(35).optional(),
    paper,
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("SendServiceEstimateInput");

export const answerEstimateBody = z
  .object({
    answer: z.enum(["approved", "declined"]),
    name: z.string().trim().min(1).max(MAX_TEXT).openapi({
      description: "Who answered at the customer.",
    }),
    note: reason,
    idempotencyKey,
  })
  .openapi("AnswerServiceEstimateInput");

export const keyBody = z
  .object({ idempotencyKey })
  .openapi("ServiceJobKeyInput");

// --- parts and time ------------------------------------------------------

export const addPartBody = z
  .object({
    kind: z.enum(["part", "charge"]).default("part"),
    itemId: id.nullable().optional(),
    description: z.string().trim().max(MAX_DESCRIPTION).nullable().optional(),
    quantity: decimal,
    unitPrice: price.optional(),
    fromStock: z.boolean().optional().openapi({
      description:
        "Take it from stock. Left out: yes for a stocked item while Inventory is on.",
    }),
    siteId: id.nullable().optional().openapi({
      description: "Which site it comes from; the only one when left out.",
    }),
    binId: id.nullable().optional(),
    lots,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("AddServicePartInput");

export const updatePartBody = z
  .object({
    description: z.string().trim().min(1).max(MAX_DESCRIPTION).optional(),
    unitPrice: price.optional(),
  })
  .openapi("UpdateServicePartInput");

export const returnPartBody = z
  .object({
    quantity: decimal.optional().openapi({
      description: "All of it when left out.",
    }),
    binId: id.nullable().optional(),
    lots,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("ReturnServicePartInput");

export const invoiceBody = z
  .object({
    hours: decimal.optional().openapi({
      description:
        "Hours to bill, for time and materials. The billable hours on the job when left out.",
    }),
    locale: z.string().max(35).optional().openapi({
      description: "The language of the words on the invoice's lines.",
    }),
    idempotencyKey,
  })
  .openapi("InvoiceServiceJobInput");

// --- dispatch ------------------------------------------------------------

export const boardQuery = z.object({
  from: day.optional().openapi({ description: "Today when left out." }),
  days: z.coerce.number().int().min(1).max(MAX_BOARD_DAYS).default(7),
});

const visitFields = {
  hours: decimal.openapi({ description: "More than 0, at most 24." }),
  note: reason,
};
export const planVisitBody = z
  .object({
    jobId: id,
    userId: id,
    day,
    hours: visitFields.hours.default("1"),
    note: visitFields.note,
    idempotencyKey,
  })
  .openapi("PlanServiceVisitInput");
export const updateVisitBody = z
  .object({
    userId: id.optional(),
    day: day.optional(),
    hours: visitFields.hours.optional(),
    note: visitFields.note,
  })
  .openapi("UpdateServiceVisitInput");

// --- floor ---------------------------------------------------------------

export const findQuery = z.object({
  q: z.string().trim().min(1).max(MAX_TEXT).openapi({
    description: "Typed or scanned: a job, a unit or a customer.",
  }),
});
export const partsQuery = z.object({
  q: z.string().trim().max(MAX_TEXT).default("").openapi({
    description:
      "An item's number, name or scanned code. Left out: the first items.",
  }),
});
