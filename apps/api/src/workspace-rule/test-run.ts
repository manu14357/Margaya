import { and, eq, or, sql } from "drizzle-orm";
import { getAppRecordType } from "../app-record/registry";
import { loadColumns } from "../automation-rule/facts";
import db from "../database";
import {
  changeRequestTable,
  maintenanceOrderTable,
  qualityIssueTable,
  serviceJobTable,
  workOrderTable,
  workspaceTable,
} from "../database/schema";
import { resolveTimezone, todayInTimezone } from "../utils/zoned-date";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { checkFlowCondition } from "./conditions";
import { linearFlow, type WorkspaceFlow, walkFlow } from "./flow";
import { chatDestinations, webhookDestinations } from "./outbound";
import {
  type LoadedRecord,
  loadRecord,
  type RecordType,
  recordKind,
} from "./triggers";
import { canSeeRecord } from "./visibility";
import {
  fillTemplate,
  type WorkspaceAction,
  type WorkspaceTrigger,
  type WorkspaceTriggerType,
} from "./vocabulary";

// A dry run of a rule (saved or still in the editor) against one record the
// caller names: which conditions hold, which path it takes and what each
// action would do, with its texts filled in. Nothing is changed, sent or
// logged: actions are never called, only checked the way a run would fail
// (no own task, chat or webhook off, column missing). The record must be one
// the caller may open, or it is "not found", so a test never shows a record
// a person could not see.

/** The record type every trigger fires for. */
export const TRIGGER_RECORD_TYPES: Record<WorkspaceTriggerType, RecordType> = {
  quality_issue_created: "quality_issue",
  quality_issue_closed: "quality_issue",
  inspection_failed: "inspection_run",
  maintenance_order_created: "maintenance_order",
  maintenance_request_created: "maintenance_order",
  maintenance_order_down: "maintenance_order",
  maintenance_order_completed: "maintenance_order",
  item_method_activated: "item",
  change_request_released: "change_request",
  lot_expiring: "inventory_lot",
  lot_held: "inventory_lot",
  lot_rejected: "inventory_lot",
  lot_recall_opened: "lot_recall",
  work_order_released: "work_order",
  work_order_completed: "work_order",
  work_order_cancelled: "work_order",
  work_order_late: "work_order",
  work_order_back_on_time: "work_order",
  sales_quote_sent: "sales_quote",
  sales_quote_accepted: "sales_quote",
  sales_quote_lost: "sales_quote",
  sales_quote_expired: "sales_quote",
  sales_order_confirmed: "sales_order",
  sales_order_shipped: "sales_order",
  sales_order_cancelled: "sales_order",
  sales_order_late: "sales_order",
  service_job_created: "service_job",
  service_job_completed: "service_job",
  service_estimate_approved: "service_job",
  service_estimate_declined: "service_job",
  service_return_authorized: "service_return",
  service_return_received: "service_return",
  service_return_closed: "service_return",
  skill_expiring: "member_skill",
  time_week_submitted: "time_week",
  time_week_approved: "time_week",
  time_week_returned: "time_week",
  purchase_order_released: "purchase_order",
  purchase_order_confirmed: "purchase_order",
  purchase_order_received: "purchase_order",
  stock_document_posted: "inventory_document",
  stock_below_minimum: "item",
  inspection_lot_accepted: "inspection_lot",
  inspection_lot_rejected: "inspection_lot",
  sales_invoice_overdue: "sales_invoice",
  supplier_bill_created: "supplier_bill",
  supplier_bill_approved: "supplier_bill",
};

export type TestStep = {
  node: string;
  kind: "action" | "condition" | "wait";
  type: string;
  status: "would_run" | "would_fail" | "yes" | "no" | "waiting";
  error?: string;
  /** The action's text as it would read, rule variables filled in. */
  preview?: string;
  /** For a wait: the minutes the run would pause before the next step. */
  minutes?: number;
};

export type TestRunResult = {
  record: {
    type: RecordType;
    id: string;
    number: string | null;
    title: string;
  } | null;
  /** Why the rule would not run for this record; null when it would. */
  blocked: null | "RECORD_NOT_FOUND" | "APP_OFF" | "TRIGGER_FILTER";
  steps: TestStep[];
};

// The record types whose own task lives on the record row (the event names
// it on a real run; a test reads it from the row).
const OWN_TASK_TABLES = {
  quality_issue: qualityIssueTable,
  maintenance_order: maintenanceOrderTable,
  work_order: workOrderTable,
  service_job: serviceJobTable,
} as const;

async function ownTaskId(
  workspaceId: string,
  recordType: RecordType,
  recordId: string,
): Promise<string | null> {
  if (!(recordType in OWN_TASK_TABLES)) return null;
  const table = OWN_TASK_TABLES[recordType as keyof typeof OWN_TASK_TABLES];
  const [row] = await db
    .select({ taskId: table.taskId })
    .from(table)
    .where(and(eq(table.id, recordId), eq(table.workspaceId, workspaceId)))
    .limit(1);
  return row?.taskId ?? null;
}

/** The id of the record named by its number, or by its id. */
async function findRecordId(
  workspaceId: string,
  recordType: RecordType,
  text: string,
): Promise<string | null> {
  const registered = getAppRecordType(recordType);
  if (registered) {
    const [byNumber] =
      (await registered.findByNumber?.(workspaceId, text)) ?? [];
    if (byNumber) return byNumber;
    return (await registered.load(workspaceId, [text])).has(text) ? text : null;
  }
  if (recordType === "change_request") {
    const [row] = await db
      .select({ id: changeRequestTable.id })
      .from(changeRequestTable)
      .where(
        and(
          eq(changeRequestTable.workspaceId, workspaceId),
          or(
            eq(changeRequestTable.id, text),
            sql`lower(${changeRequestTable.number}) = lower(${text})`,
          ),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }
  // Inspection runs have no number; a test names them by id.
  return text;
}

function triggerLetsThrough(trigger: WorkspaceTrigger, record: LoadedRecord) {
  if ("projectIds" in trigger && trigger.projectIds?.length) {
    return record.projectIds.some((projectId) =>
      trigger.projectIds?.includes(projectId),
    );
  }
  return true;
}

type Checks = {
  record: LoadedRecord;
  ruleName: string;
  timezone: string;
  now: Date;
  chats: Promise<Awaited<ReturnType<typeof chatDestinations>>>;
  webhooks: Promise<Awaited<ReturnType<typeof webhookDestinations>>>;
};

/** What one action would do, without doing it. */
async function previewAction(
  action: WorkspaceAction,
  checks: Checks,
): Promise<Pick<TestStep, "status" | "error" | "preview">> {
  const { record } = checks;
  const fill = (text: string) =>
    fillTemplate(text, {
      "record.number": record.number ?? "",
      "record.title": record.title,
      "rule.name": checks.ruleName,
      today: todayInTimezone(checks.timezone, checks.now),
    });
  const fail = (error: string) => ({ status: "would_fail" as const, error });
  switch (action.type) {
    case "create_task":
      return { status: "would_run", preview: fill(action.title) };
    case "notify":
      return {
        status: "would_run",
        ...(action.message ? { preview: fill(action.message) } : {}),
      };
    case "post_to_chat": {
      const chat = (await checks.chats).find(
        (entry) => entry.id === action.integrationId,
      );
      if (!chat) return fail("CHAT_OFF");
      const label = [record.number, record.title].filter(Boolean).join(" ");
      return {
        status: "would_run",
        preview: action.message
          ? fill(action.message)
          : `${label} (${checks.ruleName})`,
      };
    }
    case "send_webhook": {
      const hook = (await checks.webhooks).find(
        (entry) => entry.id === action.webhookId,
      );
      if (!hook) return fail("WEBHOOK_NOT_FOUND");
      if (!hook.isActive) return fail("WEBHOOK_OFF");
      return {
        status: "would_run",
        ...(action.message ? { preview: fill(action.message) } : {}),
      };
    }
    case "set_task_status": {
      if (!record.task) return fail("NO_TASK");
      const wanted = action.columnName.trim().toLowerCase();
      const column = (await loadColumns(record.task.projectId)).find(
        (entry) => entry.name.trim().toLowerCase() === wanted,
      );
      if (!column || column.group === "triage") return fail("COLUMN_NOT_FOUND");
      return { status: "would_run" };
    }
    case "assign_task":
    case "set_task_priority":
    case "set_task_due_date":
      return record.task ? { status: "would_run" } : fail("NO_TASK");
  }
}

export async function testWorkspaceRule(input: {
  workspaceId: string;
  userId: string;
  name: string;
  trigger: WorkspaceTrigger;
  actions: readonly WorkspaceAction[];
  flow: WorkspaceFlow | null;
  record: string;
  /** The request's own rights: an API key can hold less than its person. */
  can: (permissions: Record<string, string[]>) => Promise<boolean>;
  now?: Date;
}): Promise<TestRunResult> {
  const { workspaceId, userId, trigger } = input;
  const now = input.now ?? new Date();
  const recordType = TRIGGER_RECORD_TYPES[trigger.type];
  const notFound: TestRunResult = {
    record: null,
    blocked: "RECORD_NOT_FOUND",
    steps: [],
  };

  if (!(await input.can(recordKind(recordType).read))) return notFound;
  const recordId = await findRecordId(workspaceId, recordType, input.record);
  if (!recordId) return notFound;
  const record = await loadRecord({
    type: trigger.type,
    workspaceId,
    recordType,
    recordId,
    projectId: null,
    taskId: await ownTaskId(workspaceId, recordType, recordId),
  });
  if (!record || !(await canSeeRecord(userId, record))) return notFound;

  const shown = {
    type: recordType,
    id: recordId,
    number: record.number,
    title: record.title,
  };
  const { appKey } = recordKind(recordType);
  if (appKey && !(await isWorkspaceAppEnabled(workspaceId, appKey))) {
    return { record: shown, blocked: "APP_OFF", steps: [] };
  }
  if (!triggerLetsThrough(trigger, record)) {
    return { record: shown, blocked: "TRIGGER_FILTER", steps: [] };
  }

  const [workspace] = await db
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const timezone = resolveTimezone(workspace?.timezone ?? null);
  const checks: Checks = {
    record,
    ruleName: input.name,
    timezone,
    now,
    chats: chatDestinations(workspaceId),
    webhooks: webhookDestinations(workspaceId),
  };

  // Walks the whole tree as a run would, a wait included: a test shows the
  // steps after it too, as they would run once the wait is over.
  const flow = input.flow ?? linearFlow(input.actions);
  const previews = new Map<string, TestStep>();
  const steps: TestStep[] = [];
  let from: string | null = flow.start;
  for (let guard = 0; from && guard < 10; guard += 1) {
    const walked = await walkFlow(flow, from, {
      runAction: async (action) => {
        const preview = await previewAction(action, checks);
        previews.set(JSON.stringify(action), { ...preview } as TestStep);
        return preview.status === "would_fail"
          ? { status: "failed", error: preview.error }
          : { status: "applied" };
      },
      checkCondition: (condition) =>
        checkFlowCondition(condition, record, timezone, now),
    });
    for (const step of walked.steps) {
      if (step.kind === "action") {
        const node = flow.nodes.find((entry) => entry.id === step.node);
        const action = node?.kind === "action" ? node.action : null;
        const preview = action ? previews.get(JSON.stringify(action)) : null;
        steps.push({
          node: step.node,
          kind: "action",
          type: step.type,
          status: preview?.status ?? "would_run",
          ...(preview?.error ? { error: preview.error } : {}),
          ...(preview?.preview ? { preview: preview.preview } : {}),
        });
      } else if (step.kind === "condition") {
        steps.push({
          node: step.node,
          kind: "condition",
          type: step.type,
          status: step.status === "yes" ? "yes" : "no",
          ...(step.error ? { error: step.error } : {}),
        });
      } else {
        steps.push({
          node: step.node,
          kind: "wait",
          type: "wait",
          status: "waiting",
          minutes: walked.wait?.minutes,
        });
      }
    }
    from = walked.wait?.nodeId ?? null;
  }
  return { record: shown, blocked: null, steps };
}
