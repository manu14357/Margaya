import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  scheduleSettingsTable,
  siteCalendarTable,
  siteTable,
  workCenterTable,
} from "../database/schema";
import { updateWorkspaceSettings } from "../workspace/controllers/workspace-settings";
import { publishCalendarChange } from "./changed";
import { loadCalendars, workCenterHours } from "./service";
import { weekMinutes } from "./windows";

/** The workspace's hours, each site's own, and what each work center gets. */
export async function readCalendars(workspaceId: string) {
  const calendars = await loadCalendars(db, workspaceId);
  const [hours, centers, sites] = await Promise.all([
    workCenterHours(db, { workspaceId, calendars }),
    db
      .select({ id: workCenterTable.id })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.workspaceId, workspaceId),
          eq(workCenterTable.active, true),
        ),
      ),
    db
      .select({ id: siteTable.id })
      .from(siteTable)
      .where(
        and(
          eq(siteTable.workspaceId, workspaceId),
          isNull(siteTable.archivedAt),
        ),
      ),
  ]);
  const { timezone, ...workspace } = calendars.workspace;
  const active = new Set(centers.map((center) => center.id));
  const open = new Set(sites.map((site) => site.id));
  return {
    workspace: { ...workspace, timeZone: timezone },
    sites: [...calendars.sites.values()]
      .filter((site) => open.has(site.id))
      .map((site) => ({
        id: site.id,
        name: site.name,
        timeZone: site.timezone,
        workingDays: site.workingDays,
        dayStart: site.dayStart,
        dayEnd: site.dayEnd,
        staffingRequired: site.staffingRequired,
        shifts: calendars.shifts
          .filter((shift) => !shift.siteId || shift.siteId === site.id)
          .map((shift) => ({ id: shift.id, name: shift.name })),
      })),
    workCenters: [...hours.values()]
      .filter((center) => active.has(center.id))
      .map((center) => ({
        id: center.id,
        name: center.name,
        site: center.siteId
          ? {
              id: center.siteId,
              name: calendars.sites.get(center.siteId)?.name ?? "",
            }
          : null,
        hoursFrom: center.from,
        hours: center.hours.map((hours, index) => ({
          name: center.shifts[index]?.name ?? null,
          start: hours.start,
          end: hours.end,
          breakMinutes: hours.breakMinutes,
          days: [...hours.days],
        })),
        weekMinutes: Math.round(weekMinutes(center)),
      })),
  };
}

export async function saveWorkspaceHours(input: {
  workspaceId: string;
  userId: string;
  workingDays?: number[];
  dayStart?: string;
  dayEnd?: string;
}): Promise<void> {
  const { workspaceId, userId, workingDays, dayStart, dayEnd } = input;
  // The workspace setting: repeating tasks, formulas and plans follow it.
  if (workingDays) {
    await updateWorkspaceSettings({ workspaceId, userId, workingDays });
  }
  if (dayStart || dayEnd) {
    const values = {
      ...(dayStart && { dayStart }),
      ...(dayEnd && { dayEnd }),
      updatedBy: userId,
    };
    await db
      .insert(scheduleSettingsTable)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({
        target: scheduleSettingsTable.workspaceId,
        set: { ...values, updatedAt: new Date() },
      });
  }
  await publishCalendarChange({
    workspaceId,
    userId,
    changed: [
      ...(workingDays ? ["workingDays"] : []),
      ...(dayStart || dayEnd ? ["workingHours"] : []),
    ],
    siteId: null,
  });
}

/** A live site of the workspace, or 404. */
export async function assertSite(
  workspaceId: string,
  siteId: string,
): Promise<void> {
  const [site] = await db
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(
        eq(siteTable.id, siteId),
        eq(siteTable.workspaceId, workspaceId),
        isNull(siteTable.archivedAt),
      ),
    )
    .limit(1);
  if (!site) throw new HTTPException(404, { message: "Site not found" });
}

export async function saveSiteCalendar(input: {
  workspaceId: string;
  userId: string;
  siteId: string;
  patch: {
    workingDays?: number[] | null;
    dayStart?: string | null;
    dayEnd?: string | null;
    staffingRequired?: boolean | null;
  };
}): Promise<void> {
  const { workspaceId, userId, siteId, patch } = input;
  await assertSite(workspaceId, siteId);
  const values = { ...patch, updatedBy: userId };
  await db
    .insert(siteCalendarTable)
    .values({ siteId, workspaceId, ...values })
    .onConflictDoUpdate({
      target: siteCalendarTable.siteId,
      set: { ...values, updatedAt: new Date() },
    });
  await publishCalendarChange({
    workspaceId,
    userId,
    changed: Object.keys(patch),
    siteId,
  });
}
