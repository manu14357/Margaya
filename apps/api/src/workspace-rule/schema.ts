import { z } from "../openapi";
import { workspaceActionSchema, workspaceTriggerSchema } from "./vocabulary";

// Request schemas of the workspace automation routes (index.ts).

export const workspaceRuleWorkspaceParam = z.object({
  workspaceId: z.string().min(1),
});

export const workspaceRuleParam = z.object({
  workspaceId: z.string().min(1),
  ruleId: z.string().min(1),
});

const name = z.string().trim().min(1).max(120).openapi({
  description: "What the rule is for, shown in the list.",
});

const actions = z.array(workspaceActionSchema).min(1).max(5);

export const createWorkspaceRuleBody = z
  .strictObject({
    name,
    enabled: z.boolean().default(true),
    trigger: workspaceTriggerSchema,
    actions,
  })
  .openapi("CreateWorkspaceRuleInput");

export const updateWorkspaceRuleBody = z
  .strictObject({
    name: name.optional(),
    enabled: z.boolean().optional(),
    trigger: workspaceTriggerSchema.optional(),
    actions: actions.optional(),
  })
  .openapi("UpdateWorkspaceRuleInput", {
    description: "Send what changes; `enabled` alone turns the rule on or off.",
  });

export const workspaceRuleRunsQuery = z.object({
  ruleId: z.string().min(1).optional().openapi({
    description: "Only this rule's runs.",
  }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
