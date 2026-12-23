import { SCHEDULE_DEADLINES } from "../database/schema";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";

const id = z.string().min(1).max(64);
const day = z.iso.date();
const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;

export const MAX_PLAN_DAYS = 190;
export const MAX_STAFFING_DAYS = 42;

export const workspaceParam = z.object({ workspaceId: z.string() });
export const operationParam = workspaceParam.extend({
  operationId: z.string(),
});
export const orderParam = workspaceParam.extend({ orderId: z.string() });
export const assignmentParam = workspaceParam.extend({
  assignmentId: z.string(),
});

const siteId = id.optional().openapi({
  description: "A site; left out: every site.",
});

export const planQuery = z
  .object({ siteId, from: instant, to: instant })
  .refine(({ from, to }) => from < to, { message: "from must be before to" })
  .refine(({ from, to }) => +to - +from <= MAX_PLAN_DAYS * DAY_MS, {
    message: `at most ${MAX_PLAN_DAYS} days`,
  });

export const capacityQuery = z.object({
  siteId,
  from: day.openapi({ description: "Any day of the first week." }),
  weeks: z.coerce.number().int().min(1).max(26).default(8),
});

export const staffingQuery = z
  .object({ siteId, from: day, to: day })
  .refine(({ from, to }) => from <= to, {
    message: "from must not be after to",
  })
  .refine(({ from, to }) => daysBetween(from, to) <= MAX_STAFFING_DAYS, {
    message: `at most ${MAX_STAFFING_DAYS} days`,
  });

const anyOf = <T extends z.ZodRawShape>(shape: T) =>
  z
    .object(shape)
    .partial()
    .refine((body) => Object.keys(body).length > 0, {
      message: "nothing to change",
    });

export const updateSettingsBody = anyOf({
  staffingRequired: z.boolean(),
  skillsRequired: z.boolean(),
  waitForMaterial: z.boolean(),
  autoPlan: z.boolean(),
});

export const updateOperationBody = anyOf({
  needBy: instant.nullable().openapi({
    description: "Null: worked back from the due date again.",
  }),
  pinnedStart: instant.nullable().openapi({
    description: "Null: as early as it fits again.",
  }),
});

export const updateOrderBody = z.object({
  deadline: z.enum(SCHEDULE_DEADLINES),
});

export const publishBody = z.object({
  workCenterIds: z.array(id).min(1).max(200).optional().openapi({
    description: "Left out: every work center.",
  }),
});

const hours = z.number().positive().max(24).multipleOf(0.25);

export const createAssignmentBody = z.object({
  userId: id,
  workCenterId: id,
  day,
  shiftId: id.nullable().optional(),
  hours: hours.nullable().optional(),
  overtime: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export const updateAssignmentBody = z
  .object({
    workCenterId: id,
    day,
    shiftId: id.nullable(),
    hours: hours.nullable(),
    overtime: z.boolean(),
    note: z.string().trim().max(500).nullable(),
  })
  .partial();

export const acknowledgedBody = {
  acknowledgedWarnings: acknowledgedWarningsField,
};

export const copyStaffingBody = z
  .object({
    from: day.openapi({ description: "The first day to copy." }),
    to: day.openapi({ description: "The first day to fill." }),
    days: z.number().int().min(1).max(7),
    siteId: id.optional(),
  })
  .refine(({ from, to }) => from !== to, { message: "choose another day" });
