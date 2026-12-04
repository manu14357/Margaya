import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notExists,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  automationRuleTable,
  automationRunTable,
  columnTable,
  projectTable,
  taskAssigneeTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import {
  DAILY_JOB_HOLD_MS,
  HOURLY_JOB_HOLD_MS,
  withJobLease,
} from "../scheduler/leader-lock";
import { resolveTimezone } from "../utils/zoned-date";
import {
  type EngineRule,
  handleTrigger,
  ruleRefs,
  runRuleWithoutTask,
} from "./engine";
import { conditionsHold, pickedUp } from "./evaluate";
import { loadColumns, loadTasksFacts } from "./facts";
import { nextTimerRun } from "./schedule";
import { automationRuleDefinitionSchema, isTimedTrigger } from "./vocabulary";

// Scheduled parts of the engine, one instance at a time:
// - "due date passed": hourly, open tasks whose due date passed in the last
//   two days, once per rule, task and due date (the run's dedupe key);
// - run log retention: runs older than AUTOMATION_RUN_RETENTION_DAYS
//   (default 30; 0 keeps them) are deleted in bounded batches;
// - timed rules, every minute: schedule slots and not_started_within checks
//   (runAutomationTimers below).

export const AUTOMATION_DUE_LEASE = "automation-due-date";
export const AUTOMATION_RETENTION_LEASE = "automation-run-retention";
const LEASE_MS = 10 * 60 * 1000;
const DAY_MS = 86_400_000;
const DUE_WINDOW_MS = 2 * DAY_MS;
const TASKS_PER_RULE = 500;
const DEFAULT_RETENTION_DAYS = 30;

export function automationRunRetentionDays(): number {
  const raw = process.env.AUTOMATION_RUN_RETENTION_DAYS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_RETENTION_DAYS;
  const days = Number(raw);
  return Number.isInteger(days) && days >= 0 ? days : DEFAULT_RETENTION_DAYS;
}

export function dueDedupeKey(ruleId: string, taskId: string, due: Date) {
  return `due:${ruleId}:${taskId}:${due.toISOString()}`;
}

async function dueDatePassedOnce(now: Date) {
  const rules = await db
    .select({
      id: automationRuleTable.id,
      projectId: automationRuleTable.projectId,
    })
    .from(automationRuleTable)
    .innerJoin(projectTable, eq(projectTable.id, automationRuleTable.projectId))
    .where(
      and(
        eq(automationRuleTable.enabled, true),
        eq(automationRuleTable.triggerType, "due_date_passed"),
        isNull(projectTable.archivedAt),
        isNull(projectTable.deletedAt),
      ),
    );
  let fired = 0;
  for (const rule of rules) {
    const tasks = await db
      .select({ id: taskTable.id, dueDate: taskTable.dueDate })
      .from(taskTable)
      .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
      .where(
        and(
          eq(taskTable.projectId, rule.projectId),
          isNull(taskTable.archivedAt),
          isNull(taskTable.deletedAt),
          gt(taskTable.dueDate, new Date(now.getTime() - DUE_WINDOW_MS)),
          lte(taskTable.dueDate, now),
          // Open work only: done, cancelled and triage tasks are not overdue.
          sql`coalesce(${columnTable.group}, '') not in ('completed', 'cancelled', 'triage')`,
          sql`coalesce(${columnTable.isFinal}, false) = false`,
        ),
      )
      .limit(TASKS_PER_RULE);
    if (tasks.length === 0) continue;
    const keys = tasks.flatMap((task) =>
      task.dueDate ? [dueDedupeKey(rule.id, task.id, task.dueDate)] : [],
    );
    const done = new Set(
      (
        await db
          .select({ key: automationRunTable.dedupeKey })
          .from(automationRunTable)
          .where(inArray(automationRunTable.dedupeKey, keys))
      ).map((row) => row.key),
    );
    for (const task of tasks) {
      if (!task.dueDate) continue;
      const key = dueDedupeKey(rule.id, task.id, task.dueDate);
      if (done.has(key)) continue;
      await handleTrigger(
        { type: "due_date_passed", projectId: rule.projectId, taskId: task.id },
        null,
        key,
      );
      fired += 1;
    }
  }
  return { degraded: false, fired };
}

/** Scheduler entry for the "due date passed" trigger. */
export async function runAutomationDueDates(now: Date = new Date()) {
  return withJobLease(
    AUTOMATION_DUE_LEASE,
    () => dueDatePassedOnce(now),
    () => ({ degraded: false, fired: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}

async function purgeOnce(now: Date, batch: number) {
  const days = automationRunRetentionDays();
  if (days === 0) return { degraded: false, deleted: 0 };
  const cutoff = new Date(now.getTime() - days * DAY_MS);
  let deleted = 0;
  for (let round = 0; round < 50; round += 1) {
    const result = await db.execute(sql`
      delete from ${automationRunTable}
      where ${automationRunTable.id} in (
        select ${automationRunTable.id} from ${automationRunTable}
        where ${automationRunTable.createdAt} < ${cutoff}
        limit ${batch}
      )
    `);
    const count = result.rowCount ?? 0;
    deleted += count;
    if (count < batch) break;
  }
  return { degraded: false, deleted };
}

/** Scheduler entry for the run log retention. */
export async function runAutomationRunRetention(
  now: Date = new Date(),
  batch = 5000,
) {
  return withJobLease(
    AUTOMATION_RETENTION_LEASE,
    () => purgeOnce(now, batch),
    () => ({ degraded: false, deleted: 0 }),
    { leaseMs: LEASE_MS, holdMs: DAILY_JOB_HOLD_MS },
  );
}

// ---------------------------------------------------------------------------
// Timed rules (every minute)
//
// A rule with a schedule or not_started_within trigger keeps its next due
// time in next_run_at (partial index). Each minute one instance holds the
// timer lease and takes the due rules; each rule is also claimed with a
// compare-and-set that moves next_run_at on, so a slot fires once even if
// leases ever overlapped. Without timed rules a pass is one indexed read.
//
// - schedule: the slot's actions run on every open task of the project that
//   meets the conditions (target "tasks"; once per task and slot through the
//   run's dedupe key), or once without a task (target "project").
// - not_started_within: open tasks created `minutes` ago or earlier that
//   nobody picked up fire once each (dedupe key per rule and task). Only
//   deadlines after the rule was last saved count, at most a day back, so
//   saving a rule never escalates old work.

export const AUTOMATION_TIMER_LEASE = "automation-timers";
const TIMER_LEASE_MS = 5 * 60 * 1000;
const TIMER_RULES_PER_PASS = 200;
export const SCHEDULE_TASKS_PER_RUN = 500;
export const ESCALATION_TASKS_PER_PASS = 200;
const ESCALATION_LOOKBACK_MS = DAY_MS;
const OPEN_GROUPS_SQL = sql`coalesce(${columnTable.group}, '') not in ('completed', 'cancelled')`;
const NOT_FINAL_SQL = sql`coalesce(${columnTable.isFinal}, false) = false`;

export function scheduleDedupeKey(ruleId: string, slot: Date, taskId?: string) {
  return `schedule:${ruleId}:${slot.toISOString()}${taskId ? `:${taskId}` : ""}`;
}

export function escalationDedupeKey(ruleId: string, taskId: string) {
  return `unstarted:${ruleId}:${taskId}`;
}

function toEngineRule(row: typeof automationRuleTable.$inferSelect) {
  const parsed = automationRuleDefinitionSchema.safeParse({
    name: row.name,
    trigger: row.trigger,
    conditions: row.conditions,
    actions: row.actions,
  });
  if (!parsed.success) return null;
  const rule: EngineRule = {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    definition: parsed.data,
    ownerId: row.updatedBy ?? row.createdBy,
  };
  return rule;
}

/** Keys of these candidates that already ran (one indexed read). */
async function doneKeys(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await db
    .select({ key: automationRunTable.dedupeKey })
    .from(automationRunTable)
    .where(inArray(automationRunTable.dedupeKey, keys));
  return new Set(rows.map((row) => row.key ?? ""));
}

/** Open tasks of a project, the conditions checked on a batch. */
async function matchingOpenTasks(rule: EngineRule, ids: string[]) {
  if (ids.length === 0) return [];
  const columns = await loadColumns(rule.projectId);
  const refs = ruleRefs(columns);
  const facts = await loadTasksFacts(ids);
  return facts.filter((task) => {
    const trigger = rule.definition.trigger;
    if (
      trigger.type === "not_started_within" &&
      pickedUp(trigger.until, task, refs)
    ) {
      return false;
    }
    return conditionsHold(rule.definition.conditions, task, refs);
  });
}

async function runSchedule(rule: EngineRule, slot: Date): Promise<number> {
  const trigger = rule.definition.trigger;
  if (trigger.type !== "schedule") return 0;
  if (trigger.target === "project") {
    const key = scheduleDedupeKey(rule.id, slot);
    if ((await doneKeys([key])).size > 0) return 0;
    await runRuleWithoutTask(rule, key, slot);
    return 1;
  }
  const open = await db
    .select({ id: taskTable.id })
    .from(taskTable)
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(
      and(
        eq(taskTable.projectId, rule.projectId),
        isNull(taskTable.archivedAt),
        isNull(taskTable.deletedAt),
        OPEN_GROUPS_SQL,
        NOT_FINAL_SQL,
      ),
    )
    .orderBy(asc(taskTable.createdAt), asc(taskTable.id))
    .limit(SCHEDULE_TASKS_PER_RUN);
  const tasks = await matchingOpenTasks(
    rule,
    open.map((task) => task.id),
  );
  const done = await doneKeys(
    tasks.map((task) => scheduleDedupeKey(rule.id, slot, task.id)),
  );
  let fired = 0;
  for (const task of tasks) {
    const key = scheduleDedupeKey(rule.id, slot, task.id);
    if (done.has(key)) continue;
    await handleTrigger(
      {
        type: "schedule",
        ruleId: rule.id,
        projectId: rule.projectId,
        taskId: task.id,
      },
      null,
      key,
    );
    fired += 1;
  }
  return fired;
}

async function runEscalation(
  rule: EngineRule,
  savedAt: Date,
  now: Date,
): Promise<number> {
  const trigger = rule.definition.trigger;
  if (trigger.type !== "not_started_within") return 0;
  const waitMs = trigger.minutes * 60_000;
  // Deadlines (created + minutes) in (since, now].
  const since = Math.max(
    savedAt.getTime(),
    now.getTime() - ESCALATION_LOOKBACK_MS,
  );
  const until = trigger.until ?? "started";
  const candidates = await db
    .select({ id: taskTable.id })
    .from(taskTable)
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(
      and(
        eq(taskTable.projectId, rule.projectId),
        // task_projectId_createdAt_idx
        gt(taskTable.createdAt, new Date(since - waitMs)),
        lte(taskTable.createdAt, new Date(now.getTime() - waitMs)),
        isNull(taskTable.archivedAt),
        isNull(taskTable.deletedAt),
        OPEN_GROUPS_SQL,
        NOT_FINAL_SQL,
        // Picked up already: the engine checks again, this keeps the batch
        // to tasks that may still need it.
        until === "assigned"
          ? undefined
          : sql`coalesce(${columnTable.group}, 'unstarted') in ('triage', 'backlog', 'unstarted')`,
        until === "started"
          ? undefined
          : notExists(
              db
                .select({ one: sql`1` })
                .from(taskAssigneeTable)
                .where(eq(taskAssigneeTable.taskId, taskTable.id)),
            ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(automationRunTable)
            .where(
              eq(
                automationRunTable.dedupeKey,
                sql`'unstarted:' || ${rule.id} || ':' || ${taskTable.id}`,
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(taskTable.createdAt), asc(taskTable.id))
    .limit(ESCALATION_TASKS_PER_PASS);
  const tasks = await matchingOpenTasks(
    rule,
    candidates.map((task) => task.id),
  );
  let fired = 0;
  for (const task of tasks) {
    await handleTrigger(
      {
        type: "not_started_within",
        ruleId: rule.id,
        projectId: rule.projectId,
        taskId: task.id,
      },
      null,
      escalationDedupeKey(rule.id, task.id),
    );
    fired += 1;
  }
  return fired;
}

async function timersOnce(now: Date) {
  const due = await db
    .select({ rule: automationRuleTable, timezone: workspaceTable.timezone })
    .from(automationRuleTable)
    .innerJoin(projectTable, eq(projectTable.id, automationRuleTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(
      and(
        isNotNull(automationRuleTable.nextRunAt),
        lte(automationRuleTable.nextRunAt, now),
      ),
    )
    .orderBy(asc(automationRuleTable.nextRunAt))
    .limit(TIMER_RULES_PER_PASS);
  let fired = 0;
  let failed = 0;
  for (const { rule: row, timezone } of due) {
    const slot = row.nextRunAt;
    if (!slot) continue;
    const rule = row.enabled ? toEngineRule(row) : null;
    const trigger = rule?.definition.trigger;
    const live = rule && trigger && isTimedTrigger(trigger.type) ? rule : null;
    const next =
      live && trigger
        ? nextTimerRun(trigger, resolveTimezone(timezone), now)
        : null;
    // The claim: only the instance that moves next_run_at from the value
    // it read runs this slot. Off, broken or no longer timed: cleared.
    const [claimed] = await db
      .update(automationRuleTable)
      .set({
        nextRunAt: next,
        updatedAt: sql`${automationRuleTable.updatedAt}`,
      })
      .where(
        and(
          eq(automationRuleTable.id, row.id),
          eq(automationRuleTable.nextRunAt, slot),
        ),
      )
      .returning({ id: automationRuleTable.id });
    if (!claimed || !live) continue;
    const project = await db
      .select({
        archivedAt: projectTable.archivedAt,
        deletedAt: projectTable.deletedAt,
      })
      .from(projectTable)
      .where(eq(projectTable.id, live.projectId))
      .limit(1);
    if (!project[0] || project[0].archivedAt || project[0].deletedAt) continue;
    try {
      fired +=
        live.definition.trigger.type === "schedule"
          ? await runSchedule(live, slot)
          : await runEscalation(live, row.updatedAt, now);
    } catch (error) {
      failed += 1;
      console.error(`Automation timer for rule ${row.id} failed:`, error);
    }
  }
  return { degraded: failed > 0, due: due.length, fired };
}

/** Scheduler entry for timed rules (every minute). */
export async function runAutomationTimers(now: Date = new Date()) {
  return withJobLease(
    AUTOMATION_TIMER_LEASE,
    () => timersOnce(now),
    () => ({ degraded: false, due: 0, fired: 0 }),
    { leaseMs: TIMER_LEASE_MS },
  );
}
