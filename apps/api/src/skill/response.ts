import { responseTimestamp, z } from "../openapi";
import { personRefSchema } from "../people/response";

// Level and dates are for everyone with skill:read; the note and the
// certificate count are null without the right to them (people/access.ts).

const named = z.object({ id: z.string(), name: z.string() });
const policy = z.enum(["block", "warn"]);
const day = z.string().nullable().openapi({ format: "date" });
const state = z.enum(["valid", "expiring", "expired"]).openapi({
  description: "expiring: inside the notice days of the People settings.",
});

const skillProcess = named
  .extend({
    requiresSkill: z.boolean(),
    policy,
  })
  .nullable();

const skillFields = {
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  validDays: z.number().int().nullable(),
  active: z.boolean(),
  process: skillProcess,
};

export const skillListSchema = z
  .object({
    skills: z.array(
      z
        .object({
          ...skillFields,
          people: z.number().int().openapi({
            description: "Who may work with it alone today.",
          }),
          expiring: z.number().int(),
          expired: z.number().int(),
        })
        .openapi("Skill"),
    ),
    processesWithoutSkill: z.array(named).openapi({
      description:
        "Processes that ask for a skill while none is tied to them: nobody can start them.",
    }),
  })
  .openapi("SkillList");

export const skillDetailSchema = z
  .object({
    ...skillFields,
    requirements: z.array(
      z.object({
        id: z.string(),
        minLevel: z.number().int(),
        policy,
        workCenter: named.nullable(),
        item: named.extend({ number: z.string() }).nullable(),
      }),
    ),
    routingOperations: z.number().int().openapi({
      description: "Active routing operations that ask for it themselves.",
    }),
  })
  .openapi("SkillDetail");

const heldSkill = z
  .object({
    id: z.string(),
    person: personRefSchema.extend({ title: z.string().nullable() }),
    skill: named.extend({
      active: z.boolean(),
      validDays: z.number().int().nullable(),
    }),
    level: z.number().int(),
    trainedOn: z.string().openapi({ format: "date" }),
    expiresOn: day,
    state,
    seesProof: z.boolean().openapi({
      description: "The caller may read the note and the certificate files.",
    }),
    note: z.string().nullable(),
    files: z.number().int().nullable(),
  })
  .openapi("HeldSkill");

export const heldSkillListSchema = z
  .object({ held: z.array(heldSkill) })
  .openapi("HeldSkillList");

export const skillMatrixSchema = z
  .object({
    skills: z.array(named),
    people: z.array(
      personRefSchema.extend({
        title: z.string().nullable(),
        skills: z.array(
          z.object({
            skillId: z.string(),
            level: z.number().int(),
            expiresOn: day,
            state,
          }),
        ),
      }),
    ),
    truncated: z.boolean(),
  })
  .openapi("SkillMatrix");

export const grantedSchema = z
  .object({ given: z.number().int(), renewed: z.number().int() })
  .openapi("SkillGiven");

export const operationSkillsSchema = z
  .object({
    needs: z.array(
      z.object({
        skills: z.array(named).openapi({
          description: "Any one of them is enough. Empty: none is set up yet.",
        }),
        minLevel: z.number().int(),
        policy,
        from: z.enum(["process", "work_center", "item", "operation"]),
        fromName: z.string().nullable(),
      }),
    ),
    qualifiedUserIds: z.array(z.string()).nullable().openapi({
      description: "Who may do it today. Null when it asks for nothing.",
    }),
    passes: z.array(
      z.object({
        id: z.string(),
        person: personRefSchema,
        reason: z.string().nullable().openapi({
          description:
            "Null unless the caller is the person, one of their managers or holds skill:update.",
        }),
        grantedBy: z.string().nullable(),
        createdAt: responseTimestamp,
      }),
    ),
  })
  .openapi("OperationSkills");
