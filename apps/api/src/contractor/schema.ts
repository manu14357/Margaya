import { z } from "../openapi";
import { day, flag, id, workspaceParam } from "../people/schema";
import { CONTRACTOR_KINDS, MAX_NAME, MAX_NOTES } from "./types";

// Requests of the contractor routes.

export const contractorParam = workspaceParam.extend({
  contractorId: z.string(),
});
export const contractorSkillParam = contractorParam.extend({
  skillId: z.string(),
});
export const taskParam = workspaceParam.extend({ taskId: z.string() });
export const taskContractorParam = taskParam.extend({
  contractorId: z.string(),
});

export const listContractorsQuery = z.object({
  q: z.string().trim().max(200).optional().openapi({
    description: "Part of the name or the company.",
  }),
  onSite: flag.openapi({
    description: "Only active contractors let in on site today.",
  }),
  inactive: flag.openapi({ description: "Inactive contractors too." }),
});

const line = (max: number) => z.string().max(max).nullable();

export const createContractorBody = z
  .object({
    name: z.string().trim().min(1).max(MAX_NAME),
    company: line(MAX_NAME).optional(),
    kind: z.enum(CONTRACTOR_KINDS).optional(),
    email: line(254).optional(),
    phone: line(60).optional(),
    siteId: id.nullable().optional(),
    accessFrom: day.nullable().optional(),
    accessUntil: day.nullable().optional(),
    notes: line(MAX_NOTES).optional(),
  })
  .openapi("ContractorCreate");

export const updateContractorBody = createContractorBody
  .partial()
  .extend({
    active: z.boolean().optional().openapi({
      description: "False makes the contractor inactive; true active again.",
    }),
  })
  .openapi("ContractorUpdate");

export const setContractorSkillBody = z
  .object({
    skillId: id,
    expiresOn: day.nullable().optional().openapi({
      description: "Valid through this day; null: for good.",
    }),
    note: z.string().max(1_000).nullable().optional(),
  })
  .openapi("ContractorSkillSet");

export const linkTaskContractorBody = z
  .object({ contractorId: id })
  .openapi("TaskContractorLink");
