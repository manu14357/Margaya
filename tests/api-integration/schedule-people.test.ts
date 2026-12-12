import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  inventoryItemSettingsTable,
  machineSourceTable,
  maintenanceOrderTable,
  memberAbsenceTable,
  memberProfileTable,
  memberSkillTable,
  scheduleSettingsTable,
  shiftTable,
  skillRequirementTable,
  skillTable,
  staffingAssignmentTable,
  workCenterTable,
  workOrderOperationTable,
  workspaceHolidayTable,
  workspaceTable,
} from "../../apps/api/src/database/schema";
import { lateOrdersOf } from "../../apps/api/src/schedule/digest";
import { planLeftBehind, planNightly } from "../../apps/api/src/schedule/jobs";
import { resetTestDatabase } from "./helpers/database";
import { type Json, ok, refused } from "./helpers/production-floor";
import {
  DAY,
  dayFromNow,
  HOUR,
  plannedOrder,
  scheduleScene,
} from "./helpers/schedule";

// What bends the plan: calendars, people, skills, maintenance and material.

beforeEach(async () => {
  await resetTestDatabase();
});

const at = (value: string) => Date.parse(value);

describe("calendars", () => {
  it("keeps names and the workspace's own list of holidays together", async () => {
    const s = await scheduleScene();
    const put = (day: string, body: Json, as = s.owner) =>
      s.api("PUT", `/holidays/${day}`, body, as);
    const dates = async () =>
      (
        await db
          .select({ holidays: workspaceTable.holidays })
          .from(workspaceTable)
          .where(eq(workspaceTable.id, s.workspaceId))
      )[0]?.holidays;
    await ok(await put("2026-12-25", { name: "Christmas Day" }));
    await ok(await put("2026-12-24", { name: "Stock take", siteId: s.siteId }));
    expect(await dates()).toEqual(["2026-12-25"]);
    // The setting that was there before: it has dates and no names.
    await ok(
      await s.request(
        s.owner,
        "PATCH",
        `/workspace/${s.workspaceId}/settings`,
        {
          holidays: ["2026-12-25", "2027-01-01"],
        },
      ),
    );
    const list = async () =>
      (await ok(await s.api("GET", "/holidays"))).holidays as Json[];
    expect(await list()).toEqual([
      {
        day: "2026-12-24",
        name: "Stock take",
        site: { id: s.siteId, name: "Main" },
      },
      { day: "2026-12-25", name: "Christmas Day", site: null },
      { day: "2027-01-01", name: "", site: null },
    ]);
    await ok(await put("2027-01-01", { name: "New Year" }));
    expect((await list())[2]).toMatchObject({ name: "New Year" });
    await ok(await s.api("DELETE", "/holidays/2026-12-25"));
    expect(await dates()).toEqual(["2027-01-01"]);
    await ok(await s.api("DELETE", `/holidays/2026-12-24?siteId=${s.siteId}`));
    expect(await db.select().from(workspaceHolidayTable)).toHaveLength(1);
    expect((await s.api("DELETE", "/holidays/2026-12-25")).status).toBe(404);
    expect((await put("2026-02-30", { name: "No" })).status).toBe(400);
    expect((await put("2026-12-26", { name: "", siteId: "x" })).status).toBe(
      404,
    );

    const member = await s.person("Mia");
    const viewer = await s.person("Vic", "viewer");
    expect((await put("2026-12-31", { name: "x" }, member)).status).toBe(403);
    expect((await s.api("GET", "/holidays", undefined, viewer)).status).toBe(
      200,
    );
    const actions = (
      await db
        .select({ action: auditLogTable.action })
        .from(auditLogTable)
        .where(eq(auditLogTable.workspaceId, s.workspaceId))
    ).map(({ action }) => action);
    expect(actions).toContain("schedule.calendar_changed");
  });

  it("gives a work center its site's hours, and plans inside them", async () => {
    const s = await scheduleScene();
    const { workCenterTable } = await import(
      "../../apps/api/src/database/schema"
    );
    await db
      .update(workCenterTable)
      .set({ alwaysOn: false })
      .where(eq(workCenterTable.id, s.saw));
    // Open for a quarter of an hour, on one weekday only.
    const weekday = new Date(Date.now() + 3 * DAY).getUTCDay();
    await ok(
      await s.api("PATCH", `/calendars/sites/${s.siteId}`, {
        workingDays: [weekday],
        dayStart: "11:00",
        dayEnd: "11:15",
      }),
    );
    const calendars = await ok(await s.api("GET", "/calendars"));
    const saw = calendars.workCenters.find((row: Json) => row.id === s.saw);
    expect(saw).toMatchObject({ hoursFrom: "site_calendar" });
    await s.run();
    const plan = await s.read();
    const cut = s.operationOf(plan, s.first.cut);
    const local = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(cut.start));
    expect(local).toBe("11:00");
    expect(new Date(cut.start).getUTCDay()).toBe(weekday);
    expect(cut.delay).toMatchObject({ code: "closed" });
    expect(
      (await s.api("PATCH", `/calendars/sites/${s.siteId}`, {})).status,
    ).toBe(400);
    expect(
      (await s.api("PATCH", "/calendars/sites/nope", { dayStart: "08:00" }))
        .status,
    ).toBe(404);
  });
});

describe("maintenance and material", () => {
  it("plans around a machine that is out", async () => {
    const s = await scheduleScene({ apps: ["maintenance"] });
    const from = new Date(Date.now() - HOUR);
    const until = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 5 * HOUR);
    const { taskTable } = await import("../../apps/api/src/database/schema");
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: s.project.id,
        title: "Service the saw",
        number: 900,
        status: "to-do",
        position: 1,
      })
      .returning();
    await db.insert(maintenanceOrderTable).values({
      workspaceId: s.workspaceId,
      number: "MO-1",
      taskId: task?.id ?? "",
      workCenterId: s.saw,
      status: "open",
      type: "scheduled",
      impact: "planned",
      takesOffline: true,
      plannedStart: from,
      plannedEnd: until,
    });
    await s.run();
    const plan = await s.read();
    const cut = s.operationOf(plan, s.first.cut);
    expect(cut.start).toBe(until.toISOString());
    expect(cut.delay).toMatchObject({
      code: "maintenance",
      until: until.toISOString(),
    });
    const saw = plan.workCenters.find((row: Json) => row.id === s.saw);
    expect(saw.closures).toEqual([
      expect.objectContaining({
        kind: "maintenance",
        order: expect.objectContaining({ number: "MO-1" }),
      }),
    ]);
    expect(
      (await ok(await s.api("GET", `/plan/operations/${s.first.cut}`))).delay,
    ).toMatchObject({ code: "maintenance" });
  });

  it("closes a work center whose machine reports down, until it is up (P5-11)", async () => {
    const s = await scheduleScene({ apps: ["maintenance"] });
    const [machine] = await db
      .insert(machineSourceTable)
      .values({
        workspaceId: s.workspaceId,
        workCenterId: s.saw,
        name: "A saw sensor",
        keyHash: "a-p5-11-hash",
        keyPrefix: "a-p5",
        state: "down",
        stateSince: new Date(Date.now() - HOUR),
        lastSignalAt: new Date(Date.now() - HOUR),
      })
      .returning();
    // No maintenance order anywhere.
    expect(await db.select().from(maintenanceOrderTable)).toEqual([]);
    await s.run();
    let plan = await s.read();
    const stuck = s.operationOf(plan, s.first.cut);
    expect(stuck.delay).toMatchObject({ code: "maintenance" });
    if (stuck.start) expect(at(stuck.start)).toBeGreaterThan(Date.now() + DAY);
    const saw = plan.workCenters.find((row: Json) => row.id === s.saw);
    expect(saw.down).toBe(true);
    expect(saw.closures).toEqual([
      expect.objectContaining({ kind: "down", order: null, openEnded: true }),
    ]);
    // The up signal opens it again.
    await db
      .update(machineSourceTable)
      .set({ state: "running", stateSince: new Date() })
      .where(eq(machineSourceTable.id, machine?.id ?? ""));
    await s.run();
    plan = await s.read();
    const free = s.operationOf(plan, s.first.cut);
    expect(at(free.start)).toBeLessThan(Date.now() + HOUR);
    expect(
      plan.workCenters.find((row: Json) => row.id === s.saw).closures,
    ).toEqual([]);
  });

  it("only names missing material, until a setting makes it wait", async () => {
    const s = await scheduleScene({ apps: ["inventory"] });
    await db.insert(inventoryItemSettingsTable).values({
      workspaceId: s.workspaceId,
      itemId: s.materialId,
      siteId: s.siteId,
      leadTimeDays: 10,
    });
    await s.run();
    const early = s.operationOf(await s.read(), s.first.cut);
    expect(at(early.start)).toBeLessThan(Date.now() + HOUR);
    await ok(await s.api("PATCH", "/settings", { waitForMaterial: true }));
    await s.run();
    const why = await ok(await s.api("GET", `/plan/operations/${s.first.cut}`));
    expect(why.material).toEqual([
      expect.objectContaining({
        item: expect.objectContaining({ number: "STEEL" }),
        // 2 a piece for 10 pieces, a tenth lost: 22.2, a whole 23.
        short: "23",
        expectedOn: dayFromNow(10),
      }),
    ]);
    expect(at(why.start)).toBeGreaterThan(Date.now() + 8 * DAY);
    expect(why.delay).toMatchObject({ code: "waits_for_material" });
  });
});

describe("staffing", () => {
  const tomorrow = dayFromNow(1);

  async function peopleScene() {
    const s = await scheduleScene({ apps: ["people"] });
    // People stand at the saw and the laser, every day from 8 to 16, so the
    // day of the week the test runs on doesn't matter.
    await db
      .update(workCenterTable)
      .set({ alwaysOn: false })
      .where(inArray(workCenterTable.id, [s.saw, s.laser]));
    await ok(
      await s.api("PATCH", `/calendars/sites/${s.siteId}`, {
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        dayStart: "08:00",
        dayEnd: "16:00",
      }),
    );
    const mia = await s.person("Mia");
    const noah = await s.person("Noah");
    const put = (body: Json, as = s.owner) =>
      s.api(
        "POST",
        "/staffing",
        { workCenterId: s.saw, day: tomorrow, ...body },
        as,
      );
    return { ...s, mia, noah, put };
  }

  it("puts people somewhere, warns, and takes a yes for an answer", async () => {
    const s = await peopleScene();
    const row = await ok(await s.put({ userId: s.mia.id, hours: 6 }));
    expect(row).toMatchObject({ hours: 6, overtime: false, warnings: [] });
    // The same again is no warning but a refusal, also when two do it at once.
    expect(await refused(await s.put({ userId: s.mia.id }))).toMatchObject({
      status: 409,
      codes: [],
    });
    const twice = await Promise.all([
      s.put({ userId: s.noah.id, hours: 2 }),
      s.put({ userId: s.noah.id, hours: 2 }),
    ]);
    expect(twice.map(({ status }) => status).sort()).toEqual([201, 409]);

    // A second place that day makes it too long a day.
    const long = { userId: s.mia.id, workCenterId: s.laser, hours: 6 };
    expect(await refused(await s.put(long))).toMatchObject({
      status: 409,
      codes: ["too_many_hours"],
    });
    const extra = await ok(
      await s.put({ ...long, acknowledgedWarnings: ["too_many_hours"] }),
    );
    expect(extra.warnings).toEqual(["too_many_hours"]);
    expect(
      (
        await ok(
          await s.api("PATCH", `/staffing/${extra.id}`, { overtime: true }),
        )
      ).warnings,
    ).toEqual([]);

    await db.insert(memberAbsenceTable).values({
      workspaceId: s.workspaceId,
      userId: s.mia.id,
      kind: "sick",
      startsOn: dayFromNow(2),
      endsOn: dayFromNow(3),
      note: "private",
    });
    const away = { userId: s.mia.id, day: dayFromNow(2), hours: 2 };
    const answer = await refused(await s.put(away));
    expect(answer).toMatchObject({ status: 409, codes: ["away"] });
    expect(answer.text).not.toContain("sick");

    const board = await ok(
      await s.api("GET", `/staffing?from=${dayFromNow(0)}&to=${dayFromNow(6)}`),
    );
    expect(board.days).toHaveLength(7);
    expect(board.assignments).toHaveLength(3);
    const person = board.people.find((one: Json) => one.id === s.mia.id);
    expect(person.away).toEqual([
      { from: dayFromNow(2), to: dayFromNow(3), hours: null },
    ]);
    expect(JSON.stringify(board)).not.toContain("private");
    expect(JSON.stringify(board)).not.toContain("sick");

    expect((await s.api("DELETE", `/staffing/${extra.id}`)).status).toBe(204);
    expect((await s.api("DELETE", `/staffing/${extra.id}`)).status).toBe(404);
    expect((await s.api("PATCH", "/staffing/nope", { hours: 1 })).status).toBe(
      404,
    );
  });

  it("checks skills, shifts and who may be put there at all", async () => {
    const s = await peopleScene();
    const [skill] = await db
      .insert(skillTable)
      .values({ workspaceId: s.workspaceId, name: "Sawing" })
      .returning();
    await db.insert(skillRequirementTable).values({
      workspaceId: s.workspaceId,
      skillId: skill?.id ?? "",
      workCenterId: s.saw,
    });
    await db.insert(memberSkillTable).values({
      workspaceId: s.workspaceId,
      userId: s.noah.id,
      skillId: skill?.id ?? "",
      trainedOn: dayFromNow(-30),
    });
    expect(await refused(await s.put({ userId: s.mia.id }))).toMatchObject({
      codes: ["no_skill"],
    });
    await ok(await s.put({ userId: s.noah.id }));
    const [early, late] = await db
      .insert(shiftTable)
      .values(
        [
          { name: "Early", startTime: "06:00", endTime: "14:00" },
          { name: "Late", startTime: "14:00", endTime: "22:00" },
        ].map((shift) => ({
          ...shift,
          workspaceId: s.workspaceId,
          days: [0, 1, 2, 3, 4, 5, 6],
        })),
      )
      .returning();
    await db.insert(memberProfileTable).values({
      workspaceId: s.workspaceId,
      userId: s.noah.id,
      shiftId: early?.id,
    });
    const other = {
      userId: s.noah.id,
      workCenterId: s.laser,
      day: dayFromNow(4),
    };
    expect(
      await refused(await s.put({ ...other, shiftId: late?.id })),
    ).toMatchObject({ codes: ["other_shift"] });
    await ok(await s.put({ ...other, shiftId: early?.id }));

    const guest = await s.person("Gus", "guest");
    for (const body of [
      { userId: guest.id },
      { userId: "nobody" },
      { userId: s.mia.id, workCenterId: "nope" },
      { userId: s.mia.id, shiftId: "nope" },
      { userId: s.mia.id, hours: 25 },
    ]) {
      expect((await s.put(body)).status).toBe(400);
    }
    const viewer = await s.person("Vic", "viewer");
    expect(
      (await s.put({ userId: s.noah.id, day: dayFromNow(5) }, viewer)).status,
    ).toBe(403);
  });

  it("copies days, leaving out who is away and what is there", async () => {
    const s = await peopleScene();
    await ok(await s.put({ userId: s.mia.id, hours: 4, note: "Bring gloves" }));
    await ok(await s.put({ userId: s.noah.id, hours: 4 }));
    await db.insert(memberAbsenceTable).values({
      workspaceId: s.workspaceId,
      userId: s.noah.id,
      kind: "vacation",
      startsOn: dayFromNow(8),
      endsOn: dayFromNow(8),
    });
    const copy = { from: tomorrow, to: dayFromNow(8), days: 1 };
    expect(await ok(await s.api("POST", "/staffing/copy", copy))).toEqual({
      created: 1,
      skipped: 1,
    });
    expect(await ok(await s.api("POST", "/staffing/copy", copy))).toEqual({
      created: 0,
      skipped: 2,
    });
    const [row] = await db
      .select()
      .from(staffingAssignmentTable)
      .where(eq(staffingAssignmentTable.day, dayFromNow(8)));
    expect(row).toMatchObject({ userId: s.mia.id, note: "Bring gloves" });
    expect(
      (await s.api("POST", "/staffing/copy", { ...copy, to: tomorrow })).status,
    ).toBe(400);
  });

  it("plans only with people who are there, once the setting says so", async () => {
    const s = await peopleScene();
    await ok(await s.api("PATCH", "/settings", { staffingRequired: true }));
    await s.run();
    const none = s.operationOf(await s.read(), s.first.cut);
    expect(none).toMatchObject({ start: null, delay: { code: "no_operator" } });
    const day = dayFromNow(3);
    await ok(await s.put({ userId: s.mia.id, day, overtime: true }));
    expect((await plannedOrder(s.first.id))?.staleReason).toBe("people");
    await s.run();
    const plan = await s.read();
    const cut = s.operationOf(plan, s.first.cut);
    expect(cut.start).not.toBeNull();
    // A day of the site, in Berlin.
    expect(
      new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(
        new Date(cut.start),
      ),
    ).toBe(day);
    expect(cut.bars).toEqual([expect.objectContaining({ userId: s.mia.id })]);
    expect(plan.people).toEqual([{ id: s.mia.id, name: "Mia" }]);
  });
});

describe("the jobs", () => {
  it("plan what was left behind, and every night", async () => {
    const s = await scheduleScene();
    // A workspace with orders and no plan yet gets its first one.
    expect(await planLeftBehind()).toEqual({ degraded: false, planned: 1 });
    expect(await planLeftBehind()).toEqual({ degraded: false, planned: 0 });
    const night = new Date("2026-06-10T02:10:00Z");
    const day = new Date("2026-06-10T12:10:00Z");
    expect((await planNightly(day)).planned).toBe(0);
    expect((await planNightly(night)).planned).toBe(1);
    await db
      .insert(scheduleSettingsTable)
      .values({ workspaceId: s.workspaceId, autoPlan: false });
    expect((await planNightly(night)).planned).toBe(0);
  });

  it("names late orders in the digest of who hears about them", async () => {
    const s = await scheduleScene();
    const mia = await s.person("Mia");
    const viewer = await s.person("Vic", "viewer");
    const { workOrderTable } = await import(
      "../../apps/api/src/database/schema"
    );
    await db
      .update(workOrderTable)
      .set({ dueDate: dayFromNow(-2) })
      .where(eq(workOrderTable.id, s.first.id));
    await s.run();
    const of = async (userId: string) =>
      (await lateOrdersOf(userId, [s.workspaceId]))
        .get(s.workspaceId)
        ?.map(({ number }) => number);
    expect(await of(s.owner.id)).toEqual([s.first.number]);
    expect(await of(viewer.id)).toBeUndefined();
    expect(await lateOrdersOf(mia.id, [])).toEqual(new Map());
  });

  it("puts the projected finish on the work order list and page", async () => {
    const s = await scheduleScene();
    const list = async () =>
      (await ok(await s.request(s.owner, "GET", s.orders))).orders[0];
    expect((await list()).projected).toBeNull();
    await s.run();
    const projected = (await list()).projected;
    expect(projected.late).toBe(false);
    expect(at(projected.finish)).toBeGreaterThan(Date.now());
    const page = await ok(
      await s.request(s.owner, "GET", `${s.orders}/${s.first.id}`),
    );
    expect(page.projected).toEqual(projected);
    // Work that is done leaves the plan's remaining time.
    await db
      .update(workOrderOperationTable)
      .set({ goodQuantity: "5" })
      .where(
        and(
          eq(workOrderOperationTable.id, s.first.weld),
          eq(workOrderOperationTable.workspaceId, s.workspaceId),
        ),
      );
    await s.run();
    const weld = s.operationOf(await s.read(), s.first.weld);
    expect(weld.remainingMinutes).toBe(10);
  });
});
