import { z } from "../openapi";
import { day, id, workspaceParam } from "../people/schema";
import { MAX_IMPORT_BYTES, MAX_NAME } from "../people/types";
import { SKILL_LEVELS, WORKS_ALONE } from "./rules";

const level = z
  .number()
  .int()
  .min(SKILL_LEVELS[0])
  .max(SKILL_LEVELS[SKILL_LEVELS.length - 1] ?? 3)
  .openapi({
    description: "1 in training, 2 works alone, 3 can train others.",
  });
const policy = z.enum(["block", "warn"]).openapi({
  description: "Whether work without the skill is refused or only warned of.",
});

export const skillParam = workspaceParam.extend({ skillId: z.string() });
export const holderParam = skillParam.extend({ userId: z.string() });
export const requirementParam = skillParam.extend({
  requirementId: z.string(),
});
export const personParam = workspaceParam.extend({ userId: z.string() });
export const operationParam = workspaceParam.extend({
  operationId: z.string(),
});
export const passParam = operationParam.extend({ userId: z.string() });

export const createSkillBody = z
  .object({
    name: z.string().trim().min(1).max(MAX_NAME),
    description: z.string().max(2_000).nullable().optional(),
    processId: id.nullable().optional().openapi({
      description:
        "The process it is for: once the process asks for a skill, any of its skills will do.",
    }),
    validDays: z
      .number()
      .int()
      .min(1)
      .max(3_650)
      .nullable()
      .optional()
      .openapi({
        description: "How long it lasts after the training. Null: for good.",
      }),
    active: z.boolean().optional(),
  })
  .openapi("CreateSkillRequest");
export const updateSkillBody = createSkillBody
  .partial()
  .openapi("UpdateSkillRequest");

export const requirementBody = z
  .object({
    workCenterId: id.optional(),
    itemId: id.optional(),
    minLevel: level.default(WORKS_ALONE),
    policy: policy.default("block"),
  })
  .refine((body) => Boolean(body.workCenterId) !== Boolean(body.itemId), {
    path: ["workCenterId"],
    message: "Name either a work center or an item",
  })
  .openapi("SkillRequirementRequest");

const note = z.string().max(1_000).nullable().optional().openapi({
  description:
    "Seen by the person, their managers and skill:update only, like the certificate files.",
});
export const grantBody = z
  .object({
    userIds: z.array(id).min(1).max(200),
    level: level.optional().openapi({
      description: "Left out: as it was, or 2 for somebody new.",
    }),
    trainedOn: day,
    expiresOn: day.nullable().optional().openapi({
      description:
        "The last day it counts. Left out: worked out from how long the skill lasts. Null: for good.",
    }),
    note,
  })
  .openapi("GiveSkillRequest");

export const matrixQuery = z.object({
  departmentId: id.optional().openapi({
    description: "This department and the ones inside it.",
  }),
  workCenterId: id.optional(),
  siteId: id.optional(),
});

export const passBody = z
  .object({
    userId: id,
    reason: z.string().trim().min(3).max(500),
  })
  .openapi("SkillPassRequest");

export const importBody = z
  .object({
    csv: z.string().max(MAX_IMPORT_BYTES),
    dryRun: z.boolean().optional(),
  })
  .openapi("SkillImportRequest");
