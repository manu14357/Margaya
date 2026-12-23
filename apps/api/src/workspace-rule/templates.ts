import type { AppKey } from "@margaya/apps";
import { and, eq, isNotNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workspaceAutomationRuleTable } from "../database/schema";
import type { z } from "../openapi";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { createWorkspaceRule, type SaverKey } from "./controllers";
import type { WorkspaceFlow } from "./flow";
import type { switchOnTemplateBody } from "./schema";
import type { WorkspaceTrigger } from "./vocabulary";

// Ready-made automations ("workflow apps"): a short catalogue of
// rules people switch on with one or two answers. Switching one on makes a
// normal canvas rule through createWorkspaceRule, with every check a hand-
// made rule gets; from then on it is edited, turned off or deleted like any
// other. Names and descriptions are the web's (automation templates in
// i18n); the API holds only the shape.

type Answers = z.infer<typeof switchOnTemplateBody>;
type Need = "people" | "project";

type Template = {
  key: string;
  appKey: AppKey | null;
  needs: Need[];
  /** The rule's name when the caller sends none. */
  name: string;
  trigger: WorkspaceTrigger;
  flow: (answers: Required<Omit<Answers, "name">>) => WorkspaceFlow;
};

const notify = (id: string, userIds: string[], next: string | null = null) =>
  ({
    kind: "action",
    id,
    action: { type: "notify", userIds },
    next,
  }) as const;

export const AUTOMATION_TEMPLATES: readonly Template[] = [
  {
    key: "ncr_assign_lead",
    appKey: "quality",
    needs: ["people"],
    name: "When an NCR is opened, assign the quality lead",
    trigger: { type: "quality_issue_created" },
    flow: ({ userIds }) => ({
      start: "assign",
      nodes: [
        {
          kind: "action",
          id: "assign",
          action: { type: "assign_task", userIds },
          next: "tell",
        },
        notify("tell", userIds),
      ],
    }),
  },
  {
    key: "machine_down_urgent",
    appKey: "maintenance",
    needs: ["people"],
    name: "When a machine goes down, make the order urgent and tell maintenance",
    trigger: { type: "maintenance_order_down" },
    flow: ({ userIds }) => ({
      start: "urgent",
      nodes: [
        {
          kind: "action",
          id: "urgent",
          action: { type: "set_task_priority", priority: "urgent" },
          next: "tell",
        },
        notify("tell", userIds),
      ],
    }),
  },
  {
    key: "inspection_failed_fix",
    appKey: null,
    needs: ["project"],
    name: "When a critical inspection fails, plan a fix",
    trigger: { type: "inspection_failed", criticalOnly: true },
    flow: ({ projectId }) => ({
      start: "fix",
      nodes: [
        {
          kind: "action",
          id: "fix",
          action: {
            type: "create_task",
            projectId,
            title: "Fix: {{record.title}}",
            priority: "high",
            dueInDays: 1,
            linkRecord: true,
          },
          next: null,
        },
      ],
    }),
  },
  {
    key: "work_order_late_tell",
    appKey: "scheduling",
    needs: ["people"],
    name: "When a work order will be late, tell the planner",
    trigger: { type: "work_order_late" },
    flow: ({ userIds }) => ({
      start: "tell",
      nodes: [notify("tell", userIds)],
    }),
  },
  {
    key: "sales_order_late_tell",
    appKey: "sales",
    needs: ["people"],
    name: "When a sales order is late, tell sales",
    trigger: { type: "sales_order_late" },
    flow: ({ userIds }) => ({
      start: "tell",
      nodes: [notify("tell", userIds)],
    }),
  },
  {
    key: "quote_accepted_tell",
    appKey: "sales",
    needs: ["people"],
    name: "When a quote is accepted, tell sales",
    trigger: { type: "sales_quote_accepted" },
    flow: ({ userIds }) => ({
      start: "tell",
      nodes: [notify("tell", userIds)],
    }),
  },
  {
    key: "service_follow_up",
    appKey: "service",
    needs: ["project"],
    name: "Three days after a service job is done, plan a follow-up call",
    trigger: { type: "service_job_completed" },
    flow: ({ projectId }) => ({
      start: "wait",
      nodes: [
        { kind: "wait", id: "wait", minutes: 3 * 24 * 60, next: "call" },
        {
          kind: "action",
          id: "call",
          action: {
            type: "create_task",
            projectId,
            title: "Follow-up call: {{record.number}}",
            dueInDays: 2,
            linkRecord: true,
          },
          next: null,
        },
      ],
    }),
  },
  {
    key: "skill_expiring_tell",
    appKey: "people",
    needs: ["people"],
    name: "When a skill runs out soon, tell the training lead",
    trigger: { type: "skill_expiring" },
    flow: ({ userIds }) => ({
      start: "tell",
      nodes: [notify("tell", userIds)],
    }),
  },
];

export const AUTOMATION_TEMPLATE_KEYS = AUTOMATION_TEMPLATES.map(
  (template) => template.key,
);

/** The catalogue for one workspace: what each needs and is it on. */
export async function listAutomationTemplates(workspaceId: string) {
  const apps = new Set(await enabledWorkspaceApps(workspaceId));
  const rows = await db
    .select({
      id: workspaceAutomationRuleTable.id,
      templateKey: workspaceAutomationRuleTable.templateKey,
    })
    .from(workspaceAutomationRuleTable)
    .where(
      and(
        eq(workspaceAutomationRuleTable.workspaceId, workspaceId),
        isNotNull(workspaceAutomationRuleTable.templateKey),
      ),
    );
  return {
    templates: AUTOMATION_TEMPLATES.map((template) => ({
      key: template.key,
      appKey: template.appKey,
      available: template.appKey === null || apps.has(template.appKey),
      needs: template.needs,
      trigger: template.trigger,
      ruleIds: rows
        .filter((row) => row.templateKey === template.key)
        .map((row) => row.id),
    })),
  };
}

/** Switches a ready-made automation on: a new rule acting for the caller. */
export async function switchOnTemplate(input: {
  workspaceId: string;
  userId: string;
  templateKey: string;
  answers: Answers & { name?: string };
  key?: SaverKey;
}) {
  const template = AUTOMATION_TEMPLATES.find(
    (entry) => entry.key === input.templateKey,
  );
  if (!template) {
    throw new HTTPException(404, { message: "Automation template not found" });
  }
  if (template.appKey) {
    const apps = new Set(await enabledWorkspaceApps(input.workspaceId));
    if (!apps.has(template.appKey)) {
      throw new HTTPException(409, {
        message: "Turn on its app first",
      });
    }
  }
  const userIds = [...new Set(input.answers.userIds ?? [])];
  const projectId = input.answers.projectId ?? "";
  if (template.needs.includes("people") && userIds.length === 0) {
    throw new HTTPException(400, {
      message: "userIds: pick at least one person",
    });
  }
  if (template.needs.includes("project") && !projectId) {
    throw new HTTPException(400, { message: "projectId: pick a project" });
  }
  return createWorkspaceRule({
    workspaceId: input.workspaceId,
    userId: input.userId,
    key: input.key ?? null,
    templateKey: template.key,
    body: {
      name: input.answers.name?.trim() || template.name,
      enabled: true,
      trigger: template.trigger,
      flow: template.flow({ userIds, projectId }),
    },
  });
}
