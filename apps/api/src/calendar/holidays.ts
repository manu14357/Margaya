import { and, asc, eq, isNull, notInArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  siteTable,
  workspaceHolidayTable,
  workspaceTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { refreshScheduledRuns } from "../task-recurrence/calendar";
import { MAX_WORKSPACE_HOLIDAYS } from "../task-recurrence/rule";
import type { Transaction } from "../utils/posting";
import { publishCalendarChange } from "./changed";

// Days off with a name. The workspace's own list of dates (workspace.holidays)
// and the rows without a site always say the same: repeating tasks, formula
// fields and maintenance plans read the list, so every writer goes through
// here or calls syncHolidays.

const holidays = workspaceHolidayTable;
const everywhere = (workspaceId: string) =>
  and(eq(holidays.workspaceId, workspaceId), isNull(holidays.siteId));
const dayOf = (workspaceId: string, siteId: string | null, day: string) =>
  and(
    eq(holidays.workspaceId, workspaceId),
    eq(holidays.day, day),
    siteId ? eq(holidays.siteId, siteId) : isNull(holidays.siteId),
  );

/**
 * After the workspace's list of dates was written: the same days get a row
 * and the others lose theirs. Names of days that stay are kept; a new day
 * has none, and the screens show a standard text.
 */
export async function syncHolidays(
  tx: Transaction,
  workspaceId: string,
  days: readonly string[],
): Promise<void> {
  await tx
    .delete(holidays)
    .where(
      and(
        everywhere(workspaceId),
        days.length > 0 ? notInArray(holidays.day, [...days]) : undefined,
      ),
    );
  if (days.length === 0) return;
  await tx
    .insert(holidays)
    .values(days.map((day) => ({ workspaceId, day, name: "" })))
    .onConflictDoNothing();
}

export async function listHolidays(workspaceId: string) {
  const [[workspace], rows] = await Promise.all([
    db
      .select({ holidays: workspaceTable.holidays })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, workspaceId))
      .limit(1),
    db
      .select({
        day: holidays.day,
        name: holidays.name,
        siteId: holidays.siteId,
        siteName: siteTable.name,
      })
      .from(holidays)
      .leftJoin(siteTable, eq(siteTable.id, holidays.siteId))
      .where(eq(holidays.workspaceId, workspaceId))
      .orderBy(asc(holidays.day), asc(siteTable.name)),
  ]);
  const named = new Set(
    rows.filter((row) => !row.siteId).map((row) => row.day),
  );
  return [
    ...rows.map(({ day, name, siteId, siteName }) => ({
      day,
      name,
      site: siteId ? { id: siteId, name: siteName ?? "" } : null,
    })),
    // Set in the workspace settings before days had names.
    ...(workspace?.holidays ?? [])
      .filter((day) => !named.has(day))
      .map((day) => ({ day, name: "", site: null })),
  ].sort((a, b) => a.day.localeCompare(b.day));
}

async function lockWorkspaceDays(tx: Transaction, workspaceId: string) {
  const [workspace] = await tx
    .select({ holidays: workspaceTable.holidays })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .for("update");
  if (!workspace)
    throw new HTTPException(404, { message: "Workspace not found" });
  return workspace.holidays;
}

/** The workspace's list without one change too many: 500 days at most. */
async function writeDays(
  tx: Transaction,
  workspaceId: string,
  days: readonly string[],
) {
  if (days.length > MAX_WORKSPACE_HOLIDAYS) {
    throw new HTTPException(422, {
      message: `At most ${MAX_WORKSPACE_HOLIDAYS} holidays`,
    });
  }
  const list = [...new Set(days)].sort();
  await tx
    .update(workspaceTable)
    .set({ holidays: list })
    .where(eq(workspaceTable.id, workspaceId));
  await syncHolidays(tx, workspaceId, list);
}

type Place = { workspaceId: string; siteId: string | null; userId: string };

async function changed(input: Place, listMoved: boolean) {
  const { workspaceId, siteId, userId } = input;
  if (listMoved) {
    await refreshScheduledRuns(workspaceId);
    // Formula fields and open settings pages count business days.
    await publishEvent("workspace.settings_updated", {
      workspaceId,
      userId,
      changed: ["holidays"],
    });
  }
  await publishCalendarChange({
    workspaceId,
    userId,
    changed: ["holidays"],
    siteId,
  });
}

/** Adds a day off, or gives the one that is there another name. */
export async function putHoliday(
  input: Place & { day: string; name: string },
): Promise<void> {
  const { workspaceId, siteId, userId, day } = input;
  const name = input.name.trim();
  let listMoved = false;
  await db.transaction(async (tx) => {
    const days = await lockWorkspaceDays(tx, workspaceId);
    if (siteId === null && !days.includes(day)) {
      listMoved = true;
      await writeDays(tx, workspaceId, [...days, day]);
    }
    // The lock above keeps two writers apart.
    const renamed = await tx
      .update(holidays)
      .set({ name, updatedAt: new Date() })
      .where(dayOf(workspaceId, siteId, day))
      .returning({ id: holidays.id });
    if (renamed.length === 0) {
      await tx
        .insert(holidays)
        .values({ workspaceId, siteId, day, name, createdBy: userId });
    }
  });
  await changed(input, listMoved);
}

export async function removeHoliday(
  input: Place & { day: string },
): Promise<void> {
  const { workspaceId, siteId, day } = input;
  let listMoved = false;
  await db.transaction(async (tx) => {
    const days = await lockWorkspaceDays(tx, workspaceId);
    if (siteId === null && days.includes(day)) {
      listMoved = true;
      await writeDays(
        tx,
        workspaceId,
        days.filter((one) => one !== day),
      );
      return;
    }
    const removed = await tx
      .delete(holidays)
      .where(dayOf(workspaceId, siteId, day))
      .returning({ id: holidays.id });
    if (removed.length === 0) {
      throw new HTTPException(404, { message: "No holiday on this day" });
    }
  });
  await changed(input, listMoved);
}
