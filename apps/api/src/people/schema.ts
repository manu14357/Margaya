import { ABSENCE_KINDS, MEMBER_FIELD_TYPES } from "../database/schema";
import { z } from "../openapi";
import { isDay } from "./fields";
import {
  MAX_FIELD_OPTIONS,
  MAX_IMPORT_BYTES,
  MAX_NAME,
  MAX_PRIVATE_NOTES,
  MAX_RANGE_DAYS,
} from "./types";

export const id = z.string().min(1).max(64);
export const day = z
  .string()
  .refine(isDay, { message: "Enter a date as YYYY-MM-DD" })
  .openapi({ format: "date" });
const name = z.string().trim().min(1).max(MAX_NAME);
const line = z.string().max(200).nullable();
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM")
  .openapi({ example: "06:00" });

/** Up to two decimals, above 0 and at most `max`; kept as text. */
const hours = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter hours such as 37.5")
    .refine((value) => Number(value) > 0 && Number(value) <= max, {
      message: `Above 0 and at most ${max}`,
    });

export const flag = z
  .enum(["true", "false"])
  .optional()
  .transform((value) => value === "true");

export const workspaceParam = z.object({ workspaceId: z.string() });
export const personParam = workspaceParam.extend({ userId: z.string() });
export const departmentParam = workspaceParam.extend({
  departmentId: z.string(),
});
export const fieldParam = workspaceParam.extend({ fieldId: z.string() });
export const shiftParam = workspaceParam.extend({ shiftId: z.string() });
export const workCenterParam = workspaceParam.extend({
  workCenterId: z.string(),
});
export const absenceParam = workspaceParam.extend({ absenceId: z.string() });

const peopleFilters = {
  q: z.string().trim().max(200).optional().openapi({
    description:
      "Part of a name, title, department, email (where the caller sees emails) or employee number (people:update).",
  }),
  departmentId: id.optional().openapi({
    description: "This department and the ones inside it.",
  }),
  siteId: id.optional(),
  shiftId: id.optional(),
  workCenterId: id.optional(),
  team: flag.openapi({ description: "Only the caller's own people." }),
  away: flag.openapi({ description: "Only people who are away today." }),
};
export const listPeopleQuery = z.object({
  ...peopleFilters,
  cursor: z.string().max(600).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const exportPeopleQuery = z.object(peopleFilters);

export const updateProfileBody = z
  .object({
    title: line,
    phone: line,
    employeeNumber: line,
    departmentId: id.nullable(),
    managerId: id.nullable(),
    siteId: id.nullable(),
    shiftId: id.nullable(),
    workCenterId: id.nullable().openapi({
      description: "The station they usually work at.",
    }),
    weeklyHours: hours(168).nullable().openapi({
      description: "Null: the workspace's.",
    }),
    startedOn: day.nullable(),
    privateNotes: z.string().max(MAX_PRIVATE_NOTES).nullable(),
    fields: z
      .record(
        z.string(),
        z.union([z.string(), z.number(), z.boolean()]).nullable(),
      )
      .openapi({ description: "Custom field id to value; null clears one." }),
  })
  .partial()
  .openapi("UpdatePersonRequest");

export const importBody = z
  .object({
    csv: z.string().max(MAX_IMPORT_BYTES),
    dryRun: z.boolean().optional(),
  })
  .openapi("PeopleImportRequest");

export const createDepartmentBody = z
  .object({
    name,
    parentId: id.nullable().optional(),
    leadId: id.nullable().optional(),
  })
  .openapi("CreateDepartmentRequest");
export const updateDepartmentBody = createDepartmentBody
  .partial()
  .openapi("UpdateDepartmentRequest");

export const createFieldBody = z
  .object({
    label: name,
    type: z.enum(MEMBER_FIELD_TYPES),
    options: z
      .array(z.string().trim().min(1).max(MAX_NAME))
      .max(MAX_FIELD_OPTIONS)
      .optional(),
    isPrivate: z.boolean().optional().openapi({
      description: "Seen only with people:update.",
    }),
    selfEditable: z.boolean().optional().openapi({
      description: "The person may see it and fill it in.",
    }),
    position: z.number().int().min(0).max(1_000).optional(),
  })
  .openapi("CreatePersonFieldRequest");
export const updateFieldBody = createFieldBody
  .partial()
  .openapi("UpdatePersonFieldRequest");

export const createShiftBody = z
  .object({
    name,
    siteId: id.nullable().optional().openapi({
      description: "Null: every site.",
    }),
    startTime: time,
    endTime: time.openapi({
      description: "At or before the start: on the next day.",
    }),
    breakMinutes: z.number().int().min(0).max(720).optional(),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).openapi({
      description: "The days it starts on, 0 Sunday to 6 Saturday.",
    }),
    active: z.boolean().optional(),
  })
  .openapi("CreateShiftRequest");
export const updateShiftBody = createShiftBody
  .partial()
  .openapi("UpdateShiftRequest");

export const workCenterShiftsBody = z
  .object({
    shiftIds: z.array(id).max(20).openapi({
      description: "None: every shift of the work center's site.",
    }),
  })
  .openapi("SetWorkCenterShiftsRequest");

const daysApart = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000;
export const listAbsencesQuery = z
  .object({
    from: day,
    to: day,
    userId: id.optional(),
    departmentId: id.optional(),
    team: flag.openapi({ description: "Only the caller's own people." }),
  })
  .refine(
    ({ from, to }) =>
      daysApart(from, to) >= 0 && daysApart(from, to) <= MAX_RANGE_DAYS,
    { path: ["to"], message: `At most ${MAX_RANGE_DAYS} days from "from"` },
  );

const absenceFields = {
  startsOn: day,
  endsOn: day,
  hours: hours(24).nullable().optional().openapi({
    description: "Hours off on each of the days. Null: the whole day.",
  }),
  kind: z.enum(ABSENCE_KINDS).openapi({
    description:
      "Seen by the person, their managers and people:update only, like the note.",
  }),
  note: z.string().max(1_000).nullable().optional(),
};
export const createAbsenceBody = z
  .object({ userId: id, ...absenceFields })
  .openapi("CreateAbsenceRequest");
export const updateAbsenceBody = z
  .object(absenceFields)
  .partial()
  .openapi("UpdateAbsenceRequest");

export const updateSettingsBody = z
  .object({
    weeklyHours: hours(168),
    attendance: z.boolean().openapi({
      description: "Clocking in and out.",
    }),
    forgotClockOutHours: z.number().int().min(1).max(48),
    weekSignOff: z.boolean().openapi({
      description: "People submit their week and someone approves it.",
    }),
    skillNoticeDays: z.number().int().min(0).max(365).openapi({
      description: "Days before its last day in which a skill is running out.",
    }),
    overtimePer: z.enum(["week", "day"]).openapi({
      description:
        "week: overtime is what a week went past its hours, so a long day evens out a short one. day: what each day went past its own.",
    }),
  })
  .partial()
  .openapi("UpdatePeopleSettingsRequest");
