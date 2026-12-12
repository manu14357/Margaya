import { workspaceKindOf } from "@margaya/apps";
import { and, eq, isNotNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { syncHolidays } from "../../calendar/holidays";
import db from "../../database";
import { pageTable, workspaceTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { refreshScheduledRuns } from "../../task-recurrence/calendar";
import {
  isValidTimezone,
  normalizeTimezone,
  resolveTimezone,
} from "../../utils/timezone";
import {
  type MemberEmailVisibility,
  memberEmailVisibilityOf,
} from "../member-emails";

export const INVALID_TIMEZONE = "Unknown time zone";

export async function getWorkspaceSettings(workspaceId: string) {
  const [row] = await db
    .select({
      timezone: workspaceTable.timezone,
      allowPublicPages: workspaceTable.allowPublicPages,
      allowA2a: workspaceTable.allowA2a,
      workingDays: workspaceTable.workingDays,
      holidays: workspaceTable.holidays,
      memberEmailVisibility: workspaceTable.memberEmailVisibility,
      kind: workspaceTable.kind,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Workspace not found" });
  return {
    timezone: resolveTimezone(row.timezone),
    allowPublicPages: row.allowPublicPages,
    allowA2a: row.allowA2a,
    workingDays: row.workingDays,
    holidays: row.holidays,
    memberEmailVisibility: memberEmailVisibilityOf(row.memberEmailVisibility),
    // Read-only here: the type changes through workspace/kind.ts.
    kind: workspaceKindOf(row.kind),
  };
}

function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export async function updateWorkspaceSettings({
  workspaceId,
  userId,
  timezone,
  allowPublicPages,
  allowA2a,
  workingDays,
  holidays,
  memberEmailVisibility,
}: {
  workspaceId: string;
  userId: string;
  timezone?: string;
  allowPublicPages?: boolean;
  allowA2a?: boolean;
  workingDays?: number[];
  holidays?: string[];
  memberEmailVisibility?: MemberEmailVisibility;
}) {
  if (timezone !== undefined && !isValidTimezone(timezone)) {
    throw new HTTPException(400, { message: INVALID_TIMEZONE });
  }
  const before = await getWorkspaceSettings(workspaceId);
  const next = {
    timezone:
      timezone === undefined ? before.timezone : normalizeTimezone(timezone),
    allowPublicPages: allowPublicPages ?? before.allowPublicPages,
    allowA2a: allowA2a ?? before.allowA2a,
    workingDays: workingDays
      ? [...new Set(workingDays)].sort((a, b) => a - b)
      : before.workingDays,
    holidays: holidays ? [...new Set(holidays)].sort() : before.holidays,
    memberEmailVisibility:
      memberEmailVisibility ?? before.memberEmailVisibility,
  };
  const calendarChanged = (["workingDays", "holidays"] as const).filter(
    (key) => !sameList<number | string>(before[key], next[key]),
  );
  const changed = [
    ...(
      [
        "timezone",
        "allowPublicPages",
        "allowA2a",
        "memberEmailVisibility",
      ] as const
    ).filter((key) => before[key] !== next[key]),
    ...calendarChanged,
  ];
  if (changed.length === 0) return before;

  const revokedPageIds = await db.transaction(async (tx) => {
    await tx
      .update(workspaceTable)
      .set(next)
      .where(eq(workspaceTable.id, workspaceId));
    if (calendarChanged.includes("holidays")) {
      await syncHolidays(tx, workspaceId, next.holidays);
    }
    if (next.allowPublicPages) return [];
    // Turning public pages off revokes every link; publishing again issues
    // new ones.
    const revoked = await tx
      .update(pageTable)
      .set({ publicToken: null, publishedAt: null, publishedById: null })
      .where(
        and(
          eq(pageTable.workspaceId, workspaceId),
          isNotNull(pageTable.publicToken),
        ),
      )
      .returning({ id: pageTable.id });
    return revoked.map((row) => row.id);
  });

  // A scheduled repeat that skips non-working days is created on the day
  // its occurrence lands on, which the calendar just moved.
  if (calendarChanged.length > 0) await refreshScheduledRuns(workspaceId);

  await publishEvent("workspace.settings_updated", {
    workspaceId,
    userId,
    changed,
  });
  if (changed.includes("allowPublicPages")) {
    await publishEvent("workspace.public_pages_changed", {
      workspaceId,
      userId,
      allowPublicPages: next.allowPublicPages,
      revokedPageIds,
    });
  }
  return { ...next, kind: before.kind };
}
