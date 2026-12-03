import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  aiConversationTable,
  aiRunStepTable,
  aiRunTable,
  workspaceAiSettingTable,
} from "../database/schema";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";

// Hourly, on one instance at a time: the clean-up a workspace asked for in
// its AI governance settings. Nothing is deleted until an admin sets a
// period, and each period only touches its own workspace's rows:
//
// - run_retention_days: finished agent runs older than the period go, with
//   their steps and approvals (cascade). Runs still working or waiting stay.
// - prompt_retention_days: the request text and the model's text that runs
//   keep when the instance stores prompts are cleared; the run stays.
// - conversation_retention_days: stored Ask conversations not changed
//   within the period go, pinned ones too.
//
// Deletes run in bounded batches inside a time budget; what is left waits
// for the next pass. The usage ledger is never touched.

export const AI_RETENTION_LEASE = "ai-retention";
const LEASE_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type AiRetentionLimits = { batch: number; budgetMs: number };

export const DEFAULT_AI_RETENTION_LIMITS: AiRetentionLimits = {
  batch: 1000,
  budgetMs: 2 * 60 * 1000,
};

export type AiRetentionOutcome = {
  degraded: boolean;
  runsDeleted: number;
  promptsCleared: number;
  conversationsDeleted: number;
};

const FINISHED: readonly string[] = ["succeeded", "failed", "cancelled"];

type Pass = { now: Date; limits: AiRetentionLimits; deadline: number };

const cutoffOf = (pass: Pass, days: number) =>
  new Date(pass.now.getTime() - days * DAY_MS);

async function deleteOldRuns(
  workspaceId: string,
  days: number,
  pass: Pass,
): Promise<number> {
  const cutoff = cutoffOf(pass, days);
  let deleted = 0;
  while (Date.now() < pass.deadline) {
    // ai_run_workspace_created_idx serves the inner select.
    const result = await db.execute(sql`
      delete from ${aiRunTable}
      where ${aiRunTable.id} in (
        select ${aiRunTable.id} from ${aiRunTable}
        where ${aiRunTable.workspaceId} = ${workspaceId}
          and ${aiRunTable.createdAt} < ${cutoff}
          and ${aiRunTable.status} in (${sql.join(
            FINISHED.map((status) => sql`${status}`),
            sql`, `,
          )})
        limit ${pass.limits.batch}
      )
    `);
    const count = result.rowCount ?? 0;
    deleted += count;
    if (count < pass.limits.batch) break;
  }
  return deleted;
}

/**
 * Clears stored prompts of finished runs queued before the cutoff. Runs are
 * visited once, oldest first: prompts_cleared_to remembers how far a pass
 * got, so the next one starts there instead of reading every old run again.
 * A run that is still working needs its request, so the pass stops at the
 * first one and returns to it later.
 */
async function clearOldPrompts(
  workspaceId: string,
  days: number,
  clearedTo: Date | null,
  pass: Pass,
): Promise<number> {
  const cutoff = cutoffOf(pass, days);
  // The cursor keeps the database's own timestamp text: a JavaScript date
  // drops the microseconds, and the next batch would start too early.
  let cursor: { at: string; id: string } | null = null;
  let reached: SQL | null = null;
  let cleared = 0;
  while (Date.now() < pass.deadline) {
    const after: SQL | undefined = cursor
      ? sql`(${aiRunTable.createdAt}, ${aiRunTable.id}) > (${cursor.at}::timestamptz, ${cursor.id})`
      : clearedTo
        ? gte(aiRunTable.createdAt, clearedTo)
        : undefined;
    const batch: { id: string; at: string; status: string }[] = await db
      .select({
        id: aiRunTable.id,
        at: sql<string>`${aiRunTable.createdAt}::text`,
        status: aiRunTable.status,
      })
      .from(aiRunTable)
      .where(
        and(
          eq(aiRunTable.workspaceId, workspaceId),
          lt(aiRunTable.createdAt, cutoff),
          after,
        ),
      )
      .orderBy(aiRunTable.createdAt, aiRunTable.id)
      .limit(pass.limits.batch);
    const open = batch.findIndex((run) => !FINISHED.includes(run.status));
    const done = open === -1 ? batch : batch.slice(0, open);
    const last = done[done.length - 1];
    if (last) {
      const ids = done.map((run) => run.id);
      const runs = await db
        .update(aiRunTable)
        .set({ input: null })
        .where(and(inArray(aiRunTable.id, ids), isNotNull(aiRunTable.input)))
        .returning({ id: aiRunTable.id });
      const steps = await db
        .update(aiRunStepTable)
        .set({ outputText: null })
        .where(
          and(
            inArray(aiRunStepTable.runId, ids),
            isNotNull(aiRunStepTable.outputText),
          ),
        )
        .returning({ runId: aiRunStepTable.runId });
      cleared += new Set([
        ...runs.map((run) => run.id),
        ...steps.map((step) => step.runId),
      ]).size;
      cursor = { at: last.at, id: last.id };
      reached = sql`${last.at}::timestamptz`;
    }
    if (open !== -1) break;
    if (batch.length < pass.limits.batch) {
      // Everything before the cutoff is done.
      reached = sql`${cutoff}`;
      break;
    }
  }
  if (reached) {
    await db
      .update(workspaceAiSettingTable)
      // Not a settings change: updated_at stays as it is.
      .set({
        promptsClearedTo: reached,
        updatedAt: sql`${workspaceAiSettingTable.updatedAt}`,
      })
      .where(eq(workspaceAiSettingTable.workspaceId, workspaceId));
  }
  return cleared;
}

async function deleteOldConversations(
  workspaceId: string,
  days: number,
  pass: Pass,
): Promise<number> {
  const cutoff = cutoffOf(pass, days);
  let deleted = 0;
  while (Date.now() < pass.deadline) {
    // ai_conversation_owner_idx narrows the inner select to the workspace.
    const result = await db.execute(sql`
      delete from ${aiConversationTable}
      where ${aiConversationTable.id} in (
        select ${aiConversationTable.id} from ${aiConversationTable}
        where ${aiConversationTable.workspaceId} = ${workspaceId}
          and ${aiConversationTable.updatedAt} < ${cutoff}
        limit ${pass.limits.batch}
      )
    `);
    const count = result.rowCount ?? 0;
    deleted += count;
    if (count < pass.limits.batch) break;
  }
  return deleted;
}

async function retentionOnce(
  now: Date,
  limits: AiRetentionLimits,
): Promise<AiRetentionOutcome> {
  const outcome: AiRetentionOutcome = {
    degraded: false,
    runsDeleted: 0,
    promptsCleared: 0,
    conversationsDeleted: 0,
  };
  const rows = await db
    .select({
      workspaceId: workspaceAiSettingTable.workspaceId,
      runDays: workspaceAiSettingTable.runRetentionDays,
      promptDays: workspaceAiSettingTable.promptRetentionDays,
      conversationDays: workspaceAiSettingTable.conversationRetentionDays,
      promptsClearedTo: workspaceAiSettingTable.promptsClearedTo,
    })
    .from(workspaceAiSettingTable)
    .where(
      or(
        isNotNull(workspaceAiSettingTable.runRetentionDays),
        isNotNull(workspaceAiSettingTable.promptRetentionDays),
        isNotNull(workspaceAiSettingTable.conversationRetentionDays),
      ),
    );
  const pass: Pass = { now, limits, deadline: Date.now() + limits.budgetMs };
  for (const row of rows) {
    if (Date.now() >= pass.deadline) break;
    try {
      if (row.runDays) {
        outcome.runsDeleted += await deleteOldRuns(
          row.workspaceId,
          row.runDays,
          pass,
        );
      }
      if (row.promptDays) {
        outcome.promptsCleared += await clearOldPrompts(
          row.workspaceId,
          row.promptDays,
          row.promptsClearedTo,
          pass,
        );
      }
      if (row.conversationDays) {
        outcome.conversationsDeleted += await deleteOldConversations(
          row.workspaceId,
          row.conversationDays,
          pass,
        );
      }
    } catch (error) {
      // One workspace's failure must not stop the others.
      outcome.degraded = true;
      console.error("AI retention failed", {
        workspaceId: row.workspaceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (
    outcome.runsDeleted +
      outcome.promptsCleared +
      outcome.conversationsDeleted >
    0
  ) {
    console.log(
      `AI retention: ${outcome.runsDeleted} runs deleted, ${outcome.promptsCleared} runs' stored prompts cleared, ${outcome.conversationsDeleted} conversations deleted`,
    );
  }
  return outcome;
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export async function runAiRetention(
  now: Date = new Date(),
  limits: AiRetentionLimits = DEFAULT_AI_RETENTION_LIMITS,
): Promise<AiRetentionOutcome> {
  return withJobLease(
    AI_RETENTION_LEASE,
    () => retentionOnce(now, limits),
    () => ({
      degraded: false,
      runsDeleted: 0,
      promptsCleared: 0,
      conversationsDeleted: 0,
    }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
