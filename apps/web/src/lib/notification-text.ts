import { formatDateMedium, formatDateTime } from "@/lib/format";
import { getPriorityLabel, getStatusLabel } from "@/lib/i18n/domain";
import { stripModelTokens } from "@/lib/model-tokens";
import { formatCalendarDate } from "@/lib/recurrence";

// Display text of notifications: the dropdown's title and content lines,
// and the inbox rows' "{actor} {verb}" line. Generated notifications carry
// no text; it is rendered here from `type` and `eventData`.

export type TranslateFn = (
  key: string,
  options?: Record<string, unknown>,
) => string;

export type NotificationTextSource = {
  type: string;
  title: string | null;
  content: string | null;
  eventData: unknown;
  actor?: { name: string } | null;
};

/** Types caused by a person; every other type reads as a system message. */
const ACTOR_TYPES = new Set([
  "task_created",
  "task_assignee_changed",
  "task_status_changed",
  "task_comment",
  "task_mention",
  "time_entry_created",
  "time_entry_changed",
  "time_entry_deleted",
  "task_updated",
  "intake_accepted",
  "intake_declined",
  "intake_duplicate",
  "page_mention",
  "page_comment",
  "page_updated",
  "whiteboard_mention",
  "whiteboard_comment",
  "ai_approval_requested",
  "ai_agent_reply",
  "project_update_posted",
  "project_update_comment",
  "task_approval_requested",
  "task_approval_resolved",
  "operation_assigned",
]);

/** Notifications about a page; they open the page. */
const PAGE_TYPES = new Set(["page_mention", "page_comment", "page_updated"]);

const TITLE_KEYS: Record<string, string> = {
  task_created: "notifications:events.task_created.title",
  workspace_created: "notifications:events.workspace_created.title",
  task_status_changed: "notifications:events.task_status_changed.title",
  task_assignee_changed: "notifications:events.task_assignee_changed.title",
  time_entry_created: "notifications:events.time_entry_created.title",
  time_entry_changed: "notifications:events.time_entry_changed.title",
  time_entry_deleted: "notifications:events.time_entry_deleted.title",
  task_mention: "notifications:events.task_mention.title",
  task_comment: "notifications:events.task_comment.title",
  due_date_reminder: "notifications:events.due_date_reminder.title",
  task_overdue: "notifications:events.task_overdue.title",
  task_updated: "notifications:events.task_updated.title",
  intake_accepted: "notifications:events.intake_accepted.title",
  intake_declined: "notifications:events.intake_declined.title",
  intake_duplicate: "notifications:events.intake_duplicate.title",
  page_mention: "notifications:events.page_mention.title",
  page_comment: "notifications:events.page_comment.title",
  page_updated: "notifications:events.page_updated.title",
  whiteboard_mention: "notifications:events.whiteboard_mention.title",
  whiteboard_comment: "notifications:events.whiteboard_comment.title",
  project_update_posted: "projectUpdates:notifications.posted.title",
  project_update_comment: "projectUpdates:notifications.comment.title",
  project_update_reminder: "projectUpdates:notifications.reminder.title",
  cycle_rollover: "notifications:events.cycle_rollover.title",
  flow_anomaly: "notifications:events.flow_anomaly.title",
  automation_notice: "notifications:events.automation_notice.title",
  ai_approval_requested: "ai:agents.inbox.title",
  ai_agent_reply: "ai:agents.reply.title",
  ai_budget_warning: "ai:budget.notice.title",
  task_approval_requested: "notifications:events.task_approval_requested.title",
  gauge_due: "notifications:events.gauge_due.title",
  gauge_failed: "notifications:events.gauge_failed.title",
  maintenance_order_created:
    "notifications:events.maintenance_order_created.title",
  work_order_completed: "notifications:events.work_order_completed.title",
  tool_overdue: "notifications:events.tool_overdue.title",
  tool_life_due: "notifications:events.tool_life_due.title",
  document_to_read: "notifications:events.document_to_read.title",
  risk_review_due: "notifications:events.risk_review_due.title",
  scar_answered: "notifications:events.scar_answered.title",
  supplier_quote_submitted:
    "notifications:events.supplier_quote_submitted.title",
  supplier_quote_declined: "notifications:events.supplier_quote_declined.title",
  purchase_order_confirmed:
    "notifications:events.purchase_order_confirmed.title",
  purchase_order_late: "notifications:events.purchase_order_late.title",
  stock_adjustment_not_posted: "inventory:documents.notice.notPostedTitle",
  supplier_approval_requested:
    "notifications:events.supplier_approval_requested.title",
  operation_assigned: "notifications:events.operation_assigned.title",
  sales_quote_answered: "sales:quotes.notice.answeredTitle",
  sales_quote_expired: "sales:quotes.notice.expiredTitle",
  sales_order_late: "sales:orders.notice.lateTitle",
  sales_invoice_overdue: "sales:invoices.notice.overdueTitle",
  service_job_assigned: "service:jobs.notice.assignedTitle",
  service_estimate_answered: "service:jobs.notice.answeredTitle",
  service_contract_renewal: "service:contracts.notice.renewalTitle",
  lots_expiring: "lots:list.notice.title",
  skills_expiring: "people:skills.notice.title",
  work_orders_late: "scheduling:settings.notice.lateTitle",
  work_orders_back_on_time: "scheduling:settings.notice.onTimeTitle",
  time_week_submitted: "people:weeks.notice.submittedTitle",
  time_week_approved: "people:weeks.notice.approvedTitle",
  time_week_returned: "people:weeks.notice.returnedTitle",
  time_week_reminder: "people:weeks.notice.reminderTitle",
  time_week_waiting: "people:weeks.notice.waitingTitle",
  attendance_forgotten: "people:attendance.notice.title",
  suggestion_received: "people:suggestions.notice.receivedTitle",
  suggestion_answered: "people:suggestions.notice.answeredTitle",
  training_assigned: "training:notice.assignedTitle",
  training_due_soon: "training:notice.dueSoonTitle",
  training_overdue: "training:notice.overdueTitle",
};

/** Approval record outcomes, for the requester's notification. */
const APPROVAL_OUTCOME_KEYS: Record<
  string,
  { title: string; content: string; verb: string }
> = {
  approved: {
    title: "notifications:events.task_approval_resolved.titleApproved",
    content: "notifications:events.task_approval_resolved.contentApproved",
    verb: "notifications:inbox.verbs.task_approval_approved",
  },
  rejected: {
    title: "notifications:events.task_approval_resolved.titleRejected",
    content: "notifications:events.task_approval_resolved.contentRejected",
    verb: "notifications:inbox.verbs.task_approval_rejected",
  },
  changes_requested: {
    title: "notifications:events.task_approval_resolved.titleChangesRequested",
    content:
      "notifications:events.task_approval_resolved.contentChangesRequested",
    verb: "notifications:inbox.verbs.task_approval_changes_requested",
  },
};

function approvalOutcomeKeys(
  type: string,
  eventData: Record<string, unknown> | null,
) {
  if (type !== "task_approval_resolved") return undefined;
  const outcome = stringField(eventData, "outcome");
  return outcome && Object.hasOwn(APPROVAL_OUTCOME_KEYS, outcome)
    ? APPROVAL_OUTCOME_KEYS[outcome]
    : undefined;
}

const CONTENT_KEYS: Record<string, string> = {
  project_update_reminder: "projectUpdates:notifications.reminder.content",
  page_mention: "notifications:events.page_mention.content",
  page_comment: "notifications:events.page_comment.content",
  page_updated: "notifications:events.page_updated.content",
  whiteboard_mention: "notifications:events.whiteboard_mention.content",
  whiteboard_comment: "notifications:events.whiteboard_comment.content",
  task_created: "notifications:events.task_created.content",
  workspace_created: "notifications:events.workspace_created.content",
  task_assignee_changed: "notifications:events.task_assignee_changed.content",
  task_comment: "notifications:events.task_comment.content",
  task_overdue: "notifications:events.task_overdue.content",
  gauge_due: "notifications:events.gauge_due.content",
  gauge_failed: "notifications:events.gauge_failed.content",
  maintenance_order_created:
    "notifications:events.maintenance_order_created.content",
  work_order_completed: "notifications:events.work_order_completed.content",
  tool_overdue: "notifications:events.tool_overdue.content",
  document_to_read: "notifications:events.document_to_read.content",
  risk_review_due: "notifications:events.risk_review_due.content",
  scar_answered: "notifications:events.scar_answered.content",
  supplier_quote_submitted:
    "notifications:events.supplier_quote_submitted.content",
  supplier_quote_declined:
    "notifications:events.supplier_quote_declined.content",
  purchase_order_confirmed:
    "notifications:events.purchase_order_confirmed.content",
  purchase_order_late: "notifications:events.purchase_order_late.content",
  stock_adjustment_not_posted: "inventory:documents.notice.notPostedContent",
  supplier_approval_requested:
    "notifications:events.supplier_approval_requested.content",
  operation_assigned: "notifications:events.operation_assigned.content",
  sales_quote_expired: "sales:quotes.notice.expiredContent",
  sales_order_late: "sales:orders.notice.lateContent",
  sales_invoice_overdue: "sales:invoices.notice.overdueContent",
  time_week_waiting: "people:weeks.notice.waiting",
  work_orders_back_on_time: "scheduling:settings.notice.onTimeContent",
};

const VERB_KEYS: Record<string, string> = {
  gauge_due: "notifications:inbox.verbs.gauge_due",
  gauge_failed: "notifications:inbox.verbs.gauge_failed",
  maintenance_order_created:
    "notifications:inbox.verbs.maintenance_order_created",
  work_order_completed: "notifications:inbox.verbs.work_order_completed",
  tool_overdue: "notifications:inbox.verbs.tool_overdue",
  tool_life_due: "notifications:inbox.verbs.tool_life_due",
  document_to_read: "notifications:inbox.verbs.document_to_read",
  risk_review_due: "notifications:inbox.verbs.risk_review_due",
  scar_answered: "notifications:inbox.verbs.scar_answered",
  supplier_quote_submitted:
    "notifications:inbox.verbs.supplier_quote_submitted",
  supplier_quote_declined: "notifications:inbox.verbs.supplier_quote_declined",
  purchase_order_confirmed:
    "notifications:inbox.verbs.purchase_order_confirmed",
  purchase_order_late: "notifications:inbox.verbs.purchase_order_late",
  stock_adjustment_not_posted: "inventory:documents.notice.notPostedVerb",
  supplier_approval_requested:
    "notifications:inbox.verbs.supplier_approval_requested",
  operation_assigned: "notifications:inbox.verbs.operation_assigned",
  sales_quote_answered: "sales:quotes.notice.answeredVerb",
  sales_quote_expired: "sales:quotes.notice.expiredVerb",
  sales_order_late: "sales:orders.notice.lateVerb",
  sales_invoice_overdue: "sales:invoices.notice.overdueVerb",
  service_job_assigned: "service:jobs.notice.assignedVerb",
  service_estimate_answered: "service:jobs.notice.answeredVerb",
  service_contract_renewal: "service:contracts.notice.renewalVerb",
  lots_expiring: "lots:list.notice.verb",
  skills_expiring: "people:skills.notice.verb",
  suggestion_received: "people:suggestions.notice.receivedVerb",
  suggestion_answered: "people:suggestions.notice.answeredVerb",
  work_orders_late: "scheduling:settings.notice.lateVerb",
  work_orders_back_on_time: "scheduling:settings.notice.onTimeVerb",
  task_created: "notifications:inbox.verbs.task_created",
  task_assignee_changed: "notifications:inbox.verbs.task_assignee_changed",
  task_comment: "notifications:inbox.verbs.task_comment",
  time_entry_created: "notifications:inbox.verbs.time_entry_created",
  time_entry_changed: "notifications:inbox.verbs.time_entry_changed",
  time_entry_deleted: "notifications:inbox.verbs.time_entry_deleted",
  task_overdue: "notifications:inbox.verbs.task_overdue",
  intake_accepted: "notifications:inbox.verbs.intake_accepted",
  intake_declined: "notifications:inbox.verbs.intake_declined",
  intake_duplicate: "notifications:inbox.verbs.intake_duplicate",
  ai_approval_requested: "ai:agents.inbox.verb",
  ai_agent_reply: "ai:agents.reply.verb",
  task_approval_requested: "notifications:inbox.verbs.task_approval_requested",
};

export function getEventDataRecord(
  eventData: unknown,
): Record<string, unknown> | null {
  if (!eventData || typeof eventData !== "object" || Array.isArray(eventData)) {
    return null;
  }

  return eventData as Record<string, unknown>;
}

function stringField(
  eventData: Record<string, unknown> | null,
  key: string,
): string | null {
  const value = eventData?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function getReminderLeadTime(
  eventData: Record<string, unknown>,
  t: TranslateFn,
) {
  const minutes = Number(eventData.leadTimeMinutes ?? 1440);
  if (minutes % 1440 === 0) {
    return t("notifications:reminderLeadTime.days", {
      count: minutes / 1440,
    });
  }
  if (minutes % 60 === 0) {
    return t("notifications:reminderLeadTime.hours", {
      count: minutes / 60,
    });
  }
  return t("notifications:reminderLeadTime.minutes", { count: minutes });
}

function formatDueDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateMedium(date);
}

/** An agent paused its run to ask the person something. */
function isAgentQuestion(
  type: string,
  eventData: Record<string, unknown> | null,
): boolean {
  return type === "ai_agent_reply" && eventData?.needsInput === true;
}

/** A comment notification about a reply in a thread. */
function isCommentReply(
  type: string,
  eventData: Record<string, unknown> | null,
): boolean {
  return (
    type === "task_comment" &&
    stringField(eventData, "parentCommentId") !== null
  );
}

/** The person's own forgotten clock-out, not that of somebody they manage. */
function isOwnForgotten(
  type: string,
  eventData: Record<string, unknown> | null,
): boolean {
  return type === "attendance_forgotten" && eventData?.own === true;
}

export function getNotificationTitle(
  notification: NotificationTextSource,
  t: TranslateFn,
) {
  const eventData = getEventDataRecord(notification.eventData);
  const key = isAgentQuestion(notification.type, eventData)
    ? "ai:agents.needsInput.notificationTitle"
    : isCommentReply(notification.type, eventData)
      ? "notifications:events.task_comment.titleReply"
      : isOwnForgotten(notification.type, eventData)
        ? "people:attendance.notice.ownTitle"
        : (approvalOutcomeKeys(notification.type, eventData)?.title ??
          TITLE_KEYS[notification.type]);
  if (eventData && key) {
    return t(key, {
      ...eventData,
      defaultValue: notification.title ?? notification.type,
    });
  }

  return notification.title ?? notification.type;
}

function getTaskUpdatedContent(
  eventData: Record<string, unknown>,
  fallback: string,
  t: TranslateFn,
) {
  const field = eventData.field;
  const oldValue = stringField(eventData, "oldValue");
  const newValue = stringField(eventData, "newValue");
  switch (field) {
    case "priority":
      return t("notifications:events.task_updated.priority", {
        ...eventData,
        oldValue: getPriorityLabel(oldValue ?? "no-priority"),
        newValue: getPriorityLabel(newValue ?? "no-priority"),
        defaultValue: fallback,
      });
    case "dueDate":
      return newValue
        ? t("notifications:events.task_updated.dueDate", {
            ...eventData,
            newValue: formatDueDate(newValue),
            defaultValue: fallback,
          })
        : t("notifications:events.task_updated.dueDateCleared", {
            ...eventData,
            defaultValue: fallback,
          });
    case "title":
      return t("notifications:events.task_updated.title_change", {
        ...eventData,
        defaultValue: fallback,
      });
    default:
      return fallback;
  }
}

export function getNotificationContent(
  notification: NotificationTextSource,
  t: TranslateFn,
) {
  // Answers stored before the API stripped a model's control tokens.
  const fallback = stripModelTokens(notification.content ?? "");
  const eventData = getEventDataRecord(notification.eventData);
  if (!eventData) return fallback;

  const options = { ...eventData, defaultValue: fallback };
  if (isCommentReply(notification.type, eventData)) {
    return t("notifications:events.task_comment.contentReply", options);
  }
  const contentKey = CONTENT_KEYS[notification.type];
  if (contentKey) return t(contentKey, options);
  switch (notification.type) {
    case "tool_life_due": {
      const used = Number(eventData.used);
      const limit = Number(eventData.limit);
      return used >= limit
        ? t("notifications:events.tool_life_due.spent", options)
        : t("notifications:events.tool_life_due.content", {
            ...options,
            left: limit - used,
          });
    }
    case "sales_quote_answered":
      return quoteAnswerContent(eventData, options, t);
    case "service_job_assigned":
      return t("service:jobs.notice.assignedContent", {
        ...options,
        day: formatCalendarDate(stringField(eventData, "day") ?? ""),
      });
    case "service_estimate_answered":
      return eventData.answer === "approved"
        ? t("service:jobs.notice.approved", options)
        : t("service:jobs.notice.declined", options);
    case "service_contract_renewal":
      return t("service:contracts.notice.renewalContent", {
        ...options,
        endsOn: formatCalendarDate(stringField(eventData, "endsOn") ?? ""),
      });
    case "skills_expiring":
      return t("people:skills.notice.content", {
        ...options,
        day: formatCalendarDate(stringField(eventData, "expiresOn") ?? ""),
      });
    case "lots_expiring":
      return t("lots:list.notice.content", {
        ...options,
        day: formatCalendarDate(stringField(eventData, "expiresOn") ?? ""),
      });
    case "work_orders_late":
      return t("scheduling:settings.notice.lateContent", {
        ...options,
        day: formatCalendarDate(stringField(eventData, "dueDate") ?? ""),
      });
    case "time_week_submitted":
    case "time_week_approved":
    case "time_week_returned":
    case "time_week_reminder":
      return t(TIME_WEEK_CONTENT_KEYS[notification.type], {
        ...options,
        day: formatCalendarDate(stringField(eventData, "weekStart") ?? ""),
      });
    case "suggestion_answered":
      return eventData.outcome === "task"
        ? t("people:suggestions.notice.becameTask", options)
        : eventData.outcome === "closed"
          ? t("people:suggestions.notice.closed", options)
          : t("people:suggestions.notice.answered", options);
    case "training_assigned":
    case "training_due_soon":
    case "training_overdue": {
      const dueOn = stringField(eventData, "dueOn");
      return dueOn
        ? t("training:notice.due", {
            ...options,
            day: formatCalendarDate(dueOn),
          })
        : t("training:notice.noDue", options);
    }
    case "attendance_forgotten":
      return isOwnForgotten(notification.type, eventData)
        ? t("people:attendance.notice.ownContent", options)
        : t("people:attendance.notice.content", options);
    case "task_approval_requested":
      return stringField(eventData, "reason")
        ? t(
            "notifications:events.task_approval_requested.contentWithReason",
            options,
          )
        : t("notifications:events.task_approval_requested.content", options);
    case "task_approval_resolved": {
      const keys = approvalOutcomeKeys(notification.type, eventData);
      return keys ? t(keys.content, options) : fallback;
    }
    case "task_status_changed":
      return t("notifications:events.task_status_changed.content", {
        ...options,
        oldStatus: getStatusLabel(String(eventData.oldStatus ?? "")),
        newStatus: getStatusLabel(String(eventData.newStatus ?? "")),
      });
    case "time_entry_changed":
    case "time_entry_deleted": {
      const time = (key: string) => {
        const at = stringField(eventData, key);
        return at ? formatDateTime(at) : "";
      };
      const times = {
        ...options,
        from: time("from"),
        newFrom: time("newFrom"),
        newTo: time("newTo"),
      };
      if (notification.type === "time_entry_deleted") {
        return t("notifications:events.time_entry_deleted.content", times);
      }
      return times.newTo
        ? t("notifications:events.time_entry_changed.content", times)
        : t("notifications:events.time_entry_changed.contentRunning", times);
    }
    case "time_entry_created":
      return eventData.taskTitle
        ? t("notifications:events.time_entry_created.contentWithTask", options)
        : t(
            "notifications:events.time_entry_created.contentWithoutTask",
            options,
          );
    case "task_mention":
      return eventData.source === "comment"
        ? t("notifications:events.task_mention.contentComment", options)
        : t("notifications:events.task_mention.content", options);
    case "due_date_reminder":
      return t("notifications:events.due_date_reminder.content", {
        ...options,
        leadTime: getReminderLeadTime(eventData, t),
      });
    case "task_updated":
      return getTaskUpdatedContent(eventData, fallback, t);
    case "intake_accepted":
    case "intake_declined":
    case "intake_duplicate":
      return getIntakeContent(notification.type, eventData, fallback, t);
    case "cycle_rollover":
      return eventData.outcome === "no_next_cycle"
        ? t("notifications:events.cycle_rollover.contentNoNext", options)
        : t("notifications:events.cycle_rollover.content", options);
    case "flow_anomaly":
      return getFlowAnomalyContent(eventData, fallback, t);
    case "ai_budget_warning":
      return t("ai:budget.notice.content", {
        percent: eventData.usedPercent,
        defaultValue: fallback,
      });
    case "automation_notice":
      // The rule's own message, written by whoever set the rule up.
      return typeof eventData.message === "string" && eventData.message
        ? eventData.message
        : t("notifications:events.automation_notice.content", options);
    default:
      return fallback;
  }
}

const TIME_WEEK_CONTENT_KEYS = {
  time_week_submitted: "people:weeks.notice.submitted",
  time_week_approved: "people:weeks.notice.approved",
  time_week_returned: "people:weeks.notice.returned",
  time_week_reminder: "people:weeks.notice.reminder",
} as const;

/** What the customer said to a quote. */
function quoteAnswerContent(
  eventData: Record<string, unknown>,
  options: Record<string, unknown>,
  t: TranslateFn,
) {
  switch (eventData.answer) {
    case "accepted":
      return t("sales:quotes.notice.accepted", options);
    case "partly_accepted":
      return t("sales:quotes.notice.partlyAccepted", options);
    default:
      return t("sales:quotes.notice.declined", options);
  }
}

const FLOW_ANOMALY_KEYS: Record<string, string> = {
  throughput_low: "notifications:events.flow_anomaly.throughput_low",
  wip_high: "notifications:events.flow_anomaly.wip_high",
  cycle_time_high: "notifications:events.flow_anomaly.cycle_time_high",
};

/** "Throughput fell to 2 tasks this week (usually about 14)", and kin. */
function getFlowAnomalyContent(
  eventData: Record<string, unknown>,
  fallback: string,
  t: TranslateFn,
) {
  const key =
    FLOW_ANOMALY_KEYS[
      `${String(eventData.metric)}_${String(eventData.direction)}`
    ];
  if (!key) return fallback;
  return t(key, {
    value: eventData.value,
    baseline: eventData.baselineMedian,
    defaultValue: fallback,
  });
}

/** Project status update notifications open the project's Updates. */
const PROJECT_UPDATE_TYPES = new Set([
  "project_update_posted",
  "project_update_comment",
  "project_update_reminder",
]);

export function getProjectUpdateTarget(
  notification: NotificationTextSource,
): { projectId: string } | null {
  if (!PROJECT_UPDATE_TYPES.has(notification.type)) return null;
  const projectId = stringField(
    getEventDataRecord(notification.eventData),
    "projectId",
  );
  return projectId ? { projectId } : null;
}

/** A flow alert opens the project's Delivery analytics. */
export function getFlowAnomalyTarget(
  notification: NotificationTextSource,
): { projectId: string } | null {
  if (notification.type !== "flow_anomaly") return null;
  const projectId = stringField(
    getEventDataRecord(notification.eventData),
    "projectId",
  );
  return projectId ? { projectId } : null;
}

/** A calibration notice opens its gauge. */
export function getGaugeNotificationTarget(
  notification: NotificationTextSource,
): { gaugeId: string } | null {
  if (notification.type !== "gauge_due" && notification.type !== "gauge_failed")
    return null;
  const gaugeId = stringField(
    getEventDataRecord(notification.eventData),
    "registerItemId",
  );
  return gaugeId ? { gaugeId } : null;
}

/**
 * Quality II notices open their record: a document to read, a risk due for
 * review, or a SCAR the supplier answered.
 */
export function getQualityRecordTarget(
  notification: NotificationTextSource,
):
  | { kind: "document"; id: string }
  | { kind: "risk"; id: string }
  | { kind: "scar"; id: string }
  | null {
  const data = getEventDataRecord(notification.eventData);
  if (notification.type === "document_to_read") {
    const id = stringField(data, "documentId");
    return id ? { kind: "document", id } : null;
  }
  if (notification.type === "risk_review_due") {
    const id = stringField(data, "riskId");
    return id ? { kind: "risk", id } : null;
  }
  if (notification.type === "scar_answered") {
    const id = stringField(data, "scarId");
    return id ? { kind: "scar", id } : null;
  }
  return null;
}

/** A training notice opens the course to take. */
export function getTrainingNotificationTarget(
  notification: NotificationTextSource,
): { assignmentId: string } | null {
  if (!notification.type?.startsWith("training_")) return null;
  const assignmentId = stringField(
    getEventDataRecord(notification.eventData),
    "assignmentId",
  );
  return assignmentId ? { assignmentId } : null;
}

/** A "tool not back yet" or "tool life due" notice opens the tool. */
export function getToolNotificationTarget(
  notification: NotificationTextSource,
): { toolId: string } | null {
  if (
    notification.type !== "tool_overdue" &&
    notification.type !== "tool_life_due"
  )
    return null;
  const toolId = stringField(
    getEventDataRecord(notification.eventData),
    "toolId",
  );
  return toolId ? { toolId } : null;
}

/** A late or confirmed purchase order opens its page. */
export function getPurchaseOrderTarget(
  notification: NotificationTextSource,
): { orderId: string } | null {
  if (
    notification.type !== "purchase_order_late" &&
    notification.type !== "purchase_order_confirmed"
  )
    return null;
  const orderId = stringField(
    getEventDataRecord(notification.eventData),
    "purchaseOrderId",
  );
  return orderId ? { orderId } : null;
}

/** A supplier sent for approval opens its page. */
export function getSupplierApprovalTarget(
  notification: NotificationTextSource,
): { supplierId: string } | null {
  if (notification.type !== "supplier_approval_requested") return null;
  const supplierId = stringField(
    getEventDataRecord(notification.eventData),
    "supplierId",
  );
  return supplierId ? { supplierId } : null;
}

/** An answered or expired sales quote opens its page. */
export function getSalesQuoteTarget(
  notification: NotificationTextSource,
): { quoteId: string } | null {
  if (
    notification.type !== "sales_quote_answered" &&
    notification.type !== "sales_quote_expired"
  )
    return null;
  const quoteId = stringField(
    getEventDataRecord(notification.eventData),
    "salesQuoteId",
  );
  return quoteId ? { quoteId } : null;
}

/** A late sales order opens its page. */
export function getSalesOrderTarget(
  notification: NotificationTextSource,
): { orderId: string } | null {
  if (notification.type !== "sales_order_late") return null;
  const orderId = stringField(
    getEventDataRecord(notification.eventData),
    "salesOrderId",
  );
  return orderId ? { orderId } : null;
}

/** An overdue invoice opens its page. */
export function getSalesInvoiceTarget(
  notification: NotificationTextSource,
): { invoiceId: string } | null {
  if (notification.type !== "sales_invoice_overdue") return null;
  const invoiceId = stringField(
    getEventDataRecord(notification.eventData),
    "salesInvoiceId",
  );
  return invoiceId ? { invoiceId } : null;
}

/** A contract's renewal notice opens the contract. */
export function getServiceContractTarget(
  notification: NotificationTextSource,
): { contractId: string } | null {
  if (notification.type !== "service_contract_renewal") return null;
  const contractId = stringField(
    getEventDataRecord(notification.eventData),
    "serviceContractId",
  );
  return contractId ? { contractId } : null;
}

/** A planned visit or an answered estimate opens its service job. */
export function getServiceJobTarget(
  notification: NotificationTextSource,
): { jobId: string } | null {
  if (
    notification.type !== "service_job_assigned" &&
    notification.type !== "service_estimate_answered"
  )
    return null;
  const jobId = stringField(
    getEventDataRecord(notification.eventData),
    "serviceJobId",
  );
  return jobId ? { jobId } : null;
}

/** A new maintenance order, told to a group, opens the order. */
export function getMaintenanceOrderTarget(
  notification: NotificationTextSource,
): { orderId: string } | null {
  if (notification.type !== "maintenance_order_created") return null;
  const orderId = stringField(
    getEventDataRecord(notification.eventData),
    "maintenanceOrderId",
  );
  return orderId ? { orderId } : null;
}

/** Work given to a person opens its operation on the floor. */
export function getOperationTarget(
  notification: NotificationTextSource,
): { operationId: string } | null {
  if (notification.type !== "operation_assigned") return null;
  const operationId = stringField(
    getEventDataRecord(notification.eventData),
    "operationId",
  );
  return operationId ? { operationId } : null;
}

/** An expiry notice opens its lot, or the list of lots that expire soon. */
export function getLotsExpiringTarget(
  notification: NotificationTextSource,
): { lotId: string | null } | null {
  if (notification.type !== "lots_expiring") return null;
  const data = getEventDataRecord(notification.eventData);
  return { lotId: stringField(data, "lotId") ?? null };
}

/** Orders that turned late open the order, or the plan when they are more. */
export function getPlannedOrdersTarget(
  notification: NotificationTextSource,
): { orderId: string | null } | null {
  if (
    notification.type !== "work_orders_late" &&
    notification.type !== "work_orders_back_on_time" &&
    notification.type !== "work_order_completed"
  )
    return null;
  const data = getEventDataRecord(notification.eventData);
  return { orderId: stringField(data, "workOrderId") };
}

/**
 * A week opens in the Weeks tab, somebody else's as theirs. A forgotten
 * clock-out opens the clock for the person, and their times for a manager.
 * Skills that run out soon open the Skills tab.
 */
export function getHoursTarget(notification: NotificationTextSource):
  | { page: "clock" }
  | {
      page: "tab";
      search: {
        tab: string;
        view?: string;
        status?: string;
        from?: string;
        userId?: string;
      };
    }
  | null {
  const { type } = notification;
  const data = getEventDataRecord(notification.eventData);
  if (type === "skills_expiring") {
    return { page: "tab", search: { tab: "skills", view: "expiring" } };
  }
  if (type === "suggestion_received") {
    return { page: "tab", search: { tab: "suggestions" } };
  }
  // An answer often closes the idea, and the tab starts on the open ones.
  if (type === "suggestion_answered") {
    return {
      page: "tab",
      search: { tab: "suggestions", view: "mine", status: "any" },
    };
  }
  if (type === "attendance_forgotten") {
    if (isOwnForgotten(type, data)) return { page: "clock" };
    const userId = stringField(data, "personId");
    const from = stringField(data, "clockIn")?.slice(0, 10);
    return {
      page: "tab",
      search: {
        tab: "attendance",
        view: "days",
        ...(from ? { from } : {}),
        ...(userId ? { userId } : {}),
      },
    };
  }
  if (type === "time_week_waiting") {
    return { page: "tab", search: { tab: "weeks", view: "waiting" } };
  }
  if (!Object.hasOwn(TIME_WEEK_CONTENT_KEYS, type)) return null;
  const from = stringField(data, "weekStart");
  const userId =
    type === "time_week_submitted" ? stringField(data, "personId") : null;
  return {
    page: "tab",
    search: {
      tab: "weeks",
      ...(from ? { from } : {}),
      ...(userId ? { userId } : {}),
    },
  };
}

/** A supplier's answer opens its request, or the quote when it has none. */
export function getSupplierQuoteTarget(
  notification: NotificationTextSource,
): { rfqId: string } | { quoteId: string } | null {
  if (
    notification.type !== "supplier_quote_submitted" &&
    notification.type !== "supplier_quote_declined"
  )
    return null;
  const data = getEventDataRecord(notification.eventData);
  const rfqId = stringField(data, "rfqId");
  if (rfqId) return { rfqId };
  const quoteId = stringField(data, "supplierQuoteId");
  return quoteId ? { quoteId } : null;
}

/** A requester's outcome: accepted into a column, declined, duplicate. */
function getIntakeContent(
  type: string,
  eventData: Record<string, unknown>,
  fallback: string,
  t: TranslateFn,
) {
  const keys = {
    taskKey: stringField(eventData, "taskKey")?.toUpperCase() ?? "",
    duplicateKey: stringField(eventData, "duplicateKey")?.toUpperCase() ?? "",
  };
  const options = { ...eventData, ...keys, defaultValue: fallback };
  if (type === "intake_accepted") {
    return stringField(eventData, "columnName")
      ? t("notifications:events.intake_accepted.content", options)
      : t("notifications:events.intake_accepted.contentBacklog", options);
  }
  if (type === "intake_declined") {
    return stringField(eventData, "note")
      ? t("notifications:events.intake_declined.contentWithReason", options)
      : t("notifications:events.intake_declined.content", options);
  }
  return t("notifications:events.intake_duplicate.content", options);
}

/**
 * A declined or duplicate request opens in its intake queue (Closed tab);
 * an accepted one opens as the task it became, like any task notification.
 */
export function getIntakeNotificationTarget(
  notification: NotificationTextSource,
): { projectId: string; itemId: string } | null {
  if (
    notification.type !== "intake_declined" &&
    notification.type !== "intake_duplicate"
  ) {
    return null;
  }
  const eventData = getEventDataRecord(notification.eventData);
  const projectId = stringField(eventData, "projectId");
  const itemId = stringField(eventData, "intakeItemId");
  return projectId && itemId ? { projectId, itemId } : null;
}

/** A page notification opens the page: its project and id. */
export function getPageNotificationTarget(
  notification: NotificationTextSource & {
    resourceType?: string | null;
    resourceId?: string | null;
  },
): { projectId: string; pageId: string } | null {
  if (!PAGE_TYPES.has(notification.type)) return null;
  const eventData = getEventDataRecord(notification.eventData);
  const projectId = stringField(eventData, "projectId");
  const pageId =
    notification.resourceType === "page" ? notification.resourceId : null;
  return projectId && pageId ? { projectId, pageId } : null;
}

/** Notifications about a whiteboard's comments; they open the board. */
const WHITEBOARD_TYPES = new Set(["whiteboard_mention", "whiteboard_comment"]);

/** A whiteboard notification opens the board: its project and id. */
export function getWhiteboardNotificationTarget(
  notification: NotificationTextSource & {
    resourceType?: string | null;
    resourceId?: string | null;
  },
): { projectId: string; whiteboardId: string } | null {
  if (!WHITEBOARD_TYPES.has(notification.type)) return null;
  const eventData = getEventDataRecord(notification.eventData);
  const projectId = stringField(eventData, "projectId");
  const whiteboardId =
    notification.resourceType === "whiteboard" ? notification.resourceId : null;
  return projectId && whiteboardId ? { projectId, whiteboardId } : null;
}

/** An automation's record, as the API names its page below the workspace. */
const RECORD_PATH = /^[\w-]+(?:\/[\w-]+)+(?:\?[\w=&%-]*)?$/;

/**
 * Notices whose page is not one of the typed targets above: the automation's
 * record, the stock document that was not posted, the cycle the open work
 * moved to, and the settings an owner has to look at.
 */
export function getNoticeLink(
  notification: NotificationTextSource,
  workspaceId: string,
): { href: string; labelKey: string } | null {
  const data = getEventDataRecord(notification.eventData);
  const workspace = `/dashboard/workspace/${workspaceId}`;
  switch (notification.type) {
    case "automation_notice": {
      const path = stringField(data, "recordPath");
      if (path && RECORD_PATH.test(path)) {
        return {
          href: `${workspace}/${path}`,
          labelKey: "notifications:inbox.openRecord",
        };
      }
      // A rule that was switched off names no record.
      return stringField(data, "recordId") || stringField(data, "projectId")
        ? null
        : {
            href: "/dashboard/settings/workspace/automation",
            labelKey: "notifications:inbox.openAutomation",
          };
    }
    case "stock_adjustment_not_posted": {
      const id = stringField(data, "stockDocumentId");
      return id
        ? {
            href: `${workspace}/inventory/documents/${id}`,
            labelKey: "notifications:inbox.openRecord",
          }
        : null;
    }
    case "cycle_rollover": {
      const projectId = stringField(data, "projectId");
      const cycleId =
        stringField(data, "targetCycleId") ?? stringField(data, "cycleId");
      return projectId && cycleId
        ? {
            href: `${workspace}/project/${projectId}/cycles/${cycleId}`,
            labelKey: "notifications:inbox.openCycle",
          }
        : null;
    }
    case "ai_budget_warning":
      return {
        href: "/dashboard/settings/workspace/ai",
        labelKey: "notifications:inbox.openAiSettings",
      };
    default:
      return null;
  }
}

/** A comment notification opens the page's Comments panel. */
export function pageNotificationSearch(notification: { type: string }): {
  panel?: "comments";
} {
  return notification.type === "page_comment" ? { panel: "comments" } : {};
}

/** The page's title, when a page notification's payload carries one. */
export function getPageMentionTitle(
  notification: NotificationTextSource,
): string | null {
  if (!PAGE_TYPES.has(notification.type)) return null;
  const eventData = getEventDataRecord(notification.eventData);
  return stringField(eventData, "pageTitle")?.trim() || null;
}

/** True for rows without a person behind them (reminders, info). */
export function isSystemNotification(notification: NotificationTextSource) {
  return !ACTOR_TYPES.has(notification.type);
}

/** Who caused it: the joined actor, then names kept in the event data. */
export function getNotificationActorName(
  notification: NotificationTextSource,
): string | null {
  if (notification.actor?.name) return notification.actor.name;
  const eventData = getEventDataRecord(notification.eventData);
  return (
    stringField(eventData, "actorName") ??
    stringField(eventData, "commenterName") ??
    stringField(eventData, "mentionerName") ??
    stringField(eventData, "editorName")
  );
}

function getTaskUpdatedVerb(
  eventData: Record<string, unknown>,
  notification: NotificationTextSource,
  t: TranslateFn,
) {
  const newValue = stringField(eventData, "newValue");
  switch (eventData.field) {
    case "priority":
      return t("notifications:inbox.verbs.task_updated.priority", {
        newValue: getPriorityLabel(newValue ?? "no-priority"),
      });
    case "dueDate":
      return newValue
        ? t("notifications:inbox.verbs.task_updated.dueDate", {
            newValue: formatDueDate(newValue),
          })
        : t("notifications:inbox.verbs.task_updated.dueDateCleared");
    case "title":
      return t("notifications:inbox.verbs.task_updated.title");
    default:
      return getNotificationTitle(notification, t);
  }
}

/**
 * The inbox row's verb phrase: "{actor} {verb}" for people's actions, the
 * whole sentence for system rows.
 */
export function getNotificationVerb(
  notification: NotificationTextSource,
  t: TranslateFn,
) {
  const eventData = getEventDataRecord(notification.eventData) ?? {};
  if (isAgentQuestion(notification.type, eventData)) {
    return t("ai:agents.needsInput.verb");
  }
  if (isCommentReply(notification.type, eventData)) {
    return t("notifications:inbox.verbs.task_comment_reply");
  }
  const verbKey = VERB_KEYS[notification.type];
  if (verbKey) return t(verbKey);
  switch (notification.type) {
    case "task_approval_resolved": {
      const keys = approvalOutcomeKeys(notification.type, eventData);
      return keys ? t(keys.verb) : getNotificationTitle(notification, t);
    }
    case "task_status_changed":
      return t("notifications:inbox.verbs.task_status_changed", {
        oldStatus: getStatusLabel(String(eventData.oldStatus ?? "")),
        newStatus: getStatusLabel(String(eventData.newStatus ?? "")),
      });
    case "task_mention":
      return eventData.source === "comment"
        ? t("notifications:inbox.verbs.task_mention_comment")
        : t("notifications:inbox.verbs.task_mention");
    case "task_updated":
      return getTaskUpdatedVerb(eventData, notification, t);
    case "page_mention": {
      const pageTitle = getPageMentionTitle(notification);
      return pageTitle
        ? t("notifications:inbox.verbs.page_mention_titled", { pageTitle })
        : t("notifications:inbox.verbs.page_mention");
    }
    case "page_comment": {
      const pageTitle = getPageMentionTitle(notification);
      return pageTitle
        ? t("notifications:inbox.verbs.page_comment_titled", { pageTitle })
        : t("notifications:inbox.verbs.page_comment");
    }
    case "whiteboard_mention":
    case "whiteboard_comment": {
      const whiteboardTitle = stringField(eventData, "whiteboardTitle")?.trim();
      if (notification.type === "whiteboard_mention") {
        return whiteboardTitle
          ? t("notifications:inbox.verbs.whiteboard_mention_titled", {
              whiteboardTitle,
            })
          : t("notifications:inbox.verbs.whiteboard_mention");
      }
      return whiteboardTitle
        ? t("notifications:inbox.verbs.whiteboard_comment_titled", {
            whiteboardTitle,
          })
        : t("notifications:inbox.verbs.whiteboard_comment");
    }
    case "project_update_posted":
      return t("projectUpdates:notifications.posted.verb", {
        projectName: stringField(eventData, "projectName") ?? "",
      });
    case "project_update_comment":
      return t("projectUpdates:notifications.comment.verb", {
        projectName: stringField(eventData, "projectName") ?? "",
      });
    case "page_updated": {
      const pageTitle = getPageMentionTitle(notification);
      return pageTitle
        ? t("notifications:inbox.verbs.page_updated_titled", { pageTitle })
        : t("notifications:inbox.verbs.page_updated");
    }
    case "due_date_reminder":
      return t("notifications:inbox.verbs.due_date_reminder", {
        leadTime: getReminderLeadTime(eventData, t),
      });
    default:
      return getNotificationTitle(notification, t);
  }
}

/**
 * The body as its sender wrote it (an agent's answer or question, a rule's
 * or an integration's message), which may be Markdown. Null when the body
 * shown is a sentence built here from translations: names inside those are
 * plain text, never formatting.
 */
export function getNotificationMarkdown(
  notification: NotificationTextSource,
  t: TranslateFn,
): string | null {
  const content = getNotificationContent(notification, t);
  const stored = notification.content
    ? stripModelTokens(notification.content)
    : null;
  return content && content === stored ? content : null;
}

/** Markdown as one line of plain text: link and emphasis text, no syntax. */
export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:[^>\s]+)>/gi, "$1")
    .replace(
      /^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|(?:[-*+]|\d+[.)])[ \t]+)/gm,
      "",
    )
    .replace(/^[ \t]{0,3}\[[ xX]\][ \t]+/gm, "")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|\W)_(?=\S)([^_\n]+?)_(?!\w)/g, "$1$2")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lowercase letters and digits only, for comparing what two lines say. */
function wordsOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The inbox row's second line when it has no task: a page notification's
 * page, as a task row shows its task. Otherwise never the title, which only
 * restates the first line ("{agent} answered your request" twice), but the
 * body as one line of plain text, unless the first line already says that
 * too; then there is none.
 */
export function getNotificationDetail(
  notification: NotificationTextSource,
  t: TranslateFn,
  firstLine: string,
): string | null {
  const pageTitle = getPageMentionTitle(notification);
  if (pageTitle) return pageTitle;
  const markdown = getNotificationMarkdown(notification, t);
  const body = markdown
    ? markdownToPlainText(markdown)
    : getNotificationContent(notification, t).trim();
  const said = wordsOf(firstLine);
  const detail = wordsOf(body);
  if (!detail) return null;
  if (said && (said.includes(detail) || detail.startsWith(said))) return null;
  return body;
}

/** The plain-text comment preview of comment and mention rows. */
export function getNotificationPreview(
  notification: NotificationTextSource,
): string | null {
  if (
    notification.type !== "task_comment" &&
    notification.type !== "task_mention" &&
    notification.type !== "page_comment" &&
    notification.type !== "whiteboard_comment"
  ) {
    return null;
  }
  return stringField(
    getEventDataRecord(notification.eventData),
    "commentPreview",
  );
}

/** The comment a comment or mention notification points at. */
export function getNotificationCommentId(
  notification: NotificationTextSource,
): string | null {
  return stringField(getEventDataRecord(notification.eventData), "commentId");
}
