import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markForgotten } from "../../apps/api/src/attendance/forgotten";
import db from "../../apps/api/src/database";
import {
  attendanceEntryTable,
  auditLogTable,
  memberAbsenceTable,
  memberProfileTable,
  notificationTable,
  peopleSettingsTable,
  shiftTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { sharedDeviceRouteAllowed } from "../../apps/api/src/shared-device/scope";
import { createApiKey } from "./helpers/api-keys";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  attendanceOf,
  clocked,
  type HoursScene,
  hoursScene,
  MONDAY,
} from "./helpers/people-hours";
import { ok, type User } from "./helpers/production-floor";

// Clocking in and out, who sees and corrects whose hours, and what is never
// changed or guessed.

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const iso = (date: Date) => date.toISOString();

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetTestDatabase();
});

const clock = (scene: HoursScene, as: User, way: "in" | "out", body = {}) =>
  scene.request(as, "POST", `${scene.people}/clock/${way}`, body);
const state = (scene: HoursScene, as: User) =>
  scene.request(as, "GET", `${scene.people}/clock`);
const list = (scene: HoursScene, as: User, query: string) =>
  scene.request(as, "GET", `${scene.people}/attendance?${query}`);
const MARCH = "from=2026-03-01&to=2026-03-31";

describe("the clock", () => {
  it("clocks in and out at the server's time, once", async () => {
    const scene = await hoursScene();
    expect(await ok(await state(scene, scene.mia))).toMatchObject({
      enabled: true,
      open: null,
    });
    const before = Date.now();
    const twice = await Promise.all([
      clock(scene, scene.mia, "in"),
      clock(scene, scene.mia, "in"),
    ]);
    expect(twice.map(({ status }) => status)).toEqual([200, 200]);
    const [entry, ...more] = await attendanceOf(scene.mia.id);
    expect(more).toHaveLength(0);
    expect(entry?.clockIn.getTime()).toBeGreaterThanOrEqual(before);
    expect(entry?.clockIn.getTime()).toBeLessThanOrEqual(Date.now());
    expect((await ok(await state(scene, scene.mia))).open).toMatchObject({
      id: entry?.id,
      forgotten: false,
    });
    await ok(await clock(scene, scene.mia, "out", { note: "Dentist" }));
    const out = await ok(await clock(scene, scene.mia, "out"));
    expect(out.open).toBeNull();
    const [closed] = await attendanceOf(scene.mia.id);
    expect(closed).toMatchObject({ note: "Dentist", editedBy: null });
    expect(closed?.clockOut).not.toBeNull();
  });

  it("is refused where it is off, for guests and for strangers", async () => {
    const scene = await hoursScene();
    expect((await clock(scene, scene.viewer, "in")).status).toBe(200);
    expect((await clock(scene, scene.guest, "in")).status).toBe(404);
    const { user: outsider } = await createWorkspaceMember({ role: "owner" });
    expect((await clock(scene, outsider as User, "in")).status).toBe(403);
    await db.update(peopleSettingsTable).set({ attendance: false });
    expect((await clock(scene, scene.mia, "in")).status).toBe(409);
    expect(await ok(await state(scene, scene.mia))).toMatchObject({
      enabled: false,
    });
    await db.update(workspaceAppTable).set({ enabled: false });
    for (const response of [
      await clock(scene, scene.mia, "in"),
      await state(scene, scene.mia),
      await list(scene, scene.mia, MARCH),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.text()).toContain("APP_DISABLED");
    }
  });

  it("asks when somebody left, and never guesses it", async () => {
    const scene = await hoursScene();
    const since = ago(20);
    const old = await clocked(scene, scene.mia.id, since);
    expect((await ok(await state(scene, scene.mia))).open).toMatchObject({
      forgotten: true,
    });
    expect((await clock(scene, scene.mia, "in")).status).toBe(409);
    expect((await clock(scene, scene.mia, "out")).status).toBe(409);
    for (const leftAt of [ago(21), new Date(Date.now() + HOUR)]) {
      const response = await clock(scene, scene.mia, "in", {
        leftAt: iso(leftAt),
      });
      expect(response.status).toBe(400);
    }
    const leftAt = ago(12);
    const answer = await ok(
      await clock(scene, scene.mia, "in", { leftAt: iso(leftAt) }),
    );
    expect(answer.open).toMatchObject({ forgotten: false });
    const [first, second] = await attendanceOf(scene.mia.id);
    expect(first).toMatchObject({
      id: old.id,
      clockOut: leftAt,
      editedBy: scene.mia.id,
      reviewedAt: null,
    });
    expect(second?.clockOut).toBeNull();
    // It waits for her manager, not for herself.
    const review = await ok(
      await list(scene, scene.lead, `${MARCH}&review=true`),
    );
    expect(review.entries).toHaveLength(1);
    expect(review.entries[0]).toMatchObject({ id: old.id, needsReview: true });
    const look = (as: User) =>
      scene.request(as, "POST", `${scene.people}/attendance/review`, {
        attendanceIds: [old.id, "nope"],
      });
    expect(await ok(await look(scene.mia))).toEqual({ reviewed: [] });
    expect(await ok(await look(scene.lead))).toEqual({ reviewed: [old.id] });
    expect(await ok(await look(scene.lead))).toEqual({ reviewed: [] });
  });

  it("marks a forgotten clock-out once and tells the person and manager", async () => {
    const scene = await hoursScene();
    const late = await clocked(scene, scene.mia.id, ago(13));
    await clocked(scene, scene.noah.id, ago(11));
    expect(await markForgotten(new Date())).toEqual({
      degraded: false,
      marked: 1,
    });
    expect(await markForgotten(new Date())).toMatchObject({ marked: 0 });
    const told = await db.select().from(notificationTable);
    expect(told.map((row) => row.userId).sort()).toEqual(
      [scene.mia.id, scene.lead.id].sort(),
    );
    const [entry] = await attendanceOf(scene.mia.id);
    expect(entry).toMatchObject({ id: late.id, clockOut: null });
  });

  it("needs attendance:update in a narrow key's scope", async () => {
    const scene = await hoursScene();
    vi.restoreAllMocks();
    const call = async (permissions: Record<string, string[]>) => {
      const { headers } = await createApiKey(scene.lead, permissions);
      const go = (method: string, path: string, body?: object) =>
        scene.app.request(`/api${scene.people}${path}`, {
          method,
          headers: { ...headers, "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        });
      return {
        in: (await go("POST", "/clock/in", {})).status,
        submit: (await go("POST", "/weeks/submit", { weekStart: MONDAY }))
          .status,
        approve: (await go("POST", "/weeks/nope/approve")).status,
        people: (
          await ok(await go("GET", `/attendance/week?weekStart=${MONDAY}`))
        ).people.length as number,
      };
    };
    expect(await call({ workspace: ["read"], people: ["read"] })).toEqual({
      in: 403,
      submit: 403,
      approve: 403,
      // Only their own hours, not their team's.
      people: 1,
    });
    expect(
      await call({
        workspace: ["read"],
        people: ["read"],
        attendance: ["read", "update"],
      }),
    ).toEqual({ in: 200, submit: 200, approve: 403, people: 2 });
  });
});

describe("attendance", () => {
  it("shows one's own, one's team's, or everyone's hours", async () => {
    const scene = await hoursScene();
    const day = ["2026-03-03T08:00:00Z", "2026-03-03T16:00:00Z"] as const;
    for (const person of [scene.mia, scene.noah, scene.lead]) {
      await clocked(scene, person.id, ...day);
    }
    const seen = async (as: User) =>
      (await ok(await list(scene, as, MARCH))).entries
        .map((entry: { person: { name: string } }) => entry.person.name)
        .sort();
    expect(await seen(scene.mia)).toEqual(["Mia Maker"]);
    expect(await seen(scene.lead)).toEqual(["Lee Lead", "Mia Maker"]);
    expect(await seen(scene.viewer)).toEqual([]);
    expect(await seen(scene.admin)).toEqual([
      "Lee Lead",
      "Mia Maker",
      "Noah Nobody",
    ]);
    expect((await list(scene, scene.guest, MARCH)).status).toBe(404);
    // Asking by name opens nothing.
    const byName = await ok(
      await list(scene, scene.mia, `${MARCH}&userId=${scene.noah.id}`),
    );
    expect(byName.entries).toEqual([]);
    expect(
      (await list(scene, scene.mia, "from=2026-01-01&to=2026-12-31")).status,
    ).toBe(400);
  });

  it("keeps the old times and the reason of a correction", async () => {
    const scene = await hoursScene();
    const entry = await clocked(
      scene,
      scene.mia.id,
      "2026-03-03T08:00:00Z",
      "2026-03-03T16:00:00Z",
    );
    const correct = (as: User, body: object) =>
      scene.request(
        as,
        "PATCH",
        `${scene.people}/attendance/${entry.id}`,
        body,
      );
    const later = { clockOut: "2026-03-03T17:00:00Z" };
    expect((await correct(scene.mia, later)).status).toBe(400);
    expect((await correct(scene.mia, { reason: "Nothing" })).status).toBe(400);
    expect(
      (await correct(scene.noah, { ...later, reason: "Not mine" })).status,
    ).toBe(404);
    expect(
      (
        await correct(scene.mia, {
          clockOut: "2026-03-03T07:00:00Z",
          reason: "Backwards",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await correct(scene.mia, {
          clockOut: "2126-03-03T07:00:00Z",
          reason: "Future",
        })
      ).status,
    ).toBe(400);
    await ok(await correct(scene.mia, { ...later, reason: "Stayed longer" }));
    let [stored] = await attendanceOf(scene.mia.id);
    expect(stored).toMatchObject({ editedBy: scene.mia.id, reviewedAt: null });
    const history = await ok(
      await scene.request(
        scene.lead,
        "GET",
        `${scene.people}/attendance/${entry.id}/history`,
      ),
    );
    expect(history[0]).toMatchObject({
      action: "corrected",
      reason: "Stayed longer",
      actor: { id: scene.mia.id },
      changes: {
        clockOut: {
          from: "2026-03-03T16:00:00.000Z",
          to: "2026-03-03T17:00:00.000Z",
        },
      },
    });
    expect(
      (
        await scene.request(
          scene.noah,
          "GET",
          `${scene.people}/attendance/${entry.id}/history`,
        )
      ).status,
    ).toBe(404);
    // Written by her manager, it needs no second look.
    await ok(
      await correct(scene.lead, {
        clockOut: "2026-03-03T16:30:00Z",
        reason: "As agreed",
      }),
    );
    [stored] = await attendanceOf(scene.mia.id);
    expect(stored).toMatchObject({
      editedBy: scene.lead.id,
      reviewedBy: scene.lead.id,
    });
    const audit = await vi.waitFor(async () => {
      const rows = await db
        .select()
        .from(auditLogTable)
        .where(eq(auditLogTable.action, "attendance.corrected"));
      expect(rows).toHaveLength(2);
      return rows;
    });
    expect(JSON.stringify(audit)).not.toMatch(/Stayed longer|As agreed/);
  });

  it("adds hours by hand, never twice for the same time", async () => {
    const scene = await hoursScene();
    const add = (as: User, userId: string, from: string, to: string) =>
      scene.request(as, "POST", `${scene.people}/attendance`, {
        userId,
        clockIn: from,
        clockOut: to,
        reason: "Off site",
      });
    const day = ["2026-03-03T08:00:00Z", "2026-03-03T16:00:00Z"] as const;
    expect((await add(scene.mia, scene.noah.id, ...day)).status).toBe(403);
    expect((await add(scene.admin, scene.guest.id, ...day)).status).toBe(404);
    expect(
      (
        await add(
          scene.mia,
          scene.mia.id,
          "2026-03-03T08:00:00Z",
          "2026-03-05T08:00:00Z",
        )
      ).status,
    ).toBe(400);
    const both = await Promise.all([
      add(scene.admin, scene.mia.id, ...day),
      add(
        scene.admin,
        scene.mia.id,
        "2026-03-03T15:00:00Z",
        "2026-03-03T18:00:00Z",
      ),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    // Right after it is no overlap.
    await ok(
      await add(
        scene.admin,
        scene.mia.id,
        "2026-03-03T18:00:00Z",
        "2026-03-03T19:00:00Z",
      ),
    );
  });

  it("takes an entry out with a reason and puts it back", async () => {
    const scene = await hoursScene();
    const entry = await clocked(
      scene,
      scene.mia.id,
      "2026-03-03T08:00:00Z",
      "2026-03-03T16:00:00Z",
    );
    const set = (as: User, way: "void" | "restore", reason = "Double") =>
      scene.request(
        as,
        "POST",
        `${scene.people}/attendance/${entry.id}/${way}`,
        { reason },
      );
    expect((await set(scene.mia, "void")).status).toBe(403);
    expect((await set(scene.lead, "void", "")).status).toBe(400);
    await ok(await set(scene.lead, "void"));
    expect((await set(scene.lead, "void")).status).toBe(409);
    const week = async () =>
      (
        await ok(
          await scene.request(
            scene.mia,
            "GET",
            `${scene.people}/attendance/week?weekStart=${MONDAY}`,
          ),
        )
      ).people[0].seconds;
    expect(await week()).toBe(0);
    // Its place was taken meanwhile.
    const other = await clocked(
      scene,
      scene.mia.id,
      "2026-03-03T09:00:00Z",
      "2026-03-03T10:00:00Z",
    );
    expect((await set(scene.lead, "restore")).status).toBe(409);
    await db
      .delete(attendanceEntryTable)
      .where(eq(attendanceEntryTable.id, other.id));
    await ok(await set(scene.lead, "restore"));
    expect(await week()).toBe(8 * 3600);
  });

  it("leaves one's own hours alone once the week is handed in", async () => {
    const scene = await hoursScene();
    const entry = await clocked(
      scene,
      scene.mia.id,
      "2026-03-03T08:00:00Z",
      "2026-03-03T16:00:00Z",
    );
    await ok(await scene.submit(scene.mia));
    const correct = (as: User) =>
      scene.request(as, "PATCH", `${scene.people}/attendance/${entry.id}`, {
        clockOut: "2026-03-03T17:00:00Z",
        reason: "Longer",
      });
    expect((await correct(scene.mia)).status).toBe(409);
    expect((await correct(scene.lead)).status).toBe(200);
  });

  it("counts a night shift, its break, overtime and days off", async () => {
    const scene = await hoursScene();
    const [shift] = await db
      .insert(shiftTable)
      .values({
        workspaceId: scene.workspaceId,
        name: "Night",
        startTime: "22:00",
        endTime: "06:00",
        breakMinutes: 30,
        days: [1, 2, 3, 4, 5],
      })
      .returning();
    await db
      .update(memberProfileTable)
      .set({ shiftId: shift?.id })
      .where(eq(memberProfileTable.userId, scene.mia.id));
    await db.insert(memberAbsenceTable).values({
      workspaceId: scene.workspaceId,
      userId: scene.mia.id,
      kind: "sick",
      startsOn: "2026-03-05",
      endsOn: "2026-03-05",
      note: "Very private",
    });
    // Monday's night, with the second half after midnight and an hour more.
    await clocked(
      scene,
      scene.mia.id,
      "2026-03-02T22:00:00Z",
      "2026-03-03T07:00:10Z",
    );
    const response = await scene.request(
      scene.lead,
      "GET",
      `${scene.people}/attendance/week?weekStart=${MONDAY}&userId=${scene.mia.id}`,
    );
    const text = await response.text();
    expect(text).not.toMatch(/sick|private/i);
    const [byWeek] = JSON.parse(text).people;
    // Per week, the default: one long night in a short week is no overtime.
    expect(byWeek.days[0]).toMatchObject({
      day: MONDAY,
      // Nine hours and ten seconds, half an hour of break taken off.
      seconds: 8.5 * 3600 + 10,
      plannedSeconds: 7.5 * 3600,
      overtimeSeconds: 0,
    });
    expect(byWeek.overtimeSeconds).toBe(0);
    // Per day (P5-8): the hour past the shift counts.
    await db
      .insert(peopleSettingsTable)
      .values({ workspaceId: scene.workspaceId, overtimePer: "day" })
      .onConflictDoUpdate({
        target: peopleSettingsTable.workspaceId,
        set: { overtimePer: "day" },
      });
    const perDay = await scene.request(
      scene.lead,
      "GET",
      `${scene.people}/attendance/week?weekStart=${MONDAY}&userId=${scene.mia.id}`,
    );
    const [row] = JSON.parse(await perDay.text()).people;
    expect(row.days[0]).toMatchObject({ overtimeSeconds: 3600 + 10 });
    expect(row.overtimeSeconds).toBe(3600 + 10);
    expect(row.days[1]).toMatchObject({ seconds: 0 });
    expect(row.days[3]).toMatchObject({
      plannedSeconds: 0,
      away: { hours: null },
    });
  });

  it("says who is in, away or missing now", async () => {
    const scene = await hoursScene();
    await clocked(scene, scene.mia.id, ago(1));
    await clocked(scene, scene.noah.id, ago(30));
    const today = new Date().toISOString().slice(0, 10);
    const span = (days: number) =>
      new Date(Date.now() + days * 24 * HOUR).toISOString().slice(0, 10);
    await db.insert(memberAbsenceTable).values({
      workspaceId: scene.workspaceId,
      userId: scene.lead.id,
      kind: "vacation",
      startsOn: span(-1),
      endsOn: span(1),
    });
    const now = await ok(
      await scene.request(scene.admin, "GET", `${scene.people}/attendance/now`),
    );
    const states = new Map(
      now.people.map((row: { person: { id: string }; state: string }) => [
        row.person.id,
        row.state,
      ]),
    );
    expect(today).toBeTruthy();
    expect(states.get(scene.mia.id)).toBe("in");
    expect(states.get(scene.noah.id)).toBe("forgotten");
    expect(states.get(scene.lead.id)).toBe("away");
    expect(states.has(scene.guest.id)).toBe(false);
    expect(JSON.stringify(now)).not.toContain("vacation");
  });

  it("exports what the reader may see, without opening a formula", async () => {
    const scene = await hoursScene();
    await db
      .update(memberProfileTable)
      .set({ employeeNumber: "E-77" })
      .where(eq(memberProfileTable.userId, scene.mia.id));
    await clocked(
      scene,
      scene.mia.id,
      "2026-03-03T08:00:00Z",
      "2026-03-03T16:00:36Z",
    );
    await db
      .update(attendanceEntryTable)
      .set({ note: "=HYPERLINK(1)" })
      .where(eq(attendanceEntryTable.userId, scene.mia.id));
    const csv = async (as: User) =>
      (
        await scene.request(
          as,
          "GET",
          `${scene.people}/attendance.csv?${MARCH}`,
        )
      ).text();
    const own = await csv(scene.lead);
    expect(own).toContain('"E-77"');
    expect(own).toContain('"2026-03-03 08:00"');
    expect(own).toContain('"8.01"');
    expect(own).toContain("'=HYPERLINK(1)");
    expect((await csv(scene.noah)).trim().split("\r\n")).toHaveLength(1);
    expect(
      (
        await scene.request(
          scene.guest,
          "GET",
          `${scene.people}/attendance.csv?${MARCH}`,
        )
      ).status,
    ).toBe(404);
  });
});

describe("a shared device", () => {
  it("reaches the clock of its own workspace and nothing else of People", () => {
    const device = { workspaceId: "mine" };
    const may = (method: string, path: string) =>
      sharedDeviceRouteAllowed(method, `/api/people/${path}`, device);
    expect(may("GET", "mine/clock")).toBe(true);
    expect(may("POST", "mine/clock/in")).toBe(true);
    expect(may("POST", "mine/clock/out")).toBe(true);
    for (const [method, path] of [
      ["GET", "other/clock"],
      ["POST", "other/clock/in"],
      ["POST", "mine/clock"],
      ["PATCH", "mine/clock/in"],
      ["DELETE", "mine/clock/in"],
      ["GET", "mine/clock/in"],
      ["POST", "mine/clock/in/more"],
      ["GET", "mine/people"],
      ["GET", "mine/settings"],
      ["GET", "mine/absences"],
      ["GET", "mine/skills"],
      ["GET", "mine/attendance"],
      ["GET", "mine/attendance/now"],
      ["GET", "mine/attendance/week"],
      ["GET", "mine/attendance.csv"],
      ["POST", "mine/attendance"],
      ["PATCH", "mine/attendance/a1"],
      ["POST", "mine/attendance/review"],
      ["GET", "mine/weeks"],
      ["GET", "mine/weeks/u1/2026-03-02"],
      ["POST", "mine/weeks/submit"],
      ["POST", "mine/weeks/w1/approve"],
      ["POST", "mine/weeks/entries/e1/correct"],
    ] as const) {
      expect(may(method, path), `${method} ${path}`).toBe(false);
    }
  });
});
