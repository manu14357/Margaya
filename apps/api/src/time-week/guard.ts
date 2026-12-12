import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import {
  peopleSettingsTable,
  projectTable,
  taskTable,
  timeEntryTable,
  timeWeekTable,
  workspaceTable,
} from "../database/schema";
import { resolveTimezone } from "../utils/zoned-date";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";
import { weekOf } from "./week";

// Hours that were handed in or approved stay as they are. Every path that
// writes, moves or removes time asks here, whoever calls it: the web, an API
// key, MCP, a timer, the floor, the trash. Stopping a timer never asks: a
// week with a running timer can't be handed in.
//
// Holds only while the People app is on and its weeks are signed off.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<Transaction, "select">;

// pg_advisory_xact_lock class of one person's weeks in one workspace, so a
// week can't be handed in while time is being added to it. Taken after the
// work orders and before the timers (time-entry/timer.ts).
const WEEK_LOCK = 1571;

const SIGNED = ["submitted", "approved"] as const;

export function lockWeeks(
  tx: Transaction,
  workspaceId: string,
  userId: string,
) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(${WEEK_LOCK}::integer, hashtext(${`${workspaceId}:${userId}`}))`,
  );
}

/** The time zone of a workspace that signs weeks off, else null. */
async function signOffZone(
  executor: Reader,
  workspaceId: string,
): Promise<string | null> {
  const [row] = await executor
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .innerJoin(
      peopleSettingsTable,
      eq(peopleSettingsTable.workspaceId, workspaceTable.id),
    )
    .where(
      and(
        eq(workspaceTable.id, workspaceId),
        eq(peopleSettingsTable.weekSignOff, true),
        workspaceAppEnabledCondition("people", workspaceTable.id),
      ),
    )
    .limit(1);
  return row ? resolveTimezone(row.timezone) : null;
}

const CLOSED = {
  submitted:
    "This week is handed in for approval. Take it back, or have it sent back, to change its hours.",
  approved:
    "This week is approved, so its hours stay. Whoever approves it can correct them or open the week again.",
} as const;

type Moments = { workspaceId: string; userId: string; at: readonly Date[] };

async function signedStatus(
  executor: Reader,
  timezone: string,
  { workspaceId, userId, at }: Moments,
) {
  const [week] = await executor
    .select({ status: timeWeekTable.status })
    .from(timeWeekTable)
    .where(
      and(
        eq(timeWeekTable.workspaceId, workspaceId),
        eq(timeWeekTable.userId, userId),
        inArray(timeWeekTable.weekStart, [
          ...new Set(at.map((moment) => weekOf(moment, timezone))),
        ]),
        inArray(timeWeekTable.status, [...SIGNED]),
      ),
    )
    .orderBy(timeWeekTable.status)
    .limit(1);
  return week ? (week.status === "approved" ? "approved" : "submitted") : null;
}

/** Whether one of these moments is in a signed week; nothing is locked. */
export async function weekIsSigned(executor: Reader, input: Moments) {
  const timezone = await signOffZone(executor, input.workspaceId);
  return (
    timezone !== null &&
    (await signedStatus(executor, timezone, input)) !== null
  );
}

/** 409 when any of these moments is in a week that was handed in or approved. */
export async function assertWeekOpen(
  tx: Transaction,
  input: Omit<Moments, "userId"> & { userId: string | null },
): Promise<void> {
  const { workspaceId, userId, at } = input;
  // Machine time is no one's, and so in no one's week.
  if (!userId) return;
  const timezone = await signOffZone(tx, workspaceId);
  if (!timezone) return;
  await lockWeeks(tx, workspaceId, userId);
  const status = await signedStatus(tx, timezone, { workspaceId, userId, at });
  if (status) throw new HTTPException(409, { message: CLOSED[status] });
}

/** The same for time on a task, whose workspace is looked up. */
export async function assertWeekTakesTime(
  tx: Transaction,
  input: { taskId: string; userId: string | null; at: readonly Date[] },
): Promise<void> {
  if (!input.userId) return;
  const [task] = await tx
    .select({ workspaceId: projectTable.workspaceId })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, input.taskId))
    .limit(1);
  if (task) await assertWeekOpen(tx, { ...input, ...task });
}

/** Of these entries, the ones in a week that was handed in or approved. */
export async function signedEntryIds(
  executor: Reader,
  workspaceId: string,
  entries: readonly { id: string; userId: string | null; startTime: Date }[],
): Promise<Set<string>> {
  const people = [...new Set(entries.flatMap((entry) => entry.userId ?? []))];
  if (people.length === 0) return new Set();
  const timezone = await signOffZone(executor, workspaceId);
  if (!timezone) return new Set();
  const weeks = await executor
    .select({
      userId: timeWeekTable.userId,
      weekStart: timeWeekTable.weekStart,
    })
    .from(timeWeekTable)
    .where(
      and(
        eq(timeWeekTable.workspaceId, workspaceId),
        inArray(timeWeekTable.userId, people),
        inArray(timeWeekTable.status, [...SIGNED]),
      ),
    );
  const signed = new Set(
    weeks.map((week) => `${week.userId}:${week.weekStart}`),
  );
  return new Set(
    entries
      .filter((entry) =>
        signed.has(`${entry.userId}:${weekOf(entry.startTime, timezone)}`),
      )
      .map((entry) => entry.id),
  );
}

// ---- The trash ----

/** SQL: the task or project holds hours of a signed week, so it stays. */
function holdsSignedTime(on: SQL): SQL {
  return sql`exists (
    select 1 from ${timeEntryTable} as "held_entry"
    inner join ${taskTable} as "held_task" on "held_task"."id" = "held_entry"."task_id"
    inner join ${projectTable} as "held_project" on "held_project"."id" = "held_task"."project_id"
    inner join ${workspaceTable} as "held_workspace" on "held_workspace"."id" = "held_project"."workspace_id"
    inner join ${peopleSettingsTable} as "held_settings" on "held_settings"."workspace_id" = "held_workspace"."id" and "held_settings"."week_sign_off"
    inner join ${timeWeekTable} as "held_week" on "held_week"."workspace_id" = "held_workspace"."id"
      and "held_week"."user_id" = "held_entry"."user_id"
      and "held_week"."status" in ('submitted', 'approved')
      and "held_week"."week_start" = date_trunc('week', "held_entry"."start_time" at time zone 'UTC' at time zone "held_workspace"."timezone")::date
    where ${on} and ${workspaceAppEnabledCondition("people", sql`"held_workspace"."id"`)}
  )`;
}

export const taskHoldsSignedTime = holdsSignedTime(
  sql`"held_task"."id" = ${taskTable.id}`,
);
export const projectHoldsSignedTime = holdsSignedTime(
  sql`"held_project"."id" = ${projectTable.id}`,
);

const HELD =
  "has hours in a week that was handed in or approved, so it can't be deleted. Archive it, or have the week opened again first.";

/** 409 when one of the tasks holds hours of a signed week. */
export async function assertTasksFreeOfSignedTime(
  executor: Reader,
  taskIds: readonly string[],
): Promise<void> {
  if (taskIds.length === 0) return;
  const [held] = await executor
    .select({ title: taskTable.title })
    .from(taskTable)
    .where(and(inArray(taskTable.id, [...taskIds]), taskHoldsSignedTime))
    .limit(1);
  if (held)
    throw new HTTPException(409, { message: `"${held.title}" ${HELD}` });
}

/** The same for everything in a project. */
export async function assertProjectFreeOfSignedTime(
  executor: Reader,
  projectId: string,
): Promise<void> {
  const [held] = await executor
    .select({ name: projectTable.name })
    .from(projectTable)
    .where(and(eq(projectTable.id, projectId), projectHoldsSignedTime))
    .limit(1);
  if (held) throw new HTTPException(409, { message: `"${held.name}" ${HELD}` });
}
