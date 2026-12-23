import type { AppKey } from "./index.js";

/**
 * The notices each app sends, by notification type. People can switch an
 * app's notices off (Settings → Notifications); the types in
 * `ALWAYS_SENT_NOTICES` are not among them. A new app notice goes into one
 * of the two lists.
 */
export const APP_NOTICES: Partial<Record<AppKey, readonly string[]>> = {
  quality: ["gauge_due", "risk_review_due", "scar_answered"],
  maintenance: ["maintenance_order_created", "tool_overdue", "tool_life_due"],
  inventory: ["stock_adjustment_not_posted"],
  purchasing: [
    "supplier_quote_submitted",
    "supplier_quote_declined",
    "purchase_order_confirmed",
    "purchase_order_late",
  ],
  lots: ["lots_expiring"],
  production: ["work_order_completed", "operation_assigned"],
  sales: [
    "sales_quote_answered",
    "sales_quote_expired",
    "sales_order_late",
    "sales_invoice_overdue",
  ],
  service: [
    "service_job_assigned",
    "service_estimate_answered",
    "service_contract_renewal",
  ],
  scheduling: ["work_orders_late", "work_orders_back_on_time"],
  people: [
    "skills_expiring",
    "attendance_forgotten",
    "time_week_approved",
    "time_week_reminder",
    "suggestion_received",
    "suggestion_answered",
  ],
  training: ["training_assigned", "training_due_soon", "training_overdue"],
};

/**
 * App notices nobody can switch off: something waits for this person (an
 * approval, a week sent back, a document to read), or a gauge failed its
 * calibration and must not be used.
 */
export const ALWAYS_SENT_NOTICES: readonly string[] = [
  "supplier_approval_requested",
  "time_week_submitted",
  "time_week_waiting",
  "time_week_returned",
  "document_to_read",
  "gauge_failed",
];

/** The apps with notices a person can switch off. */
export const NOTICE_APPS = Object.keys(APP_NOTICES) as readonly AppKey[];

const APP_BY_NOTICE = new Map(
  NOTICE_APPS.flatMap((key) =>
    (APP_NOTICES[key] ?? []).map((type) => [type, key] as const),
  ),
);

/** The app whose switch covers a notification type; null when none does. */
export function noticeApp(type: string | null | undefined): AppKey | null {
  return (type && APP_BY_NOTICE.get(type)) || null;
}
