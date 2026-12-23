import * as Sentry from "@sentry/node";
import { Cron } from "croner";
import { runAiRetention } from "../ai/retention";
import { enableAgentRunner, maintainAgentRuns } from "../ai-agent/runner";
import { runAgentSchedules } from "../ai-agent/schedules";
import { runReadingCleanup } from "../ai-extract/cleanup";
import { runEmbeddingIndexer } from "../ai-memory/indexer";
import { runApiRequestLogRetention } from "../api-key/request-log";
import { runForgottenClockOuts } from "../attendance/forgotten";
import { runAuditLogRetention } from "../audit-log/retention";
import {
  runAutomationDueDates,
  runAutomationRunRetention,
  runAutomationTimers,
} from "../automation-rule/jobs";
import { runFlowAlerts } from "../delivery/flow-alert-job";
import { enableGeometryRunner, maintainGeometry } from "../geometry/runner";
import { sweepImportRuns } from "../import-run/runs";
import { sweepAbandonedImportUploads } from "../import-run/upload";
import { runInstanceAuditRetention } from "../instance-admin/audit-retention";
import { wakeSnoozedIntakeItems } from "../intake/snooze-job";
import { pollIntakeMailboxes } from "../intake-email/poll-job";
import { runStockBalanceCheck } from "../inventory-document/jobs";
import { runStockLevelCheck } from "../inventory-stock/jobs";
import { runExpiryNotices } from "../lot/expiry-notices";
import { runMachineCleanup, runMachineWatch } from "../machine-signal/jobs";
import { runMaintenancePlans } from "../maintenance/plans";
import { deleteExpiredStates } from "../mcp/oauth-store";
import { runMcpOauthCleanup } from "../mcp/tokens";
import { enableModelRunner, maintainModels } from "../model-conversion/runner";
import { sendNotificationDigests } from "../notification-email/digest-job";
import { flushNotificationEmails } from "../notification-email/flush";
import { releaseHeldDeliveries } from "../notification-preferences/quiet-release";
import { jobFinished, jobStarted, registerJob } from "../observability/jobs";
import { runNightlyPlanning } from "../planning/jobs";
import { runCycleRollover } from "../project-automation/cycle-rollover";
import { runProjectAutomations } from "../project-automation/job";
import { sendProjectUpdateReminders } from "../project-update/reminder";
import { runOrderWatch } from "../purchase-order/jobs";
import { runGaugeDueAlerts } from "../quality/jobs";
import { runQualityDueJobs } from "../risk/jobs";
import { runInvoiceOverdue } from "../sales-invoice/overdue";
import { runSalesOrderWatch } from "../sales-order/jobs";
import { runQuoteExpiry } from "../sales-quote/jobs";
import { runNightlyPlans, runPlanWatch } from "../schedule/jobs";
import { runSearchIndexBackfill } from "../search/backfill";
import { runContractBilling } from "../service-contract/billing";
import { runServiceWatch } from "../service-plan/watch";
import { sweepIdleDeviceSessions } from "../shared-device/session";
import { runSkillNotices } from "../skill/notices";
import { sweepAbandonedUploads } from "../storage/upload-sweep";
import { runExportCleanup } from "../task-export/cleanup";
import { recoverExports } from "../task-export/runner";
import { runTaskRecurrence } from "../task-recurrence/job";
import { runWeekReminders } from "../time-week/notices";
import { runToolOverdueNotices } from "../tool/jobs";
import { runTrainingNotices } from "../training/notices";
import { runTrashPurge } from "../trash/purge-job";
import { sweepWebhookDeliveries } from "../webhook/dispatch/dispatcher";
import { runWebhookRetention } from "../webhook/retention";
// wave2-L: interrupted restores and old workspace rule runs.
import { sweepWorkspaceRestores } from "../workspace-backup/restore/runs";
import { runWorkspaceDeletionPurge } from "../workspace-deletion/purge-job";
import {
  resumeWorkspaceWaits,
  sweepWorkspaceRuleRuns,
} from "../workspace-rule/engine";
import { runDomainRecheck } from "../workspace-security/domain-recheck";
import { checkDueDateReminders } from "./due-date-reminders";
import { resurfaceSnoozedNotifications } from "./notification-unsnooze";
import { checkProjectWebhookReminders } from "./project-webhook-reminders";
import { reconcileWorkspaceSeats } from "./seat-reconciliation";
import { checkTrialReminders } from "./trial-reminders";

const jobs: Cron[] = [];

type JobOutcome = { degraded?: boolean };

// Cron jobs swallow their operational failures (per-item try/catch) so they
// can keep processing the rest of the batch. Reporting Sentry status purely
// from the thrown-rejection channel would always show "ok" for any partially
// failed run. Inspect the returned outcome instead so handled failures light
// up the monitor without aborting the rest of the work. Unexpected throws are
// captured as exception events and swallowed so one bad tick can't take down
// the scheduler via an unhandled rejection.
// The same outcome feeds the health page and the job metrics
// (observability/jobs.ts).
function withCheckIn<T>(name: string, fn: () => Promise<T>) {
  registerJob(name);
  return async (): Promise<void> => {
    const checkInId = Sentry.captureCheckIn({
      monitorSlug: name,
      status: "in_progress",
    });
    const startedAt = performance.now();
    jobStarted(name);
    try {
      const result = await fn();
      const degraded = Boolean(
        (result as JobOutcome | null | undefined)?.degraded,
      );
      Sentry.captureCheckIn({
        checkInId,
        monitorSlug: name,
        status: degraded ? "error" : "ok",
      });
      jobFinished(
        name,
        degraded ? "degraded" : "ok",
        performance.now() - startedAt,
      );
    } catch (error) {
      Sentry.captureException(error, { tags: { area: "cron", job: name } });
      Sentry.captureCheckIn({
        checkInId,
        monitorSlug: name,
        status: "error",
      });
      jobFinished(name, "failed", performance.now() - startedAt, error);
      console.error(`Cron job ${name} failed`, error);
    }
  };
}

export function initializeScheduler(): void {
  // AI agent runs (ai-agent/runner.ts): queued runs start on enqueue from
  // now on; every minute, runs a crash left behind are requeued and
  // approvals older than 24 hours expire. Safe on every instance (row locks).
  enableAgentRunner();
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("agent-runs", () => maintainAgentRuns()),
    ),
  );
  // Web models of 3D and CAD files (model-conversion/runner.ts): uploads
  // start converting at once from now on; every minute, files a crash left
  // behind are queued again. Safe on every instance (row locks).
  enableModelRunner();
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("model-conversion", () => maintainModels()),
    ),
  );
  // The same for files the optional geometry service reads.
  enableGeometryRunner();
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("geometry", () => maintainGeometry()),
    ),
  );
  // Agent schedules (cron in a time zone): due ones queue a run. Safe on
  // every instance: each slot is claimed with a compare-and-set.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("agent-schedules", () => runAgentSchedules()),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("due-date-reminders", checkDueDateReminders),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("project-webhook-reminders", checkProjectWebhookReminders),
    ),
  );
  jobs.push(
    new Cron(
      "17 * * * *",
      withCheckIn("seat-reconciliation", reconcileWorkspaceSeats),
    ),
  );
  jobs.push(
    new Cron("23 * * * *", withCheckIn("trial-reminders", checkTrialReminders)),
  );
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("notification-unsnooze", () =>
        resurfaceSnoozedNotifications(),
      ),
    ),
  );
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("intake-snooze-wakeup", wakeSnoozedIntakeItems),
    ),
  );
  // Email intake (#8): the instance mailbox and project mailboxes, on one
  // instance at a time. Without any mailbox each pass is one settings read.
  jobs.push(
    new Cron(
      "1-59/2 * * * *",
      withCheckIn("intake-email-poll", () => pollIntakeMailboxes()),
    ),
  );
  // Batched notification emails (EMAIL_NOTIFICATION_BATCH_WINDOW_SECONDS);
  // runs even with a window of 0 so rows queued before a change still go.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("notification-email-flush", () => flushNotificationEmails()),
    ),
  );
  // What quiet hours and focus mode held, once they end. Safe on every
  // instance (row claims with SKIP LOCKED).
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("quiet-time-release", () => releaseHeldDeliveries()),
    ),
  );
  jobs.push(
    new Cron(
      "*/15 * * * *",
      withCheckIn("notification-digest", () => sendNotificationDigests()),
    ),
  );
  // Minute 41 keeps clear of the other hourly jobs (:17 and :23).
  jobs.push(
    new Cron(
      "41 * * * *",
      withCheckIn("project-automations", () => runProjectAutomations()),
    ),
  );
  // Automation rules: "due date passed" fires hourly (once per task and due
  // date); the run log keeps AUTOMATION_RUN_RETENTION_DAYS (default 30).
  jobs.push(
    new Cron(
      "13 * * * *",
      withCheckIn("automation-due-dates", () => runAutomationDueDates()),
    ),
  );
  // Timed automation rules (schedules, "not started within N minutes"):
  // one instance a minute (lease), each rule claimed with a compare-and-set.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("automation-timers", () => runAutomationTimers()),
    ),
  );
  jobs.push(
    new Cron(
      "47 3 * * *",
      withCheckIn("automation-run-retention", () =>
        runAutomationRunRetention(),
      ),
    ),
  );
  // Opt-in cycle rollover; cycles end at the workspace's local midnight, so
  // an hourly pass moves their work within the hour. Minute 5 is free.
  jobs.push(
    new Cron(
      "5 * * * *",
      withCheckIn("cycle-rollover", () => runCycleRollover()),
    ),
  );
  // Scheduled repeating tasks: the next instance once its date begins in the
  // workspace's time zone. Zones start their day on the hour, half hour or
  // quarter hour, so a quarter-hourly pass is never more than 15 minutes late.
  jobs.push(
    new Cron(
      "7,22,37,52 * * * *",
      withCheckIn("task-recurrence", () => runTaskRecurrence()),
    ),
  );
  // Preventive maintenance orders due within their lead days. A
  // lease keeps it to one instance; the (plan, occurrence) key refuses a
  // second order for the same day anyway.
  jobs.push(
    new Cron(
      "11,26,41,56 * * * *",
      withCheckIn("maintenance-plans", () => runMaintenancePlans()),
    ),
  );
  // Machines that went quiet, running time that has waited and faults that
  // last too long. One instance, by lease.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("machine-watch", () => runMachineWatch()),
    ),
  );
  // Old signal ids, old machine history and unanswered running time.
  jobs.push(
    new Cron(
      "33 2 * * *",
      withCheckIn("machine-cleanup", () => runMachineCleanup()),
    ),
  );
  // Gauges entering their due-soon window get one calibration task
  // each. Leader-only through its job lease; a claimed gauge is not alerted
  // twice for the same due date.
  jobs.push(
    new Cron(
      "17 * * * *",
      withCheckIn("quality-gauge-due", () => runGaugeDueAlerts()),
    ),
  );
  // Approved document revisions take effect on their day; risks
  // whose review day came tell their owner once. Leader-only via lease.
  jobs.push(
    new Cron(
      "23 * * * *",
      withCheckIn("quality-documents-risks", () => runQualityDueJobs()),
    ),
  );
  // Tools past their due-back time tell the holder once per due time.
  // Leader-only through its lease.
  jobs.push(
    new Cron(
      "23 * * * *",
      withCheckIn("tool-overdue", () => runToolOverdueNotices()),
    ),
  );
  // Training assigned, due soon and overdue notices, once each per person.
  // Leader-only through its lease.
  jobs.push(
    new Cron(
      "41 * * * *",
      withCheckIn("training-notices", () => runTrainingNotices()),
    ),
  );
  // Order lines past their day tell the buyer once per date, and approvals
  // whose end no instance heard are settled. Leader-only through its lease.
  jobs.push(
    new Cron(
      "37 * * * *",
      withCheckIn("purchasing-order-watch", () => runOrderWatch()),
    ),
  );
  // Quotes whose last day is over in their workspace. Leader-only through
  // its lease.
  jobs.push(
    new Cron(
      "7 * * * *",
      withCheckIn("sales-quote-expiry", () => runQuoteExpiry()),
    ),
  );
  // Invoices past their due day tell their maker and invoice updaters once.
  // Leader-only through its lease.
  jobs.push(
    new Cron(
      "9 * * * *",
      withCheckIn("sales-invoice-overdue", () => runInvoiceOverdue()),
    ),
  );
  // Service plans that are due make their jobs, and contracts that end soon
  // tell people once per end day. Leader-only through its lease.
  jobs.push(
    new Cron(
      "13 * * * *",
      withCheckIn("service-watch", () => runServiceWatch()),
    ),
  );
  // Contract fees whose billing day has come become draft invoices.
  // Leader-only through its lease.
  jobs.push(
    new Cron(
      "21 * * * *",
      withCheckIn("contract-billing", () => runContractBilling()),
    ),
  );
  // Order lines promised for a day that passed tell the owner once per day
  // promised, and approvals whose end no instance heard are settled.
  // Leader-only through its lease.
  jobs.push(
    new Cron(
      "27 * * * *",
      withCheckIn("sales-order-watch", () => runSalesOrderWatch()),
    ),
  );
  // Lots that expire soon: one notice a day per workspace, in its morning,
  // and each lot once. Leader-only through its lease.
  jobs.push(
    new Cron(
      "47 * * * *",
      withCheckIn("lots-expiry-notices", () => runExpiryNotices()),
    ),
  );
  // Plans: every minute what an instance left behind, every hour the
  // workspaces in which it is night. Leader-only through their leases.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("schedule-watch", () => runPlanWatch()),
    ),
  );
  jobs.push(
    new Cron(
      "9 * * * *",
      withCheckIn("schedule-nightly", () => runNightlyPlans()),
    ),
  );
  // Material planning's nightly run, for workspaces that turned it on.
  // Leader-only through its lease.
  jobs.push(
    new Cron(
      "17 * * * *",
      withCheckIn("planning-nightly", () => runNightlyPlanning()),
    ),
  );
  // Skills that run out soon: the person and their manager, once per last
  // day, in the workspace's morning. Leader-only through its lease.
  jobs.push(
    new Cron(
      "53 * * * *",
      withCheckIn("people-skill-notices", () => runSkillNotices()),
    ),
  );
  // Open attendance entries past the workspace's limit: the person and their
  // manager are asked once. Leader-only through its lease.
  jobs.push(
    new Cron(
      "27 * * * *",
      withCheckIn("attendance-forgotten", () => runForgottenClockOuts()),
    ),
  );
  // Who hasn't handed in last week's hours: once a week per workspace, in
  // its morning. Leader-only through its lease.
  jobs.push(
    new Cron(
      "7 * * * *",
      withCheckIn("time-week-reminders", () => runWeekReminders()),
    ),
  );
  // Requeues exports a crash left behind and starts queued ones on this
  // instance too; safe on every instance (row locks, no lease needed).
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("task-export-recovery", () => recoverExports()),
    ),
  );
  jobs.push(
    new Cron(
      "47 * * * *",
      withCheckIn("task-export-cleanup", () => runExportCleanup()),
    ),
  );
  // Fails imports whose instance stopped mid-run and removes upload folders
  // a crash left in the temp directory.
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("import-run-sweep", async () => {
        await sweepAbandonedImportUploads();
        return sweepImportRuns();
      }),
    ),
  );
  // wave2-L: fails restores whose instance stopped mid-run, removes old
  // restore rows and workspace rule runs past their retention. Row updates
  // and deletes only; safe on every instance.
  jobs.push(
    new Cron(
      "*/5 * * * *",
      withCheckIn("workspace-restore-sweep", async () => {
        await sweepWorkspaceRestores();
        await sweepWorkspaceRuleRuns();
      }),
    ),
  );
  // Automation runs paused at a wait step walk on once it is over.
  // Safe on every instance: each wait is claimed under a row lock.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("workspace-automation-waits", () => resumeWorkspaceWaits()),
    ),
  );
  // Email domains people join through are looked up again every day;
  // one whose DNS record is gone stops letting people in. One instance.
  jobs.push(
    new Cron(
      "29 4 * * *",
      withCheckIn("workspace-domain-recheck", () => runDomainRecheck()),
    ),
  );
  // Returns crashed webhook claims and sends retries that fell due; safe on
  // every instance (row locks). Retention runs on one instance at a time.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("webhook-sweep", () => sweepWebhookDeliveries()),
    ),
  );
  jobs.push(
    new Cron(
      "53 * * * *",
      withCheckIn("webhook-retention", () => runWebhookRetention()),
    ),
  );
  // Audit entries older than AUDIT_LOG_RETENTION_DAYS, on one instance.
  jobs.push(
    new Cron(
      "11 * * * *",
      withCheckIn("audit-log-retention", () => runAuditLogRetention()),
    ),
  );
  // Instance audit entries older than INSTANCE_AUDIT_LOG_RETENTION_DAYS.
  jobs.push(
    new Cron(
      "13 * * * *",
      withCheckIn("instance-audit-retention", () =>
        runInstanceAuditRetention(),
      ),
    ),
  );
  // API key request log rows older than API_REQUEST_LOG_RETENTION_DAYS.
  jobs.push(
    new Cron(
      "19 * * * *",
      withCheckIn("api-request-log-retention", () =>
        runApiRequestLogRetention(),
      ),
    ),
  );
  // AI runs, stored prompts and conversations older than the periods a
  // workspace set in its AI governance settings, on one instance at a time.
  // Without any period each pass is one settings read. Minute 57 is free.
  jobs.push(
    new Cron(
      "57 * * * *",
      withCheckIn("ai-retention", () => runAiRetention()),
    ),
  );
  // Documents read by AI: unfinished ones after a month, the files of
  // finished ones after a week, on one instance at a time. Minute 51 is free.
  jobs.push(
    new Cron(
      "51 * * * *",
      withCheckIn("document-readings", () => runReadingCleanup()),
    ),
  );
  // Opt-in flow anomaly alerts: each opted-in project once per workspace
  // day, on one instance at a time. Minute 43 is free.
  jobs.push(
    new Cron(
      "43 * * * *",
      withCheckIn("flow-alerts", () => runFlowAlerts()),
    ),
  );
  // Opt-in weekly reminders to project leads to post a status update, on
  // one instance at a time. Minute 37 is free.
  jobs.push(
    new Cron(
      "37 * * * *",
      withCheckIn("project-update-reminders", () =>
        sendProjectUpdateReminders(),
      ),
    ),
  );
  // Trash older than TRASH_RETENTION_DAYS, on one instance at a time (C7).
  jobs.push(
    new Cron(
      "29 * * * *",
      withCheckIn("trash-purge", () => runTrashPurge()),
    ),
  );
  // Workspaces whose deletion grace period is over, on one instance at a
  // time. Minute 31 is free.
  jobs.push(
    new Cron(
      "31 * * * *",
      withCheckIn("workspace-deletion-purge", () =>
        runWorkspaceDeletionPurge(),
      ),
    ),
  );
  // Uploads never finalized within a day (S3 or the local store), on one
  // instance at a time.
  jobs.push(
    new Cron(
      "35 * * * *",
      withCheckIn("storage-upload-sweep", () => sweepAbandonedUploads()),
    ),
  );
  // Full-text search rows the boot backfill has not reached (a crash, or a
  // lease held by another instance). Minute 49 is free.
  jobs.push(
    new Cron(
      "49 * * * *",
      withCheckIn("search-index-backfill", () => runSearchIndexBackfill()),
    ),
  );
  // Optional semantic search: embeds new and changed tasks, pages and
  // comments of workspaces that use it, under a job lease. Without AI or
  // a workspace using it each pass is a settings read. Offset from the
  // 5-minute jobs.
  jobs.push(
    new Cron(
      "2-59/5 * * * *",
      withCheckIn("ai-embedding-index", () => runEmbeddingIndexer()),
    ),
  );
  // Shared devices left alone: people still unlocked past the idle time or
  // their shift are locked and their sockets close. Deletes only; safe on
  // every instance.
  jobs.push(
    new Cron(
      "* * * * *",
      withCheckIn("shared-device-idle-lock", () => sweepIdleDeviceSessions()),
    ),
  );
  // Expired MCP and A2A tokens, connections nobody can use any more, and
  // leftover authorization state. Deletes only; safe on every instance.
  // Minute 27 is free.
  jobs.push(
    new Cron(
      "27 * * * *",
      withCheckIn("mcp-oauth-cleanup", async () => {
        await deleteExpiredStates();
        await runMcpOauthCleanup();
      }),
    ),
  );
  // Every stock balance against the sum of its movements; a difference is
  // set right and logged. At night, on one instance: it reads all movements.
  jobs.push(
    new Cron(
      "21 2 * * *",
      withCheckIn("inventory-balance-check", () => runStockBalanceCheck()),
    ),
  );
  // Minimums and kanban levels no stock change asked about. After the
  // balance check, so it judges repaired figures. One instance, by lease.
  jobs.push(
    new Cron(
      "51 2 * * *",
      withCheckIn("inventory-stock-levels", () => runStockLevelCheck()),
    ),
  );
  console.log(
    "⏰ Scheduler started (snoozed notifications, batched notification emails, quiet-time releases, export recovery, timed automation rules and the webhook sweep every minute, reminders and intake snooze wake-ups every 5 minutes, notification digests and scheduled repeating tasks every 15 minutes, seat reconciliation, trial reminders, project automations, cycle rollover, flow alerts, project update reminders, export cleanup, webhook retention, audit log, instance audit, API request log and AI retention, the trash purge, the workspace deletion purge, the abandoned-upload sweep, the search index backfill and the MCP token clean-up hourly)",
  );
}

export function shutdownScheduler(): void {
  // Running agent runs finish; nothing new is claimed.
  enableAgentRunner(false);
  for (const job of jobs) {
    job.stop();
  }
  jobs.length = 0;
}
