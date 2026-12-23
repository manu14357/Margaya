import { ABSENCE_KINDS, MEMBER_FIELD_TYPES } from "../database/schema";
import { z } from "../openapi";

// Who may see which field is in access.ts. A guarded value the caller may
// not see is null, and `sees` tells it from one that isn't filled in.

export const deletedSchema = z
  .object({ success: z.literal(true) })
  .openapi("PeopleDeleted");
const day = z.string().nullable().openapi({ format: "date" });
const named = z.object({ id: z.string(), name: z.string() });

export const personRefSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    image: z.string().nullable(),
  })
  .openapi("PersonRef");

export const personSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    image: z.string().nullable(),
    email: z.string().nullable().openapi({
      description: "Null where the workspace hides member emails.",
    }),
    title: z.string().nullable(),
    phone: z.string().nullable(),
    department: named.nullable(),
    site: named.nullable(),
    shift: named
      .extend({ startTime: z.string(), endTime: z.string() })
      .nullable(),
    workCenter: named.nullable(),
    manager: personRefSchema.nullable(),
    awayToday: z.boolean(),
  })
  .openapi("Person");

export const peopleListSchema = z
  .object({
    people: z.array(personSchema),
    nextCursor: z.string().nullable(),
    hasTeam: z.boolean().openapi({
      description: "Whether the caller is anybody's manager.",
    }),
  })
  .openapi("PeopleList");

export const personDetailSchema = personSchema
  .extend({
    employeeNumber: z.string().nullable(),
    startedOn: day,
    weeklyHours: z.string().nullable(),
    privateNotes: z.string().nullable(),
    sees: z.object({
      employment: z.boolean().openapi({
        description:
          "Employee number, start date and weekly hours: for the person, their managers and people:update.",
      }),
      privateNotes: z.boolean().openapi({
        description: "For people:update only, not for the person.",
      }),
    }),
    can: z.object({
      edit: z.boolean(),
      editOwn: z.boolean().openapi({
        description:
          "It is the caller's own: the phone number and open fields can change.",
      }),
      planAbsence: z.boolean(),
    }),
    fields: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        type: z.enum(MEMBER_FIELD_TYPES),
        options: z.array(z.string()),
        isPrivate: z.boolean(),
        value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
        editable: z.boolean(),
      }),
    ),
    reports: z
      .array(personRefSchema.extend({ title: z.string().nullable() }))
      .openapi({ description: "The people whose manager this is." }),
  })
  .openapi("PersonDetail");

export const departmentSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    parentId: z.string().nullable(),
    lead: personRefSchema.nullable(),
    people: z.number().int(),
  })
  .openapi("Department");
export const departmentListSchema = z
  .object({ departments: z.array(departmentSchema) })
  .openapi("DepartmentList");

export const memberFieldListSchema = z
  .object({
    fields: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          type: z.enum(MEMBER_FIELD_TYPES),
          options: z.array(z.string()),
          isPrivate: z.boolean(),
          selfEditable: z.boolean(),
          position: z.number().int(),
        })
        .openapi("PersonField"),
    ),
  })
  .openapi("PersonFieldList");

export const shiftSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    site: named.nullable(),
    startTime: z.string(),
    endTime: z.string(),
    breakMinutes: z.number().int(),
    days: z.array(z.number().int()),
    active: z.boolean(),
    people: z.number().int(),
    workMinutes: z.number().int().openapi({
      description: "From start to end without the break.",
    }),
  })
  .openapi("Shift");
export const shiftListSchema = z
  .object({ shifts: z.array(shiftSchema) })
  .openapi("ShiftList");

export const workCenterShiftListSchema = z
  .object({
    workCenters: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        site: named.nullable(),
        shiftIds: z.array(z.string()).openapi({
          description: "None: every shift of its site.",
        }),
      }),
    ),
  })
  .openapi("WorkCenterShiftList");

export const createdSchema = z
  .object({ id: z.string() })
  .openapi("PeopleCreated");

export const absenceSchema = z
  .object({
    id: z.string(),
    person: personRefSchema,
    startsOn: z.string().openapi({ format: "date" }),
    endsOn: z.string().openapi({ format: "date" }),
    hours: z.number().nullable().openapi({
      description: "Hours off on each day. Null: the whole day.",
    }),
    kind: z.enum(ABSENCE_KINDS).nullable().openapi({
      description:
        "Null unless the caller is the person, one of their managers or holds people:update.",
    }),
    note: z.string().nullable().openapi({ description: "As the kind." }),
    editable: z.boolean(),
  })
  .openapi("Absence");

export const absenceListSchema = z
  .object({
    absences: z.array(absenceSchema),
    overtime: z
      .array(
        z.object({
          id: z.string(),
          person: personRefSchema,
          day: z.string().openapi({ format: "date" }),
          hours: z.number().nullable(),
          workCenter: named,
        }),
      )
      .openapi({
        description: "Planned in Scheduling; empty while that app is off.",
      }),
    hasTeam: z.boolean(),
  })
  .openapi("AbsenceList");

export const peopleSettingsSchema = z
  .object({
    weeklyHours: z.string(),
    attendance: z.boolean(),
    forgotClockOutHours: z.number().int(),
    weekSignOff: z.boolean(),
    skillNoticeDays: z.number().int(),
    overtimePer: z.enum(["week", "day"]),
  })
  .openapi("PeopleSettings");
