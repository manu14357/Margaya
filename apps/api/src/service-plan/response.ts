import { responseTimestamp, z } from "../openapi";

export const planSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    instructions: z.string().nullable(),
    unit: z.object({
      id: z.string(),
      name: z.string(),
      serialNumber: z.string().nullable(),
      meterHours: z.string().nullable(),
      meterReadOn: z.string().nullable(),
    }),
    customer: z.object({ id: z.string(), name: z.string() }),
    project: z.object({ id: z.string(), name: z.string() }).nullable(),
    everyMonths: z.number().int().nullable(),
    everyHours: z.number().int().nullable(),
    leadDays: z.number().int(),
    nextDueOn: z.string().nullable(),
    lastServiceHours: z.string().nullable(),
    hoursLeft: z.string().nullable().openapi({
      description: "Running hours until the next job, by the last reading.",
    }),
    due: z.boolean().openapi({
      description: "A job would be made now if none were open.",
    }),
    active: z.boolean(),
    lastJob: z
      .object({
        id: z.string(),
        number: z.string(),
        status: z.string(),
      })
      .nullable()
      .openapi({
        description: "Null also when its project is hidden from you.",
      }),
    updatedAt: responseTimestamp,
  })
  .openapi("ServicePlan");

export const planListSchema = z
  .object({ plans: z.array(planSchema), total: z.number().int() })
  .openapi("ServicePlanList");

export const planRunSchema = z
  .object({
    made: z.boolean(),
    jobId: z.string().nullable(),
    number: z.string().nullable(),
  })
  .openapi("ServicePlanRun");

export const meterReadingSchema = z
  .object({
    meterHours: z.string(),
    meterReadOn: z.string(),
    jobs: z.array(z.object({ id: z.string(), number: z.string() })).openapi({
      description: "Jobs the reading made, from plans by hours.",
    }),
  })
  .openapi("ServiceUnitMeter");
