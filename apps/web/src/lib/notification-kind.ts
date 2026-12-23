import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AlarmClock,
  AtSign,
  Bell,
  Bot,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  CircleCheck,
  CircleDot,
  CirclePlus,
  CircleX,
  Copy,
  Factory,
  FileCheck2,
  FileX2,
  Gauge,
  GraduationCap,
  HardHat,
  Lightbulb,
  Megaphone,
  MessageSquare,
  PackageX,
  Pencil,
  Redo2,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Truck,
  UserRoundPlus,
  Wrench,
} from "lucide-react";

export type NotificationKind = {
  icon: LucideIcon;
  /** A CSS colour that reads at 3:1 or better on cards in both themes. */
  color: string;
};

// Each type wears the hue of what it is about: people (work), talk (pages),
// state (status), time (amber) and trouble (destructive).
const KINDS: Record<string, NotificationKind> = {
  task_created: { icon: CirclePlus, color: "var(--area-inbox)" },
  task_assignee_changed: { icon: UserRoundPlus, color: "var(--area-work)" },
  task_status_changed: { icon: CircleDot, color: "var(--status-started-fg)" },
  task_comment: { icon: MessageSquare, color: "var(--area-pages)" },
  task_mention: { icon: AtSign, color: "var(--area-analytics)" },
  page_mention: { icon: AtSign, color: "var(--area-analytics)" },
  page_comment: { icon: MessageSquare, color: "var(--area-pages)" },
  page_updated: { icon: Pencil, color: "var(--area-settings)" },
  whiteboard_mention: { icon: AtSign, color: "var(--area-analytics)" },
  whiteboard_comment: { icon: MessageSquare, color: "var(--area-pages)" },
  time_entry_created: { icon: Timer, color: "var(--area-home)" },
  time_entry_changed: { icon: Timer, color: "var(--status-started-fg)" },
  time_entry_deleted: { icon: Timer, color: "var(--status-started-fg)" },
  due_date_reminder: { icon: AlarmClock, color: "var(--status-started-fg)" },
  task_overdue: { icon: CalendarX, color: "var(--destructive)" },
  task_updated: { icon: Pencil, color: "var(--area-settings)" },
  intake_accepted: { icon: CircleCheck, color: "var(--status-completed-fg)" },
  intake_declined: { icon: CircleX, color: "var(--status-cancelled-fg)" },
  intake_duplicate: { icon: Copy, color: "var(--area-settings)" },
  workspace_created: { icon: Building2, color: "var(--area-home)" },
  cycle_rollover: { icon: Redo2, color: "var(--area-work)" },
  flow_anomaly: { icon: Activity, color: "var(--area-analytics)" },
  project_update_posted: { icon: Megaphone, color: "var(--area-work)" },
  project_update_comment: { icon: MessageSquare, color: "var(--area-pages)" },
  project_update_reminder: {
    icon: Megaphone,
    color: "var(--status-started-fg)",
  },
  ai_approval_requested: { icon: Bot, color: "var(--area-work)" },
  ai_agent_reply: { icon: Bot, color: "var(--area-work)" },
  automation_notice: { icon: Bot, color: "var(--area-settings)" },
  ai_budget_warning: { icon: Gauge, color: "var(--status-started-fg)" },
  task_approval_requested: { icon: ShieldCheck, color: "var(--area-work)" },
  task_approval_resolved: {
    icon: ShieldCheck,
    color: "var(--status-completed-fg)",
  },
  gauge_due: { icon: Gauge, color: "var(--status-started-fg)" },
  gauge_failed: { icon: Gauge, color: "var(--destructive)" },
  maintenance_order_created: { icon: Wrench, color: "var(--area-work)" },
  work_order_completed: {
    icon: Factory,
    color: "var(--status-completed-fg)",
  },
  tool_overdue: { icon: Wrench, color: "var(--priority-high)" },
  tool_life_due: { icon: Wrench, color: "var(--priority-medium)" },
  document_to_read: { icon: FileCheck2, color: "var(--status-started-fg)" },
  risk_review_due: { icon: ShieldAlert, color: "var(--priority-high)" },
  scar_answered: { icon: Truck, color: "var(--status-started-fg)" },
  supplier_quote_submitted: {
    icon: FileCheck2,
    color: "var(--status-completed-fg)",
  },
  supplier_quote_declined: {
    icon: FileX2,
    color: "var(--status-cancelled-fg)",
  },
  purchase_order_confirmed: {
    icon: CircleCheck,
    color: "var(--status-completed-fg)",
  },
  purchase_order_late: { icon: PackageX, color: "var(--destructive)" },
  stock_adjustment_not_posted: {
    icon: PackageX,
    color: "var(--status-started-fg)",
  },
  supplier_approval_requested: { icon: ShieldCheck, color: "var(--area-work)" },
  sales_quote_answered: { icon: FileCheck2, color: "var(--area-work)" },
  sales_quote_expired: {
    icon: CalendarX,
    color: "var(--status-cancelled-fg)",
  },
  sales_order_late: { icon: PackageX, color: "var(--destructive)" },
  sales_invoice_overdue: { icon: CalendarX, color: "var(--destructive)" },
  service_job_assigned: { icon: CalendarClock, color: "var(--area-work)" },
  service_estimate_answered: { icon: FileCheck2, color: "var(--area-work)" },
  service_contract_renewal: { icon: CalendarClock, color: "var(--area-work)" },
  operation_assigned: { icon: HardHat, color: "var(--area-work)" },
  work_orders_late: { icon: CalendarX, color: "var(--destructive)" },
  work_orders_back_on_time: {
    icon: CircleCheck,
    color: "var(--status-completed-fg)",
  },
  lots_expiring: { icon: CalendarClock, color: "var(--status-started-fg)" },
  skills_expiring: { icon: CalendarClock, color: "var(--status-started-fg)" },
  time_week_submitted: { icon: CalendarCheck, color: "var(--area-work)" },
  time_week_approved: {
    icon: CalendarCheck,
    color: "var(--status-completed-fg)",
  },
  time_week_returned: { icon: Redo2, color: "var(--status-started-fg)" },
  time_week_reminder: {
    icon: CalendarClock,
    color: "var(--status-started-fg)",
  },
  time_week_waiting: { icon: CalendarCheck, color: "var(--area-work)" },
  attendance_forgotten: { icon: Timer, color: "var(--status-started-fg)" },
  suggestion_received: { icon: Lightbulb, color: "var(--area-work)" },
  suggestion_answered: { icon: Lightbulb, color: "var(--status-completed-fg)" },
  training_assigned: { icon: GraduationCap, color: "var(--area-work)" },
  training_due_soon: { icon: GraduationCap, color: "var(--status-started-fg)" },
  training_overdue: { icon: GraduationCap, color: "var(--priority-high)" },
};

const FALLBACK: NotificationKind = { icon: Bell, color: "var(--area-inbox)" };

/** The icon and hue of a notification type; unknown types get a bell. */
export function getNotificationKind(type: string): NotificationKind {
  return Object.hasOwn(KINDS, type) ? KINDS[type] : FALLBACK;
}

/** Every type the app knows, for tests that must not miss a new one. */
export const NOTIFICATION_TYPES: readonly string[] = Object.keys(KINDS);
