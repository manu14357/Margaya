import { and, eq, inArray } from "drizzle-orm";
import { closedDays } from "../calendar/service";
import { shiftTable, siteTable, workspaceTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { absencesBetween, workProfiles } from "../people/service";
import { loadPeopleSettings } from "../people/settings";
import { resolveTimezone } from "../utils/zoned-date";
import type { Schedule } from "./day";

// When people work, for attendance and the time weeks: their shift in their
// site's time zone, holidays and days away. A person without a shift has the
// workspace's week, spread over its working days.

/** The schedule of each person between two days, read once for all. */
export async function loadSchedules(
  executor: Executor,
  input: {
    workspaceId: string;
    userIds: readonly string[];
    from: string;
    to: string;
  },
): Promise<Map<string, Schedule>> {
  const { workspaceId, userIds, from, to } = input;
  if (userIds.length === 0) return new Map();
  const [workspace] = await executor
    .select({
      timezone: workspaceTable.timezone,
      workingDays: workspaceTable.workingDays,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const settings = await loadPeopleSettings(executor, workspaceId);
  const profiles = await workProfiles(executor, workspaceId, userIds);
  const absences = await absencesBetween(executor, input);
  const of = (key: "siteId" | "shiftId") => [
    ...new Set([...profiles.values()].flatMap((profile) => profile[key] ?? [])),
  ];
  const shiftIds = of("shiftId");
  const siteIds = of("siteId");
  const shifts = new Map(
    (shiftIds.length === 0
      ? []
      : await executor
          .select()
          .from(shiftTable)
          .where(
            and(
              eq(shiftTable.workspaceId, workspaceId),
              inArray(shiftTable.id, shiftIds),
            ),
          )
    ).map((shift) => [shift.id, shift]),
  );
  const zones = new Map(
    (siteIds.length === 0
      ? []
      : await executor
          .select({ id: siteTable.id, timezone: siteTable.timezone })
          .from(siteTable)
          .where(
            and(
              eq(siteTable.workspaceId, workspaceId),
              inArray(siteTable.id, siteIds),
            ),
          )
    ).map((site) => [site.id, site.timezone]),
  );
  const closed = new Map<string | null, Set<string>>();
  for (const siteId of [null, ...siteIds]) {
    closed.set(
      siteId,
      await closedDays(executor, { workspaceId, siteId, from, to }),
    );
  }
  return new Map(
    userIds.map((userId) => {
      const profile = profiles.get(userId);
      const siteId = profile?.siteId ?? null;
      return [
        userId,
        {
          timezone: resolveTimezone(
            (siteId && zones.get(siteId)) || workspace?.timezone,
          ),
          shift: (profile?.shiftId && shifts.get(profile.shiftId)) || null,
          weeklyHours: Number(profile?.weeklyHours ?? settings.weeklyHours),
          workingDays: workspace?.workingDays ?? [1, 2, 3, 4, 5],
          overtimePer: settings.overtimePer,
          closed: closed.get(siteId) ?? new Set(),
          away: absences.filter((absence) => absence.userId === userId),
        },
      ];
    }),
  );
}
