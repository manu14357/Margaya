import {
  SERVICE_BILLING_METHODS,
  SERVICE_COVERAGES,
  SERVICE_ESTIMATE_STATUSES,
  SERVICE_JOB_STATUSES,
  SERVICE_LINE_KINDS,
  SERVICE_UNIT_STATUSES,
  SERVICE_WORK_SITES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { jobContractSchema } from "../service-contract/response";
import { allowedActionsField } from "../utils/posting";

const day = z.string().nullable();
const quantity = z.string().openapi({ description: "Decimal text." });
const price = z.string().nullable().openapi({
  description: "Null without sales_price:read, or when nobody set it.",
});
const named = z.object({ id: z.string(), name: z.string() });
const personSchema = named.extend({ image: z.string().nullable() });
const customerSchema = named.extend({ number: z.string() });
const unitSchema = named.extend({ serialNumber: z.string().nullable() });

const visitSchema = z.object({
  id: z.string(),
  day: z.string(),
  hours: z.string(),
  note: z.string().nullable(),
  user: personSchema,
});

export const jobSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    status: z.enum(SERVICE_JOB_STATUSES),
    holdReason: z.string().nullable(),
    coverage: z.enum(SERVICE_COVERAGES),
    workSite: z.enum(SERVICE_WORK_SITES),
    estimateStatus: z.enum(SERVICE_ESTIMATE_STATUSES),
    customer: customerSchema,
    unit: unitSchema.nullable(),
    customerReference: z.string().nullable(),
    priority: z.string().nullable(),
    dueDate: day,
    overdue: z.boolean(),
    project: named,
    taskId: z.string(),
    assignees: z.array(personSchema).openapi({
      description: "The people on the job's task.",
    }),
    nextVisit: visitSchema.nullable().openapi({
      description: "Who goes there next, from today on.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("ServiceJobSummary");

export const jobListSchema = z
  .object({ jobs: z.array(jobSummarySchema), total: z.number() })
  .openapi("ServiceJobList");

export const taskJobSchema = z
  .object({
    job: jobSummarySchema.nullable(),
    reportedUnit: z
      .object({ id: z.string(), customerId: z.string() })
      .nullable()
      .openapi({
        description:
          'With no job yet: the customer\'s unit the task was reported on, through its "report a problem" label, to start a job with.',
      }),
  })
  .openapi("TaskServiceJob");

export const jobSignatureSchema = z
  .object({
    name: z.string(),
    via: z.enum(["screen", "link"]).openapi({
      description: "Drawn on our screen, or by the customer on the job's link.",
    }),
    signedAt: responseTimestamp,
    outOfDate: z.boolean().openapi({
      description:
        "The findings, the resolution or the parts used changed after it.",
    }),
  })
  .openapi("ServiceJobSignature");

const lineSchema = z.object({
  id: z.string(),
  kind: z.enum(SERVICE_LINE_KINDS),
  item: z
    .object({
      id: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
      tracking: z.string(),
      unit: z.string(),
      decimals: z.number(),
    })
    .nullable(),
  description: z.string(),
  quantity: quantity.openapi({ description: "Hours for labour." }),
  unitPrice: price,
  amount: price,
  fromStock: z.boolean(),
  stockPending: z.boolean().openapi({
    description:
      "From stock, but it leaves stock when the job is finished (the Service setting).",
  }),
  lots: z
    .array(z.object({ id: z.string(), number: z.string(), quantity }))
    .openapi({ description: "Batches or serial numbers it was." }),
});

export const jobSchema = jobSummarySchema
  .extend({
    contact: named
      .extend({ email: z.string().nullable(), phone: z.string().nullable() })
      .nullable(),
    address: z
      .object({
        id: z.string(),
        name: z.string().nullable(),
        lines: z.array(z.string()),
      })
      .nullable()
      .openapi({ description: "Where the work is, at the customer." }),
    unitDetail: unitSchema
      .extend({
        status: z.enum(SERVICE_UNIT_STATUSES),
        labourWarrantyEnds: day,
        partsWarrantyEnds: day,
        warranty: z.object({ labour: z.boolean(), parts: z.boolean() }),
      })
      .nullable(),
    suggestedCoverage: z.enum(SERVICE_COVERAGES).openapi({
      description: "What the unit's warranty says today.",
    }),
    task: z.object({
      id: z.string(),
      key: z.string(),
      status: z.string(),
      projectId: z.string(),
    }),
    billing: z.enum(SERVICE_BILLING_METHODS),
    currency: z.string(),
    pricesShown: z.boolean().openapi({
      description: "False without sales_price:read; prices are null then.",
    }),
    billRate: price,
    fixedPrice: price,
    problem: z.string().nullable(),
    findings: z.string().nullable(),
    resolution: z.string().nullable(),
    customerMessage: z.string().nullable().openapi({
      description: "The one text the customer's status page shows.",
    }),
    signedByName: z.string().nullable(),
    contract: jobContractSchema.nullable().openapi({
      description:
        "The contract that covers it, while its coverage is contract.",
    }),
    signature: jobSignatureSchema.nullable().openapi({
      description: "The customer's signature; the picture is at /signature.",
    }),
    estimate: z.object({
      status: z.enum(SERVICE_ESTIMATE_STATUSES),
      lines: z.array(lineSchema),
      taxPercent: z.string(),
      totals: z
        .object({ subtotal: z.string(), tax: z.string(), total: z.string() })
        .nullable(),
      sentAt: nullableResponseTimestamp,
      answeredAt: nullableResponseTimestamp,
      answeredByName: z.string().nullable(),
      answeredByEmail: z.string().nullable(),
      answerNote: z.string().nullable(),
      recordedBy: personSchema.nullable().openapi({
        description:
          "Who wrote the answer down; null when the customer answered by link.",
      }),
    }),
    used: z.array(lineSchema),
    time: z.object({
      enabled: z.boolean().openapi({
        description: "Whether the project tracks time.",
      }),
      seconds: z.number(),
      billableSeconds: z.number(),
      running: z.number().openapi({ description: "Timers running now." }),
      ownRunningSince: nullableResponseTimestamp,
    }),
    visits: z.array(visitSchema),
    invoice: z
      .object({ id: z.string(), number: z.string(), status: z.string() })
      .nullable()
      .openapi({ description: "Null without sales_invoice:read." }),
    invoiced: z.boolean(),
    inventoryOn: z.boolean(),
    sites: z.array(named),
    statusLinks: z.number().openapi({
      description: "Live links to the customer's status page.",
    }),
    allowedActions: allowedActionsField,
    createdBy: personSchema.nullable(),
    updatedAt: responseTimestamp,
    startedAt: nullableResponseTimestamp,
    completedBy: personSchema.nullable(),
    completedAt: nullableResponseTimestamp,
    cancelledAt: nullableResponseTimestamp,
  })
  .openapi("ServiceJob");

export const createdJobSchema = z
  .object({ id: z.string(), number: z.string(), taskId: z.string() })
  .openapi("CreatedServiceJob");

export const jobCostsSchema = z
  .object({
    currency: z.string(),
    labour: z
      .object({
        amount: z.string(),
        unpricedSeconds: z.number().openapi({
          description: "Time nobody has a cost rate for; not in the amount.",
        }),
      })
      .nullable()
      .openapi({ description: "Null while the Costing app is off." }),
    parts: z.string(),
    partsWithoutCost: z.number(),
    lines: z.array(
      z.object({
        lineId: z.string(),
        unitCost: z.string().nullable(),
        amount: z.string().nullable(),
      }),
    ),
    total: z.string(),
  })
  .openapi("ServiceJobCosts");

export const estimateDraftSchema = z
  .object({
    available: z.boolean().openapi({
      description: "Whether this server can send email.",
    }),
    to: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
  })
  .openapi("ServiceEstimateEmailDraft");

export const sentEstimateSchema = z
  .object({
    url: z.string().openapi({
      description: "The customer's link. It can't be read again later.",
    }),
    expiresAt: responseTimestamp,
    emailed: z.boolean().openapi({
      description:
        "False when no address was given, or the mail server did not take it.",
    }),
  })
  .openapi("SentServiceEstimate");

export const jobInvoiceSchema = z
  .object({ invoiceId: z.string(), number: z.string() })
  .openapi("ServiceJobInvoice");

const warningSchema = z.object({
  code: z.enum(["double_booked", "absent"]),
  day: z.string(),
  hours: z.string().nullable(),
  capacity: z.string().nullable(),
});

export const plannedVisitSchema = z
  .object({
    id: z.string(),
    warnings: z.array(warningSchema).openapi({
      description: "What doesn't fit on that day. The visit is planned anyway.",
    }),
  })
  .openapi("PlannedServiceVisit");

export const deletedVisitSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedServiceVisit");

export const boardSchema = z
  .object({
    days: z.array(z.string()),
    today: z.string(),
    closedDays: z.array(z.string()),
    people: z.array(
      personSchema.extend({
        hoursPerDay: z.string(),
        away: z.array(
          z.object({
            day: z.string(),
            hours: z.number().nullable().openapi({
              description: "Null: the whole day.",
            }),
          }),
        ),
      }),
    ),
    visits: z.array(
      z.object({
        id: z.string(),
        userId: z.string(),
        day: z.string(),
        hours: z.string(),
        note: z.string().nullable(),
        job: jobSummarySchema.nullable().openapi({
          description: "Null for a job in a project you can't see.",
        }),
      }),
    ),
    waiting: z.array(jobSummarySchema).openapi({
      description: "Open jobs nobody is sent to from today on.",
    }),
    waitingTotal: z.number(),
  })
  .openapi("ServiceDispatchBoard");

export const floorFindSchema = z
  .object({
    jobs: z.array(jobSummarySchema),
    units: z.array(unitSchema.extend({ customer: customerSchema })),
    customers: z.array(customerSchema),
    canCreate: z.boolean().openapi({
      description:
        "False for a key or device limited to some projects: it finds no units or customers to make a job for.",
    }),
  })
  .openapi("ServiceFloorFind");

export const floorPartsSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        tracking: z.string(),
        unit: z.string(),
        decimals: z.number(),
        fromStock: z.boolean().openapi({
          description: "Using it takes it out of stock.",
        }),
      }),
    ),
  })
  .openapi("ServiceFloorParts");
