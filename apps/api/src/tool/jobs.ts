import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import db from "../database";
import {
  toolCheckoutTable,
  toolTable,
  workspaceAppTable,
} from "../database/schema";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { notifySystem } from "../notification/system";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { memberIdsWith } from "../utils/member-ids-with";
import { TOOL_OVERDUE_NOTICE } from "./types";

// Tools not back by their due-back time: hourly, on one instance at a time
// (the job lease). Each hand-out is announced once per due time: the claim
// is a conditional update of overdue_notice_at, so two instances never both
// send it. The notice goes to the member who has the tool, else to whoever
// handed it out (a contractor or a work order has no inbox), and only while
// that person may still read tools.

export const TOOL_OVERDUE_LEASE = "tool-overdue";
const LEASE_MS = 10 * 60 * 1000;
const BATCH = 200;

export type ToolOverdueOutcome = { notified: number };

async function noticeOnce(now: Date): Promise<ToolOverdueOutcome> {
  const rows = await db
    .select({
      id: toolCheckoutTable.id,
      workspaceId: toolCheckoutTable.workspaceId,
      toolId: toolCheckoutTable.toolId,
      userId: toolCheckoutTable.userId,
      checkedOutBy: toolCheckoutTable.checkedOutBy,
      dueBackAt: toolCheckoutTable.dueBackAt,
      number: toolTable.number,
      name: toolTable.name,
    })
    .from(toolCheckoutTable)
    .innerJoin(toolTable, eq(toolTable.id, toolCheckoutTable.toolId))
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, toolCheckoutTable.workspaceId),
        eq(workspaceAppTable.appKey, MAINTENANCE_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(
      and(
        isNull(toolCheckoutTable.returnedAt),
        isNotNull(toolCheckoutTable.dueBackAt),
        sql`${toolCheckoutTable.dueBackAt} < ${now}::timestamptz`,
        sql`${toolCheckoutTable.overdueNoticeAt} is distinct from ${toolCheckoutTable.dueBackAt}`,
      ),
    )
    .limit(BATCH);

  let notified = 0;
  const readers = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.dueBackAt) continue;
    const [claimed] = await db
      .update(toolCheckoutTable)
      .set({ overdueNoticeAt: row.dueBackAt })
      .where(
        and(
          eq(toolCheckoutTable.id, row.id),
          isNull(toolCheckoutTable.returnedAt),
          eq(toolCheckoutTable.dueBackAt, row.dueBackAt),
          sql`${toolCheckoutTable.overdueNoticeAt} is distinct from ${toolCheckoutTable.dueBackAt}`,
        ),
      )
      .returning({ id: toolCheckoutTable.id });
    if (!claimed) continue;
    let allowed = readers.get(row.workspaceId);
    if (!allowed) {
      allowed = await memberIdsWith(row.workspaceId, { tool: ["read"] });
      readers.set(row.workspaceId, allowed);
    }
    const recipient = [row.userId, row.checkedOutBy].find(
      (id) => id && allowed.includes(id),
    );
    if (!recipient) continue;
    await notifySystem({
      userId: recipient,
      type: TOOL_OVERDUE_NOTICE,
      // English fallbacks for email and digests; the web renders the type.
      title: `Tool not back yet: ${row.number} ${row.name}`,
      content:
        row.userId === recipient
          ? "Bring it back to the crib, or ask for more time."
          : "The tool you handed out is past its due-back time.",
      eventData: {
        workspaceId: row.workspaceId,
        toolId: row.toolId,
        toolNumber: row.number,
        toolName: row.name,
        holder: row.userId === recipient,
      },
      resourceId: row.workspaceId,
      resourceType: "workspace",
      actorId: null,
    });
    notified += 1;
  }
  return { notified };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runToolOverdueNotices(now: Date = new Date()) {
  return withJobLease(
    TOOL_OVERDUE_LEASE,
    () => noticeOnce(now),
    () => ({ notified: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
