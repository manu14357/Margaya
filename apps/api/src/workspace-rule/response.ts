import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { workspaceFlowSchema } from "./flow";
import { workspaceActionSchema, workspaceTriggerSchema } from "./vocabulary";

const outcome = z.enum(["success", "partial", "failed", "skipped", "waiting"]);

export const workspaceRuleSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    trigger: workspaceTriggerSchema,
    actions: z.array(workspaceActionSchema),
    flow: workspaceFlowSchema.nullable().openapi({
      description:
        "The canvas, for a canvas rule; null for a list rule, whose actions run in order.",
    }),
    templateKey: z.string().nullable().openapi({
      description: "The ready-made automation it was switched on from.",
    }),
    turnedOffReason: z.enum(["failing"]).nullable().openapi({
      description:
        "failing: it turned itself off after 5 failed runs in a row. Cleared when it is turned on again.",
    }),
    failureStreak: z.number().int().openapi({
      description: "Failed or partly failed runs in a row.",
    }),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable().openapi({
      description:
        "Who last saved the rule's trigger or actions: every run acts with their rights, and is skipped once they no longer hold workspace:manage_settings.",
    }),
    runCount: z.number().int(),
    failureCount: z.number().int(),
    lastRunAt: nullableResponseTimestamp,
    lastOutcome: outcome.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("WorkspaceRule");

export const workspaceRuleListSchema = z
  .object({ rules: z.array(workspaceRuleSchema) })
  .openapi("WorkspaceRuleList");

export const workspaceRuleRunSchema = z
  .object({
    id: z.string(),
    ruleId: z.string(),
    ruleName: z.string(),
    triggerType: z.string(),
    recordType: z.string(),
    record: z
      .object({
        id: z.string(),
        number: z.string().nullable(),
        title: z.string(),
        path: z.string(),
      })
      .nullable()
      .openapi({
        description:
          "The record, when it still exists and the caller may see it; null otherwise.",
      }),
    outcome: outcome.openapi({
      description:
        "success: every action applied or had nothing to change; partial: some failed; failed: all failed; skipped: a guard stopped it (see error); waiting: paused at a wait step.",
    }),
    error: z.string().nullable().openapi({
      description:
        "A code: NO_RULE_OWNER, RECORD_HIDDEN, RECORD_GONE, LOOP_DEPTH, RATE_LIMITED, RULE_OFF, FLOW_CHANGED, APP_OFF, INTERNAL_ERROR, or the first failing action's code.",
    }),
    actions: z.array(
      z.object({
        type: z.string(),
        status: z.enum(["applied", "unchanged", "failed"]),
        error: z.string().optional(),
      }),
    ),
    steps: z
      .array(
        z.object({
          node: z.string(),
          kind: z.enum(["action", "condition", "wait"]),
          type: z.string(),
          status: z.enum([
            "applied",
            "unchanged",
            "failed",
            "yes",
            "no",
            "waiting",
          ]),
          error: z.string().optional(),
        }),
      )
      .openapi({
        description:
          "Every step the run took, in order: actions with their result, conditions with yes or no, waits. Empty for runs from before steps were kept, and for skipped runs.",
      }),
    retryOf: z.string().nullable().openapi({
      description:
        "The failed run this one retried. That run may be deleted by now: runs are kept 30 days.",
    }),
    createdAt: responseTimestamp,
  })
  .openapi("WorkspaceRuleRun");

export const workspaceRuleRunListSchema = z
  .object({ runs: z.array(workspaceRuleRunSchema) })
  .openapi("WorkspaceRuleRunList");

export const deletedWorkspaceRuleSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedWorkspaceRule");

export const automationTemplateSchema = z
  .object({
    key: z.string(),
    appKey: z.string().nullable().openapi({
      description: "The app it needs; null when it needs none.",
    }),
    available: z.boolean().openapi({
      description: "Whether that app is on.",
    }),
    needs: z.array(z.enum(["people", "project"])).openapi({
      description: "What switching it on asks for.",
    }),
    trigger: workspaceTriggerSchema,
    ruleIds: z.array(z.string()).openapi({
      description: "The workspace's rules switched on from it.",
    }),
  })
  .openapi("AutomationTemplate");

export const automationTemplateListSchema = z
  .object({ templates: z.array(automationTemplateSchema) })
  .openapi("AutomationTemplateList");

export const workspaceRuleDestinationsSchema = z
  .object({
    chats: z
      .array(
        z.object({
          id: z.string(),
          type: z.enum(["slack", "discord", "mattermost", "telegram"]),
          projectId: z.string(),
          projectName: z.string(),
        }),
      )
      .openapi({
        description:
          "Active chat integrations of projects you can see; never their URL or token.",
      }),
    webhooks: z
      .array(
        z.object({
          id: z.string(),
          name: z.string().nullable(),
          host: z.string().openapi({ description: "The URL's host only." }),
          isActive: z.boolean(),
        }),
      )
      .openapi({ description: "Workspace webhooks; never their secret." }),
  })
  .openapi("WorkspaceRuleDestinations");

export const workspaceRuleTestRunSchema = z
  .object({
    record: z
      .object({
        type: z.string(),
        id: z.string(),
        number: z.string().nullable(),
        title: z.string(),
      })
      .nullable(),
    blocked: z
      .enum(["RECORD_NOT_FOUND", "APP_OFF", "TRIGGER_FILTER"])
      .nullable()
      .openapi({
        description:
          "Why the rule would not run for this record: not found (or not one you may open), its app is off, or the trigger's project filter leaves it out. Null when it would run.",
      }),
    steps: z
      .array(
        z.object({
          node: z.string(),
          kind: z.enum(["action", "condition", "wait"]),
          type: z.string(),
          status: z.enum(["would_run", "would_fail", "yes", "no", "waiting"]),
          error: z.string().optional().openapi({
            description:
              "The code a run would log, like NO_TASK, CHAT_OFF or COLUMN_NOT_FOUND.",
          }),
          preview: z.string().optional().openapi({
            description: "The action's text with the rule variables filled in.",
          }),
          minutes: z.number().int().optional(),
        }),
      )
      .openapi({
        description: "The steps in the order a run would take them.",
      }),
  })
  .openapi("WorkspaceRuleTestRun");

export const workspaceRuleVersionListSchema = z
  .object({
    versions: z.array(
      z.object({
        id: z.string(),
        version: z.number().int(),
        current: z.boolean().openapi({
          description: "The newest version: the rule as it is now.",
        }),
        name: z.string(),
        trigger: workspaceTriggerSchema.nullable(),
        actions: z.array(workspaceActionSchema),
        flow: workspaceFlowSchema.nullable(),
        restorable: z.boolean().openapi({
          description:
            "False for a version saved with triggers or actions rules no longer have.",
        }),
        savedBy: z
          .object({ id: z.string(), name: z.string().nullable() })
          .nullable(),
        createdAt: responseTimestamp,
      }),
    ),
  })
  .openapi("WorkspaceRuleVersionList");
