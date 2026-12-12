import { eq } from "drizzle-orm";
import db from "../database";
import { peopleSettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { publishPeopleChange } from "./platform";
import { PEOPLE_RECORD_EVENTS } from "./types";

// The People app's settings, read by attendance, the time weeks and the
// skill notices as well.

export type PeopleSettings = {
  weeklyHours: string;
  attendance: boolean;
  forgotClockOutHours: number;
  weekSignOff: boolean;
  skillNoticeDays: number;
  /** "week": what a week went past its hours; "day": each day on its own. */
  overtimePer: "week" | "day";
};

const FIELDS = [
  "weeklyHours",
  "attendance",
  "forgotClockOutHours",
  "weekSignOff",
  "skillNoticeDays",
  "overtimePer",
] as const satisfies readonly (keyof PeopleSettings)[];

const DEFAULTS: PeopleSettings = {
  weeklyHours: "40.00",
  attendance: false,
  forgotClockOutHours: 12,
  weekSignOff: false,
  skillNoticeDays: 30,
  overtimePer: "week",
};

export async function loadPeopleSettings(
  executor: Executor,
  workspaceId: string,
): Promise<PeopleSettings> {
  const [row] = await executor
    .select({
      weeklyHours: peopleSettingsTable.weeklyHours,
      attendance: peopleSettingsTable.attendance,
      forgotClockOutHours: peopleSettingsTable.forgotClockOutHours,
      weekSignOff: peopleSettingsTable.weekSignOff,
      skillNoticeDays: peopleSettingsTable.skillNoticeDays,
      overtimePer: peopleSettingsTable.overtimePer,
    })
    .from(peopleSettingsTable)
    .where(eq(peopleSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row ?? DEFAULTS;
}

export async function updatePeopleSettings(
  caller: { workspaceId: string; userId: string },
  patch: Partial<PeopleSettings>,
): Promise<PeopleSettings> {
  const { workspaceId, userId } = caller;
  const changed = await db.transaction(async (tx) => {
    await tx
      .insert(peopleSettingsTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    await tx
      .select({ workspaceId: peopleSettingsTable.workspaceId })
      .from(peopleSettingsTable)
      .where(eq(peopleSettingsTable.workspaceId, workspaceId))
      .for("update");
    const before = await loadPeopleSettings(tx, workspaceId);
    const fields = FIELDS.filter((field) =>
      field === "weeklyHours"
        ? patch.weeklyHours !== undefined &&
          Number(patch.weeklyHours) !== Number(before.weeklyHours)
        : patch[field] !== undefined && patch[field] !== before[field],
    );
    if (fields.length > 0) {
      await tx
        .update(peopleSettingsTable)
        .set({ ...patch, updatedBy: userId, updatedAt: new Date() })
        .where(eq(peopleSettingsTable.workspaceId, workspaceId));
    }
    return fields;
  });
  if (changed.length > 0) {
    await publishPeopleChange({
      workspaceId,
      recordType: "people",
      recordId: workspaceId,
    });
    await publishEvent(PEOPLE_RECORD_EVENTS.settingsChanged, {
      ...caller,
      changed,
    });
  }
  return loadPeopleSettings(db, workspaceId);
}
