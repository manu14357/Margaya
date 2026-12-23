import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  memberProfileTable,
  shiftTable,
  siteTable,
  staffingAssignmentTable,
  workCenterShiftTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { isUniqueViolation, requiredLine } from "../supplier/clean";
import { publishPeopleChange } from "./platform";
import { MAX_NAME, MAX_SHIFTS, PEOPLE_RECORD_EVENTS } from "./types";

// Shifts: plain start and end times on chosen weekdays, for one site or for
// all. An end at or before the start is on the next day. A shift someone
// uses is turned off, never deleted.

export const SHIFT_NOT_FOUND = "Shift not found in this workspace";
export const WORK_CENTER_NOT_FOUND = "Work center not found in this workspace";
const NAME_TAKEN = "Another shift of this site already has this name";
const DAY_MINUTES = 24 * 60;

type Caller = { workspaceId: string; userId: string };
export type ShiftInput = {
  name: string;
  siteId?: string | null;
  /** HH:MM. */
  startTime: string;
  endTime: string;
  breakMinutes?: number;
  /** 0 Sunday to 6 Saturday. */
  days: number[];
  active?: boolean;
};

const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** How long a shift lasts from start to end, its break included. */
export function shiftMinutes(shift: {
  startTime: string;
  endTime: string;
}): number {
  const length = minutesOf(shift.endTime) - minutesOf(shift.startTime);
  return length > 0 ? length : length + DAY_MINUTES;
}

const columns = {
  id: shiftTable.id,
  name: shiftTable.name,
  siteId: shiftTable.siteId,
  siteName: siteTable.name,
  startTime: shiftTable.startTime,
  endTime: shiftTable.endTime,
  breakMinutes: shiftTable.breakMinutes,
  days: shiftTable.days,
  active: shiftTable.active,
};

export async function listShifts(workspaceId: string) {
  const rows = await db
    .select({
      ...columns,
      people: sql<number>`(select count(*)::int from ${memberProfileTable} where ${memberProfileTable.shiftId} = ${shiftTable.id})`,
    })
    .from(shiftTable)
    .leftJoin(siteTable, eq(siteTable.id, shiftTable.siteId))
    .where(eq(shiftTable.workspaceId, workspaceId))
    .orderBy(asc(shiftTable.startTime), asc(shiftTable.name));
  return rows.map(({ siteId, siteName, ...row }) => ({
    ...row,
    site: siteId ? { id: siteId, name: siteName ?? "" } : null,
    /** Without the break. */
    workMinutes: shiftMinutes(row) - row.breakMinutes,
  }));
}

export async function assertShift(
  executor: Executor,
  workspaceId: string,
  shiftId: string,
) {
  const [row] = await executor
    .select()
    .from(shiftTable)
    .where(
      and(eq(shiftTable.id, shiftId), eq(shiftTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: SHIFT_NOT_FOUND });
  return row;
}

async function checked(
  executor: Executor,
  workspaceId: string,
  input: Partial<ShiftInput>,
  current: { startTime: string; endTime: string; breakMinutes: number } | null,
) {
  const values: Partial<typeof shiftTable.$inferInsert> = {
    ...(input.startTime !== undefined && { startTime: input.startTime }),
    ...(input.endTime !== undefined && { endTime: input.endTime }),
    ...(input.breakMinutes !== undefined && {
      breakMinutes: input.breakMinutes,
    }),
    ...(input.active !== undefined && { active: input.active }),
  };
  if (input.name !== undefined) {
    values.name = requiredLine(input.name, "name", MAX_NAME);
  }
  if (input.days !== undefined) {
    values.days = [...new Set(input.days)].sort((a, b) => a - b);
  }
  if (input.siteId !== undefined) {
    if (input.siteId) await assertSite(executor, workspaceId, input.siteId);
    values.siteId = input.siteId;
  }
  const times = { ...current, ...values };
  if (
    times.startTime &&
    times.endTime &&
    (times.breakMinutes ?? 0) >=
      shiftMinutes({ startTime: times.startTime, endTime: times.endTime })
  ) {
    throw new HTTPException(422, {
      message: "The break is longer than the shift",
    });
  }
  return values;
}

/** 404 unless the site is the workspace's. */
export async function assertSite(
  executor: Executor,
  workspaceId: string,
  siteId: string,
) {
  const [site] = await executor
    .select({ id: siteTable.id, name: siteTable.name })
    .from(siteTable)
    .where(
      and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!site) throw new HTTPException(404, { message: "Site not found" });
  return site;
}

function rethrow(error: unknown): never {
  if (isUniqueViolation(error, "shift_workspace_site_name_unique")) {
    throw new HTTPException(409, { message: NAME_TAKEN });
  }
  throw error;
}

async function announce(
  caller: Caller,
  change: "created" | "updated" | "deleted" | "work_center",
  about: { id: string; name: string },
) {
  await publishPeopleChange({
    workspaceId: caller.workspaceId,
    recordType: "people",
    recordId: about.id,
  });
  await publishEvent(PEOPLE_RECORD_EVENTS.shiftChanged, {
    ...caller,
    ...(change === "work_center"
      ? { workCenterId: about.id }
      : { shiftId: about.id }),
    name: about.name,
    change,
  });
}

export async function createShift(caller: Caller, input: ShiftInput) {
  const { workspaceId } = caller;
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(shiftTable)
    .where(eq(shiftTable.workspaceId, workspaceId));
  if (count >= MAX_SHIFTS) {
    throw new HTTPException(422, {
      message: `A workspace has at most ${MAX_SHIFTS} shifts`,
    });
  }
  const values = await checked(db, workspaceId, input, null);
  const [row] = await db
    .insert(shiftTable)
    .values({
      ...values,
      workspaceId,
      name: values.name ?? "",
      startTime: input.startTime,
      endTime: input.endTime,
      days: values.days ?? [],
    })
    .returning()
    .catch(rethrow);
  if (!row) throw new Error("The shift was not saved");
  await announce(caller, "created", row);
  return row.id;
}

export async function updateShift(
  caller: Caller,
  shiftId: string,
  input: Partial<ShiftInput>,
) {
  const { workspaceId } = caller;
  const row = await db
    .transaction(async (tx) => {
      const current = await assertShift(tx, workspaceId, shiftId);
      const values = await checked(tx, workspaceId, input, current);
      if (Object.keys(values).length === 0) return current;
      const [updated] = await tx
        .update(shiftTable)
        .set(values)
        .where(eq(shiftTable.id, shiftId))
        .returning();
      // A work center runs only shifts of its own site.
      if (values.siteId) {
        await tx.delete(workCenterShiftTable).where(
          and(
            eq(workCenterShiftTable.shiftId, shiftId),
            inArray(
              workCenterShiftTable.workCenterId,
              tx
                .select({ id: workCenterTable.id })
                .from(workCenterTable)
                .where(
                  and(
                    eq(workCenterTable.workspaceId, workspaceId),
                    sql`${workCenterTable.siteId} is distinct from ${values.siteId}`,
                  ),
                ),
            ),
          ),
        );
      }
      return updated ?? current;
    })
    .catch(rethrow);
  await announce(caller, "updated", row);
}

export async function deleteShift(caller: Caller, shiftId: string) {
  const { workspaceId } = caller;
  const row = await db.transaction(async (tx) => {
    const current = await assertShift(tx, workspaceId, shiftId);
    const {
      rows: [used],
    } = await tx.execute<{ used: boolean }>(sql`select
      exists (select 1 from ${memberProfileTable} where ${memberProfileTable.shiftId} = ${shiftId})
      or exists (select 1 from ${workCenterShiftTable} where ${workCenterShiftTable.shiftId} = ${shiftId})
      or exists (select 1 from ${staffingAssignmentTable} where ${staffingAssignmentTable.shiftId} = ${shiftId})
      as used`);
    if (used?.used) {
      throw new HTTPException(409, {
        message:
          "People, work centers or plans still use this shift. Turn it off instead.",
      });
    }
    await tx.delete(shiftTable).where(eq(shiftTable.id, shiftId));
    return current;
  });
  await announce(caller, "deleted", row);
}

/** Each active work center with its own shifts; none: every shift of its site. */
export async function listWorkCenterShifts(workspaceId: string) {
  const [centers, links] = await Promise.all([
    db
      .select({
        id: workCenterTable.id,
        name: workCenterTable.name,
        siteId: workCenterTable.siteId,
        siteName: siteTable.name,
      })
      .from(workCenterTable)
      .leftJoin(siteTable, eq(siteTable.id, workCenterTable.siteId))
      .where(
        and(
          eq(workCenterTable.workspaceId, workspaceId),
          eq(workCenterTable.active, true),
        ),
      )
      .orderBy(asc(workCenterTable.name)),
    db
      .select({
        workCenterId: workCenterShiftTable.workCenterId,
        shiftId: workCenterShiftTable.shiftId,
      })
      .from(workCenterShiftTable)
      .where(eq(workCenterShiftTable.workspaceId, workspaceId)),
  ]);
  return centers.map(({ siteId, siteName, ...center }) => ({
    ...center,
    site: siteId ? { id: siteId, name: siteName ?? "" } : null,
    shiftIds: links
      .filter((link) => link.workCenterId === center.id)
      .map((link) => link.shiftId),
  }));
}

export async function setWorkCenterShifts(
  caller: Caller,
  workCenterId: string,
  shiftIds: readonly string[],
) {
  const { workspaceId } = caller;
  const wanted = [...new Set(shiftIds)];
  const center = await db.transaction(async (tx) => {
    const [found] = await tx
      .select({
        id: workCenterTable.id,
        name: workCenterTable.name,
        siteId: workCenterTable.siteId,
      })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.id, workCenterId),
          eq(workCenterTable.workspaceId, workspaceId),
        ),
      )
      .for("update");
    if (!found) {
      throw new HTTPException(404, { message: WORK_CENTER_NOT_FOUND });
    }
    for (const shiftId of wanted) {
      const shift = await assertShift(tx, workspaceId, shiftId);
      if (shift.siteId && shift.siteId !== found.siteId) {
        throw new HTTPException(422, {
          message: `"${shift.name}" is a shift of another site`,
        });
      }
    }
    await tx
      .delete(workCenterShiftTable)
      .where(eq(workCenterShiftTable.workCenterId, workCenterId));
    if (wanted.length > 0) {
      await tx
        .insert(workCenterShiftTable)
        .values(
          wanted.map((shiftId) => ({ workCenterId, shiftId, workspaceId })),
        );
    }
    return found;
  });
  await announce(caller, "work_center", center);
}
