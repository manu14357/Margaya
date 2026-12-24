import { z } from "../openapi";

const day = z.iso.date();
const key = z.string().min(8).max(200).optional();

export const workspaceParam = z.object({ workspaceId: z.string() });
export const planParam = workspaceParam.extend({ planId: z.string() });
export const unitParam = workspaceParam.extend({ unitId: z.string() });

export const listPlansQuery = z.object({
  unitId: z.string().max(64).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const fields = {
  name: z.string().trim().min(1).max(200),
  instructions: z.string().trim().max(5000).nullable().optional(),
  projectId: z.string().max(64).nullable().optional().openapi({
    description: "Where its jobs go. Left out: the Service settings' project.",
  }),
  everyMonths: z.number().int().min(1).max(120).nullable().optional(),
  everyHours: z.number().int().min(1).max(1_000_000).nullable().optional(),
  leadDays: z.number().int().min(0).max(365).optional().openapi({
    description: "How many days before the due day the job is made.",
  }),
  nextDueOn: day.nullable().optional().openapi({
    description:
      "The next due day, for plans by months. Left out: the months from today.",
  }),
  active: z.boolean().optional(),
};

export const createPlanBody = z
  .object({ unitId: z.string().max(64), ...fields })
  .refine((body) => body.everyMonths || body.everyHours, {
    message: "Set every how many months, hours, or both",
    path: ["everyMonths"],
  })
  .openapi("CreateServicePlanRequest");

export const updatePlanBody = z
  .object({ ...fields, name: fields.name.optional() })
  .openapi("UpdateServicePlanRequest");

export const runPlanBody = z
  .object({ idempotencyKey: key })
  .openapi("RunServicePlanRequest");

export const meterReadingBody = z
  .object({
    hours: z
      .string()
      .regex(/^\d{1,10}(\.\d)?$/, "Hours: a number with at most one decimal"),
    readOn: day
      .optional()
      .openapi({ description: "Left out: today. Never a day ahead." }),
    correction: z.boolean().optional().openapi({
      description:
        "The last reading was wrong, or the counter was replaced: takes a lower number.",
    }),
  })
  .openapi("ServiceUnitMeterReading");
