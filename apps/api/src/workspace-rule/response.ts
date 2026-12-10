import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { workspaceActionSchema, workspaceTriggerSchema } from "./vocabulary";

const outcome = z.enum(["success", "partial", "failed", "skipped"]);

export const workspaceRuleSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    trigger: workspaceTriggerSchema,
    actions: z.array(workspaceActionSchema),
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
        "success: every action applied or had nothing to change; partial: some failed; failed: all failed; skipped: a guard stopped it (see error).",
    }),
    error: z.string().nullable().openapi({
      description:
        "A code: NO_RULE_OWNER, RECORD_HIDDEN, LOOP_DEPTH, RATE_LIMITED, INTERNAL_ERROR, or the first failing action's code.",
    }),
    actions: z.array(
      z.object({
        type: z.string(),
        status: z.enum(["applied", "unchanged", "failed"]),
        error: z.string().optional(),
      }),
    ),
    createdAt: responseTimestamp,
  })
  .openapi("WorkspaceRuleRun");

export const workspaceRuleRunListSchema = z
  .object({ runs: z.array(workspaceRuleRunSchema) })
  .openapi("WorkspaceRuleRunList");

export const deletedWorkspaceRuleSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedWorkspaceRule");
