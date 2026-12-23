import { z } from "../openapi";
import { VALID_PRIORITIES } from "../task/validate-task-fields";

// The workspace rule language: one trigger from a
// module record, up to five actions. Plain data checked with Zod; the
// engine (engine.ts) runs it without a model. Project rules have their own
// language (automation-rule/vocabulary.ts) and are not affected.

const id = z.string().min(1).max(64);
const priority = z.enum(VALID_PRIORITIES);

export const WORKSPACE_TRIGGER_TYPES = [
  "quality_issue_created",
  "quality_issue_closed",
  "inspection_failed",
  "maintenance_order_created",
  "maintenance_request_created",
  "maintenance_order_down",
  "maintenance_order_completed",
  "item_method_activated",
  "change_request_released",
  "lot_expiring",
  "lot_held",
  "lot_rejected",
  "lot_recall_opened",
  "work_order_released",
  "work_order_completed",
  "work_order_cancelled",
  "work_order_late",
  "work_order_back_on_time",
  "sales_quote_sent",
  "sales_quote_accepted",
  "sales_quote_lost",
  "sales_quote_expired",
  "sales_order_confirmed",
  "sales_order_shipped",
  "sales_order_cancelled",
  "sales_order_late",
  "service_job_created",
  "service_job_completed",
  "service_estimate_approved",
  "service_estimate_declined",
  "service_return_authorized",
  "service_return_received",
  "service_return_closed",
  "skill_expiring",
  "time_week_submitted",
  "time_week_approved",
  "time_week_returned",
  "purchase_order_released",
  "purchase_order_confirmed",
  "purchase_order_received",
  "stock_document_posted",
  "stock_below_minimum",
  "inspection_lot_accepted",
  "inspection_lot_rejected",
  "sales_invoice_overdue",
  "supplier_bill_created",
  "supplier_bill_approved",
] as const;
export type WorkspaceTriggerType = (typeof WORKSPACE_TRIGGER_TYPES)[number];

const projectFilter = z.array(id).max(50).optional().openapi({
  description: "Only records of these projects. Empty or left out: any.",
});

export const workspaceTriggerSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("quality_issue_created"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("quality_issue_closed"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("inspection_failed"),
      projectIds: projectFilter,
      criticalOnly: z.boolean().optional().openapi({
        description: "Only when a critical item failed.",
      }),
    }),
    z.strictObject({ type: z.literal("maintenance_order_created") }),
    z.strictObject({ type: z.literal("maintenance_request_created") }),
    z.strictObject({ type: z.literal("maintenance_order_down") }),
    z.strictObject({ type: z.literal("maintenance_order_completed") }),
    z.strictObject({ type: z.literal("item_method_activated") }),
    z.strictObject({ type: z.literal("change_request_released") }),
    z.strictObject({ type: z.literal("lot_expiring") }),
    z.strictObject({ type: z.literal("lot_held") }),
    z.strictObject({ type: z.literal("lot_rejected") }),
    z.strictObject({ type: z.literal("lot_recall_opened") }),
    z.strictObject({
      type: z.literal("work_order_released"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("work_order_completed"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("work_order_cancelled"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("work_order_late"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("work_order_back_on_time"),
      projectIds: projectFilter,
    }),
    z.strictObject({ type: z.literal("sales_quote_sent") }),
    z.strictObject({ type: z.literal("sales_quote_accepted") }),
    z.strictObject({ type: z.literal("sales_quote_lost") }),
    z.strictObject({ type: z.literal("sales_quote_expired") }),
    z.strictObject({ type: z.literal("sales_order_confirmed") }),
    z.strictObject({ type: z.literal("sales_order_shipped") }),
    z.strictObject({ type: z.literal("sales_order_cancelled") }),
    z.strictObject({ type: z.literal("sales_order_late") }),
    z.strictObject({
      type: z.literal("service_job_created"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("service_job_completed"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("service_estimate_approved"),
      projectIds: projectFilter,
    }),
    z.strictObject({
      type: z.literal("service_estimate_declined"),
      projectIds: projectFilter,
    }),
    z.strictObject({ type: z.literal("service_return_authorized") }),
    z.strictObject({ type: z.literal("service_return_received") }),
    z.strictObject({ type: z.literal("service_return_closed") }),
    z.strictObject({ type: z.literal("skill_expiring") }),
    z.strictObject({ type: z.literal("time_week_submitted") }),
    z.strictObject({ type: z.literal("time_week_approved") }),
    z.strictObject({ type: z.literal("time_week_returned") }),
    z.strictObject({ type: z.literal("purchase_order_released") }),
    z.strictObject({ type: z.literal("purchase_order_confirmed") }),
    z.strictObject({ type: z.literal("purchase_order_received") }),
    z.strictObject({ type: z.literal("stock_document_posted") }),
    z.strictObject({ type: z.literal("stock_below_minimum") }),
    z.strictObject({ type: z.literal("inspection_lot_accepted") }),
    z.strictObject({ type: z.literal("inspection_lot_rejected") }),
    z.strictObject({ type: z.literal("sales_invoice_overdue") }),
    z.strictObject({ type: z.literal("supplier_bill_created") }),
    z.strictObject({ type: z.literal("supplier_bill_approved") }),
  ])
  .openapi("WorkspaceRuleTrigger", {
    description:
      "When the rule runs: an NCR is raised or closed (Quality), an inspection fails, a maintenance order is raised (by hand, by a plan or from the floor), a problem is reported from the floor, a maintenance order with impact down is raised or set to down, or one is completed (Maintenance), an item's method is activated or a change request is released (Items), a lot in stock expires soon, a lot is put on hold outside a recall or rejected, a recall is opened (Lots), a work order is released, completed or cancelled (Production), the plan says a work order will be late or on time again (Scheduling), a quote is sent, accepted (also in part), lost or expired, a sales order is confirmed, fully shipped, cancelled or late (Sales), a service job is made or completed, its estimate approved or declined, or a customer return is authorized, received (each time goods come in) or closed (Service), or a person's skill runs out soon, or a week of time is handed in, approved or sent back (People), a purchase order is released, confirmed by the supplier or fully received, or a supplier bill is entered or approved (Purchasing), a stock document is posted or an item falls below its minimum (Inventory), an inspection lot is accepted or rejected (Quality), or an invoice becomes overdue (Sales). Triggers name records only: never a cost, price or pay. A trigger of a module that is off never fires.",
  });
export type WorkspaceTrigger = z.infer<typeof workspaceTriggerSchema>;

/** The variables a rule's texts may use. */
export const WORKSPACE_TEMPLATE_VARIABLES = [
  "record.number",
  "record.title",
  "rule.name",
  "today",
] as const;

const template = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .openapi({
      description: `Text; may use ${WORKSPACE_TEMPLATE_VARIABLES.map((name) => `{{${name}}}`).join(", ")}.`,
    });

export const workspaceActionSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("create_task"),
      projectId: id.openapi({
        description:
          "A live project of the workspace. Whoever saves the rule must be able to create tasks there; every run checks it again.",
      }),
      title: template(200),
      description: template(5000).optional(),
      priority: priority.optional(),
      dueInDays: z.number().int().min(0).max(365).optional(),
      linkRecord: z.boolean().optional().openapi({
        description:
          "Link the new task to the record (default true), so it shows under the record's tasks.",
      }),
    }),
    z
      .strictObject({
        type: z.literal("notify"),
        userIds: z.array(id).max(20).optional(),
        workspaceRoles: z
          .array(z.string().trim().min(1).max(64))
          .max(10)
          .optional()
          .openapi({
            description:
              "Workspace role names: everyone with one of them, at most 50 people.",
          }),
        message: template(500).optional(),
      })
      .refine(
        (action) =>
          (action.userIds?.length ?? 0) + (action.workspaceRoles?.length ?? 0) >
          0,
        { message: "Name at least one person or role" },
      ),
    z.strictObject({
      type: z.literal("set_task_priority"),
      priority,
    }),
    z.strictObject({
      type: z.literal("set_task_due_date"),
      offsetDays: z.number().int().min(0).max(365).openapi({
        description:
          "Days after the day the rule runs, in the workspace's time zone.",
      }),
    }),
    z.strictObject({
      type: z.literal("assign_task"),
      userIds: z.array(id).min(1).max(10).openapi({
        description:
          "Members to add to the record's task; people who cannot see its project are left out.",
      }),
    }),
    z.strictObject({
      type: z.literal("post_to_chat"),
      integrationId: id.openapi({
        description:
          "An active Slack, Discord, Mattermost or Telegram integration of a project in the workspace. Whoever saves the rule must see that project.",
      }),
      message: template(500).optional().openapi({
        description:
          "The message; may use the rule variables. Default: the record's number and title and the rule's name.",
      }),
    }),
    z.strictObject({
      type: z.literal("send_webhook"),
      webhookId: id.openapi({
        description:
          "A workspace webhook (Settings → Webhooks). The delivery is signed with its secret, checked against private addresses, retried and logged like its other deliveries, under the event automation.rule_fired.",
      }),
      message: template(500).optional(),
    }),
    z.strictObject({
      type: z.literal("set_task_status"),
      columnName: z.string().trim().min(1).max(80).openapi({
        description:
          "The column of the record's task's project with this name (any case). Nothing happens when that project has none.",
      }),
    }),
  ])
  .openapi("WorkspaceRuleAction", {
    description:
      "create_task makes a task in a project; notify tells people who can see the record; post_to_chat posts a line to a connected chat; send_webhook sends the record's type, id, number and title (never amounts) to a workspace webhook; assign_task, set_task_priority, set_task_due_date and set_task_status change the record's own task (NCRs, maintenance orders and change requests have one; items, lots and recalls do not).",
  });
export type WorkspaceAction = z.infer<typeof workspaceActionSchema>;

// A list rule has at most 5 actions (schema.ts); a canvas rule stores its
// action steps here too (flow.ts), up to MAX_FLOW_ACTIONS.
export const workspaceRuleDefinitionSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  trigger: workspaceTriggerSchema,
  actions: z.array(workspaceActionSchema).min(1).max(20),
});
export type WorkspaceRuleDefinition = z.infer<
  typeof workspaceRuleDefinitionSchema
>;

/** Template variables a text uses that do not exist. */
export function unknownWorkspaceVariables(text: string): string[] {
  const known = new Set<string>(WORKSPACE_TEMPLATE_VARIABLES);
  const unknown = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
    const name = match[1] ?? "";
    if (!known.has(name)) unknown.add(name);
  }
  return [...unknown];
}

/** Fills {{variables}}; unknown ones stay as written. */
export function fillTemplate(
  text: string,
  values: Partial<
    Record<(typeof WORKSPACE_TEMPLATE_VARIABLES)[number], string>
  >,
): string {
  return text.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (whole, name: string) => {
    const value = values[name as keyof typeof values];
    return value === undefined ? whole : value;
  });
}
