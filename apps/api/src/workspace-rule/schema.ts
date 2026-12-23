import { z } from "../openapi";
import { workspaceFlowSchema } from "./flow";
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

const actions = z.array(workspaceActionSchema).min(1).max(5).openapi({
  description:
    "A list rule's actions, run in order. Leave out when you send a flow: a canvas rule's actions come from its steps.",
});

const flow = workspaceFlowSchema.nullable().optional();

export const createWorkspaceRuleBody = z
  .strictObject({
    name,
    enabled: z.boolean().default(true),
    trigger: workspaceTriggerSchema,
    actions: actions.optional(),
    flow,
  })
  .refine((body) => Boolean(body.flow) || Boolean(body.actions?.length), {
    message: "Send actions or a flow",
    path: ["actions"],
  })
  .openapi("CreateWorkspaceRuleInput");

export const updateWorkspaceRuleBody = z
  .strictObject({
    name: name.optional(),
    enabled: z.boolean().optional(),
    trigger: workspaceTriggerSchema.optional(),
    actions: actions.optional(),
    flow,
  })
  .openapi("UpdateWorkspaceRuleInput", {
    description:
      "Send what changes; `enabled` alone turns the rule on or off. A flow makes it a canvas rule; actions alone, or `flow: null`, make it a list rule again.",
  });

export const workspaceRuleRunParam = z.object({
  workspaceId: z.string().min(1),
  runId: z.string().min(1),
});

export const workspaceRuleTemplateParam = z.object({
  workspaceId: z.string().min(1),
  templateKey: z.string().min(1).max(64),
});

export const switchOnTemplateBody = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional().openapi({
      description: "The rule's name; the template's own name when left out.",
    }),
    userIds: z.array(z.string().min(1).max(64)).max(10).optional().openapi({
      description:
        "The people the automation assigns or tells, for templates that ask for people.",
    }),
    projectId: z.string().min(1).max(64).optional().openapi({
      description:
        "The project it creates tasks in, for templates that ask for one.",
    }),
  })
  .openapi("SwitchOnAutomationTemplateInput");

export const workspaceRuleRunsQuery = z.object({
  ruleId: z.string().min(1).optional().openapi({
    description: "Only this rule's runs.",
  }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const testWorkspaceRuleBody = z
  .strictObject({
    name: name.optional(),
    trigger: workspaceTriggerSchema,
    actions: actions.optional(),
    flow,
    record: z.string().trim().min(1).max(200).openapi({
      description:
        "The record to try the rule on: its number (PO-00012, NCR-0042) or its id. It must be of the trigger's record type and one you may open.",
    }),
  })
  .refine((body) => Boolean(body.flow) || Boolean(body.actions?.length), {
    message: "Send actions or a flow",
    path: ["actions"],
  })
  .openapi("TestWorkspaceRuleInput");

export const workspaceRuleVersionParam = z.object({
  workspaceId: z.string().min(1),
  ruleId: z.string().min(1),
  versionId: z.string().min(1),
});
