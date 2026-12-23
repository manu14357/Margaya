import { z } from "../openapi";
import { CONTRACTOR_KINDS, CONTRACTOR_WARNINGS } from "./types";

// Contractors as the routes answer them. Email, phone and notes are null
// for callers without people:update.

const day = z.string().nullable().openapi({ format: "date" });

const heldSkillSchema = z.object({
  id: z.string(),
  skillId: z.string(),
  name: z.string(),
  expiresOn: day,
  state: z.enum(["valid", "expiring", "expired"]),
  note: z.string().nullable(),
});

export const contractorSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    company: z.string().nullable(),
    kind: z.enum(CONTRACTOR_KINDS),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    site: z.object({ id: z.string(), name: z.string() }).nullable(),
    accessFrom: day,
    accessUntil: day,
    active: z.boolean(),
    onSiteToday: z.boolean().openapi({
      description:
        "Active and let in today, by the access dates in the workspace's time zone.",
    }),
    skills: z.array(heldSkillSchema),
  })
  .openapi("Contractor");

export const contractorListSchema = z
  .object({
    today: z.string().openapi({ format: "date" }),
    contractors: z.array(contractorSchema),
  })
  .openapi("ContractorList");

export const contractorDetailSchema = contractorSchema
  .extend({
    notes: z.string().nullable(),
    tasks: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        key: z.string(),
        projectId: z.string(),
        kind: z.enum(["maintenance_order", "service_job"]),
        recordId: z.string().nullable(),
      }),
    ),
  })
  .openapi("ContractorDetail");

export const taskContractorListSchema = z
  .object({
    plannedOn: day.openapi({
      description: "The day the order or job is planned for, if it is.",
    }),
    contractors: z.array(
      contractorSchema.extend({
        warnings: z.array(z.enum(CONTRACTOR_WARNINGS)).openapi({
          description:
            "Inactive, not let in today, or not let in on the planned day. Never a block.",
        }),
      }),
    ),
  })
  .openapi("TaskContractorList");

export const contractorCreatedSchema = z
  .object({ id: z.string() })
  .openapi("ContractorCreated");

export const contractorOkSchema = z
  .object({ success: z.literal(true) })
  .openapi("ContractorOk");
