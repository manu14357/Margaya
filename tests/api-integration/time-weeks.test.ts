import { and, eq, isNotNull } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  memberProfileTable,
  notificationTable,
  peopleSettingsTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workspaceAppTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { remindAboutWeeks } from "../../apps/api/src/time-week/notices";
import { runTrashPurge } from "../../apps/api/src/trash/purge-job";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import {
  entriesOf,
  type HoursScene,
  hoursScene,
  MONDAY,
  weekRowOf,
} from "./helpers/people-hours";
import { ok, type User } from "./helpers/production-floor";

// Handing a week in, deciding on it, and what then happens to its hours:
// every way to add, change, move or remove time meets the same refusal.

const AT = "2026-03-03T08:00:00Z";
const UNTIL = "2026-03-03T10:00:00Z";

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetTestDatabase();
});

/** Mia logged two hours on Tuesday and handed the week in. */
async function handedIn(scene: HoursScene) {
  const entry = await ok(await scene.log(scene.mia, AT, UNTIL));
  const { id } = await ok(await scene.submit(scene.mia));
  return { entryId: entry.id as string, weekId: id as string };
}

async function approved(scene: HoursScene) {
  const week = await handedIn(scene);
  await ok(await scene.decide(scene.lead, week.weekId, "approve"));
  return week;
}

describe("time weeks", () => {
  it("is handed in, approved by the manager, and shown to both", async () => {
    const scene = await hoursScene();
    const { weekId } = await handedIn(scene);
    const waiting = await ok(
      await scene.request(scene.lead, "GET", `${scene.people}/weeks/waiting`),
    );
    expect(waiting.weeks).toHaveLength(1);
    expect(waiting.weeks[0]).toMatchObject({
      weekStart: MONDAY,
      person: { id: scene.mia.id },
      week: { status: "submitted", minutes: 120 },
    });
    await ok(await scene.decide(scene.lead, weekId, "approve"));
    const week = await ok(await scene.week(scene.mia, scene.mia.id));
    expect(week).toMatchObject({
      seconds: 7200,
      signOff: true,
      week: { status: "approved", decidedBy: { id: scene.lead.id } },
      may: { submit: false, withdraw: false, decide: false, correct: false },
    });
    expect(week.rows[0]).toMatchObject({
      task: { title: "Build the frame" },
      days: [0, 7200, 0, 0, 0, 0, 0],
    });
    expect(
      week.history.map((event: { action: string }) => event.action),
    ).toEqual(["approved", "submitted"]);
  });

  it("only shows and decides the weeks of one's own people", async () => {
    const scene = await hoursScene();
    const { weekId } = await handedIn(scene);
    // Not their manager, no right to approve: the week isn't there.
    for (const stranger of [scene.noah, scene.viewer]) {
      expect((await scene.week(stranger, scene.mia.id)).status).toBe(404);
      expect((await scene.decide(stranger, weekId, "approve")).status).toBe(
        404,
      );
    }
    expect((await scene.week(scene.guest, scene.guest.id)).status).toBe(404);
    expect((await scene.submit(scene.guest)).status).toBe(404);
    // One's own week is somebody else's to decide.
    expect((await scene.decide(scene.mia, weekId, "approve")).status).toBe(403);
    const list = await ok(
      await scene.request(
        scene.lead,
        "GET",
        `${scene.people}/weeks?weekStart=${MONDAY}`,
      ),
    );
    expect(
      list.people.map((row: { person: { name: string } }) => row.person.name),
    ).toEqual(["Lee Lead", "Mia Maker"]);
    // Somebody of another workspace reaches nothing.
    const { user: outsider } = await createWorkspaceMember({ role: "owner" });
    expect((await scene.week(outsider as User, scene.mia.id)).status).toBe(403);
    expect((await scene.decide(scene.admin, weekId, "approve")).status).toBe(
      200,
    );
  });

  it("lets nobody approve their own week but an owner without a manager", async () => {
    const scene = await hoursScene();
    await ok(await scene.log(scene.admin, AT, UNTIL));
    const own = await ok(await scene.submit(scene.admin));
    expect((await scene.decide(scene.admin, own.id, "approve")).status).toBe(
      403,
    );
    const top = await ok(await scene.submit(scene.owner));
    expect((await scene.decide(scene.owner, top.id, "approve")).status).toBe(
      200,
    );
    await ok(await scene.decide(scene.owner, top.id, "reopen", "Once more"));
    await db.insert(memberProfileTable).values({
      workspaceId: scene.workspaceId,
      userId: scene.owner.id,
      managerId: scene.admin.id,
    });
    await ok(await scene.submit(scene.owner));
    expect((await scene.decide(scene.owner, top.id, "approve")).status).toBe(
      403,
    );
  });

  it("refuses to hand in a future week, a running timer or a second time", async () => {
    const scene = await hoursScene();
    expect((await scene.submit(scene.mia, "2026-03-03")).status).toBe(400);
    expect((await scene.submit(scene.mia, "2126-03-04")).status).toBe(409);
    await ok(await scene.log(scene.mia, AT, undefined));
    expect((await scene.submit(scene.mia)).status).toBe(409);
    const [running] = await entriesOf(scene.mia.id);
    await ok(
      await scene.request(scene.mia, "PUT", `/time-entry/${running?.id}`, {
        startTime: AT,
        endTime: UNTIL,
      }),
    );
    const results = await Promise.all([
      scene.submit(scene.mia),
      scene.submit(scene.mia),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it("is turned off by its setting and with the app", async () => {
    const scene = await hoursScene();
    const { entryId } = await approved(scene);
    const change = () =>
      scene.request(scene.mia, "PUT", `/time-entry/${entryId}`, {
        startTime: AT,
        endTime: UNTIL,
      });
    expect((await change()).status).toBe(409);
    await db.update(peopleSettingsTable).set({ weekSignOff: false });
    expect((await scene.submit(scene.noah)).status).toBe(409);
    expect((await change()).status).toBe(200);
    await db.update(peopleSettingsTable).set({ weekSignOff: true });
    await db.update(workspaceAppTable).set({ enabled: false });
    const off = await scene.week(scene.mia, scene.mia.id);
    expect(off.status).toBe(403);
    expect(await off.text()).toContain("APP_DISABLED");
    expect((await change()).status).toBe(200);
  });

  it("keeps handed in and approved hours from every change of time", async () => {
    const scene = await hoursScene();
    const open = await ok(
      await scene.log(
        scene.mia,
        "2026-03-10T08:00:00Z",
        "2026-03-10T09:00:00Z",
      ),
    );
    const { entryId, weekId } = await handedIn(scene);
    const refusals = async () => {
      const tries = [
        // New time, and a timer that starts back then.
        await scene.log(scene.mia, AT, UNTIL),
        await scene.log(scene.mia, AT, undefined),
        // Its own entry, and one of another week moved into it.
        await scene.request(scene.mia, "PUT", `/time-entry/${entryId}`, {
          startTime: AT,
          endTime: "2026-03-03T11:00:00Z",
        }),
        await scene.request(scene.mia, "PUT", `/time-entry/${entryId}`, {
          startTime: "2026-03-10T08:00:00Z",
          endTime: "2026-03-10T09:00:00Z",
        }),
        await scene.request(scene.mia, "PUT", `/time-entry/${open.id}`, {
          startTime: AT,
          endTime: UNTIL,
        }),
        // Somebody who may change everyone's time is no exception.
        await scene.request(scene.owner, "PUT", `/time-entry/${entryId}`, {
          startTime: AT,
          endTime: UNTIL,
          billable: true,
        }),
        await scene.request(scene.mia, "DELETE", `/time-entry/${entryId}`),
        await scene.request(scene.owner, "DELETE", `/time-entry/${entryId}`),
        // The trash would take the hours with it.
        await scene.request(scene.owner, "DELETE", `/task/${scene.first.id}`),
        await scene.request(
          scene.owner,
          "DELETE",
          `/project/${scene.project.id}`,
        ),
      ];
      return tries.map(({ status }) => status);
    };
    expect(await refusals()).toEqual(Array(10).fill(409));
    await ok(await scene.decide(scene.lead, weekId, "approve"));
    expect(await refusals()).toEqual(Array(10).fill(409));
    const entries = await entriesOf(scene.mia.id);
    expect(entries).toHaveLength(2);
    // Other people's weeks and other weeks stay open.
    await ok(await scene.log(scene.noah, AT, UNTIL));
    await ok(
      await scene.log(
        scene.mia,
        "2026-03-11T08:00:00Z",
        "2026-03-11T09:00:00Z",
      ),
    );
    const list = await ok(
      await scene.request(
        scene.mia,
        "GET",
        `/time-entry/task/${scene.first.id}`,
      ),
    );
    expect(
      list.map((entry: { userId: string; locked: boolean }) => [
        entry.userId === scene.mia.id,
        entry.locked,
      ]),
    ).toEqual([
      [true, true],
      [false, false],
      [true, false],
      [true, false],
    ]);
  });

  it("counts an entry to the local day and week it started on", async () => {
    const scene = await hoursScene();
    await db.execute("update workspace set timezone = 'Asia/Kolkata'");
    // 00:30 on Monday in Kolkata, still Sunday in UTC.
    await ok(
      await scene.log(
        scene.mia,
        "2026-03-01T19:00:00Z",
        "2026-03-01T20:00:00Z",
      ),
    );
    await ok(await scene.submit(scene.mia));
    expect((await weekRowOf(scene.workspaceId, scene.mia.id))?.minutes).toBe(
      60,
    );
    const sunday = await scene.log(
      scene.mia,
      "2026-03-01T18:00:00Z",
      "2026-03-01T18:20:00Z",
    );
    expect(sunday.status).toBe(200);
    expect(
      (
        await scene.log(
          scene.mia,
          "2026-03-01T18:30:00Z",
          "2026-03-01T18:40:00Z",
        )
      ).status,
    ).toBe(409);
  });

  it("goes back and forth: withdrawn, sent back, opened again", async () => {
    const scene = await hoursScene();
    const { weekId, entryId } = await handedIn(scene);
    expect((await scene.decide(scene.noah, weekId, "withdraw")).status).toBe(
      404,
    );
    expect((await scene.decide(scene.lead, weekId, "withdraw")).status).toBe(
      403,
    );
    await ok(await scene.decide(scene.mia, weekId, "withdraw"));
    expect(await weekRowOf(scene.workspaceId, scene.mia.id)).toBeUndefined();
    const again = await ok(await scene.submit(scene.mia));
    expect((await scene.decide(scene.lead, again.id, "return")).status).toBe(
      400,
    );
    await ok(
      await scene.decide(scene.lead, again.id, "return", "Tuesday is missing"),
    );
    const week = await ok(await scene.week(scene.mia, scene.mia.id));
    expect(week.week).toMatchObject({
      status: "returned",
      reason: "Tuesday is missing",
    });
    expect(week.may.submit).toBe(true);
    // Hours can change again, and the week is handed in with the new total.
    await ok(
      await scene.request(scene.mia, "PUT", `/time-entry/${entryId}`, {
        startTime: AT,
        endTime: "2026-03-03T11:00:00Z",
      }),
    );
    await ok(await scene.submit(scene.mia));
    expect(
      (await scene.decide(scene.lead, again.id, "reopen", "x")).status,
    ).toBe(409);
    await ok(await scene.decide(scene.lead, again.id, "approve"));
    expect((await scene.decide(scene.mia, again.id, "withdraw")).status).toBe(
      409,
    );
    expect((await scene.decide(scene.admin, again.id, "approve")).status).toBe(
      409,
    );
    await ok(await scene.decide(scene.lead, again.id, "reopen", "Wrong task"));
    expect(
      (await ok(await scene.week(scene.mia, scene.mia.id))).history.map(
        (event: { action: string }) => event.action,
      ),
    ).toEqual([
      "reopened",
      "approved",
      "submitted",
      "returned",
      "submitted",
      "withdrawn",
      "submitted",
    ]);
  });

  it("decides once when two people decide at the same time", async () => {
    const scene = await hoursScene();
    const { weekId } = await handedIn(scene);
    const { approveWeek, returnWeek } = await import(
      "../../apps/api/src/time-week/actions"
    );
    const as = (userId: string) => ({
      workspaceId: scene.workspaceId,
      userId,
      seesAll: true,
      decidesAll: true,
      team: new Set<string>(),
      ownToo: false,
    });
    const results = await Promise.allSettled([
      approveWeek(as(scene.admin.id), weekId),
      returnWeek(as(scene.owner.id), weekId, "submitted", "No"),
      approveWeek(as(scene.owner.id), weekId),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
  });

  it("never lets time slip in while the week is handed in", async () => {
    const scene = await hoursScene();
    await ok(await scene.log(scene.mia, AT, UNTIL));
    const { default: createTimeEntry } = await import(
      "../../apps/api/src/time-entry/controllers/create-time-entry"
    );
    const { submitWeek } = await import("../../apps/api/src/time-week/actions");
    const [logged, submitted] = await Promise.allSettled([
      createTimeEntry({
        taskId: scene.first.id,
        userId: scene.mia.id,
        startTime: new Date("2026-03-04T08:00:00Z"),
        endTime: new Date("2026-03-04T09:00:00Z"),
      }),
      submitWeek(
        { workspaceId: scene.workspaceId, userId: scene.mia.id },
        { weekStart: MONDAY },
      ),
    ]);
    expect(submitted.status).toBe("fulfilled");
    const week = await weekRowOf(scene.workspaceId, scene.mia.id);
    expect(week?.minutes).toBe(logged.status === "fulfilled" ? 180 : 120);
  });

  it("approves several at once and says which ones it couldn't", async () => {
    const scene = await hoursScene();
    const { weekId } = await handedIn(scene);
    const own = await ok(await scene.submit(scene.admin));
    const answer = await ok(
      await scene.request(
        scene.admin,
        "POST",
        `${scene.people}/weeks/approve`,
        {
          weekIds: [weekId, own.id, "nope"],
        },
      ),
    );
    expect(
      answer.results.map((result: { approved: boolean }) => result.approved),
    ).toEqual([true, false, false]);
  });

  it("corrects approved time with a second entry, and never itself", async () => {
    const scene = await hoursScene();
    const { entryId, weekId } = await handedIn(scene);
    // Still waiting: no correction, the week can just come back.
    expect((await scene.correct(scene.lead, entryId, 3600)).status).toBe(409);
    await ok(await scene.decide(scene.lead, weekId, "approve"));
    expect((await scene.correct(scene.mia, entryId, 3600)).status).toBe(403);
    expect((await scene.correct(scene.noah, entryId, 3600)).status).toBe(404);
    expect((await scene.correct(scene.lead, entryId, 7200)).status).toBe(400);
    expect((await scene.correct(scene.lead, entryId, 3600, " ")).status).toBe(
      400,
    );
    await ok(await scene.correct(scene.lead, entryId, 3600, "Left early"));
    await ok(
      await scene.correct(scene.lead, entryId, 5400, "Half an hour more"),
    );
    const entries = await entriesOf(scene.mia.id);
    expect(entries.map((entry) => entry.duration)).toEqual([7200, -3600, 1800]);
    expect(entries.map((entry) => entry.correctsId)).toEqual([
      null,
      entryId,
      entryId,
    ]);
    expect((await weekRowOf(scene.workspaceId, scene.mia.id))?.minutes).toBe(
      90,
    );
    // Whoever reads the task reads the entries; the reason is the week's.
    expect(entries.slice(1).map((entry) => entry.description)).toEqual([
      null,
      null,
    ]);
    const { history } = await ok(await scene.week(scene.mia, scene.mia.id));
    expect(
      history
        .filter((event: { action: string }) => event.action === "corrected")
        .map((event: { reason: string | null }) => event.reason),
    ).toEqual(["Half an hour more", "Left early"]);
    // A correction is no entry of its own.
    const correction = entries[1]?.id ?? "";
    expect((await scene.correct(scene.lead, correction, 60)).status).toBe(409);
    expect(
      (await scene.request(scene.owner, "DELETE", `/time-entry/${correction}`))
        .status,
    ).toBe(409);
    expect(
      (
        await scene.request(scene.owner, "PUT", `/time-entry/${correction}`, {
          startTime: AT,
          endTime: UNTIL,
        })
      ).status,
    ).toBe(409);
    // The time report adds up and counts one entry.
    const report = await ok(
      await scene.request(
        scene.owner,
        "GET",
        `/time-entry/report?workspaceId=${scene.workspaceId}&from=2026-03-01&to=2026-03-08`,
      ),
    );
    expect(report).toMatchObject({ totalSeconds: 5400, entryCount: 1 });
    // Opened again, new times replace the corrections.
    await ok(await scene.decide(scene.lead, weekId, "reopen", "Do it over"));
    await ok(
      await scene.request(scene.mia, "PUT", `/time-entry/${entryId}`, {
        startTime: AT,
        endTime: "2026-03-03T09:00:00Z",
      }),
    );
    expect(
      (await entriesOf(scene.mia.id)).map((entry) => entry.duration),
    ).toEqual([3600]);
  });

  it("keeps two corrections of one entry from crossing", async () => {
    const scene = await hoursScene();
    const { entryId } = await approved(scene);
    const { correctEntry } = await import(
      "../../apps/api/src/time-week/actions"
    );
    const as = (userId: string) => ({
      workspaceId: scene.workspaceId,
      userId,
      seesAll: true,
      decidesAll: true,
      team: new Set<string>(),
      ownToo: false,
    });
    await Promise.all(
      [3600, 1800].map((seconds, index) =>
        correctEntry(
          as([scene.admin.id, scene.owner.id][index] ?? ""),
          entryId,
          {
            seconds,
            reason: "At once",
            hiddenProjectIds: [],
          },
        ),
      ),
    );
    const entries = await entriesOf(scene.mia.id);
    const total = entries.reduce(
      (sum, entry) => sum + (entry.duration ?? 0),
      0,
    );
    expect([3600, 1800]).toContain(total);
  });

  it("shows the time of a hidden project without its name", async () => {
    const scene = await hoursScene();
    const { project } = await createProjectFixture({
      workspaceId: scene.workspaceId,
      name: "Secret",
      slug: "SEC",
    });
    const secret = await scene.task("Secret task", project.id);
    const entry = await ok(await scene.log(scene.mia, AT, UNTIL, secret.id));
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const { id } = await ok(await scene.submit(scene.mia));
    const response = await scene.week(scene.lead, scene.mia.id);
    const text = await response.text();
    expect(text).not.toContain("Secret");
    const week = JSON.parse(text);
    expect(week.rows).toEqual([
      {
        task: null,
        days: [0, 7200, 0, 0, 0, 0, 0],
        seconds: 7200,
        entries: [],
      },
    ]);
    await ok(await scene.decide(scene.lead, id, "approve"));
    expect((await scene.correct(scene.lead, entry.id, 60)).status).toBe(404);
    expect((await scene.correct(scene.admin, entry.id, 60)).status).toBe(200);
  });

  it("leaves hours of a signed week in the trash until it is open again", async () => {
    const scene = await hoursScene();
    const old = new Date(Date.now() - 400 * 86_400_000);
    await ok(await scene.log(scene.mia, AT, UNTIL));
    const loose = await scene.task("Nothing on it", scene.project.id, 2);
    // Both went to the trash before the week was handed in.
    await db
      .update(taskTable)
      .set({ deletedAt: old })
      .where(isNotNull(taskTable.id));
    const { id } = await ok(await scene.submit(scene.mia));
    const week = await ok(await scene.week(scene.mia, scene.mia.id));
    expect(week.rows[0]).toMatchObject({
      task: { inTrash: true },
      seconds: 7200,
    });
    const purge = () => runTrashPurge(new Date(), undefined, 30);
    const left = async () =>
      (await db.select({ id: taskTable.id }).from(taskTable)).map(
        (row) => row.id,
      );
    expect(await purge()).toMatchObject({ degraded: false, tasks: 1 });
    expect(await left()).toEqual([scene.first.id]);
    expect(await left()).not.toContain(loose.id);
    // By hand it is refused too, with the reason.
    const { hardDeleteTasks } = await import(
      "../../apps/api/src/trash/hard-delete"
    );
    await expect(
      hardDeleteTasks([scene.first.id], scene.owner.id),
    ).rejects.toMatchObject({ status: 409 });
    await db
      .update(projectTable)
      .set({ deletedAt: old })
      .where(eq(projectTable.id, scene.project.id));
    expect(await purge()).toMatchObject({ degraded: false, projects: 0 });
    await db.update(projectTable).set({ deletedAt: null });
    await ok(await scene.decide(scene.lead, id, "return", "Again"));
    expect(await purge()).toMatchObject({ degraded: false, tasks: 1 });
  });

  it("tells the manager, then the person, and writes the audit log", async () => {
    const scene = await hoursScene();
    const { weekId } = await approved(scene);
    await ok(await scene.decide(scene.lead, weekId, "reopen", "Private words"));
    const notices = await vi.waitFor(async () => {
      const rows = await db.select().from(notificationTable);
      const mine = rows.filter((row) => row.type.startsWith("time_week"));
      expect(mine).toHaveLength(3);
      return mine;
    });
    expect(notices.map((row) => [row.type, row.userId]).sort()).toEqual(
      [
        ["time_week_approved", scene.mia.id],
        ["time_week_returned", scene.mia.id],
        ["time_week_submitted", scene.lead.id],
      ].sort(),
    );
    expect(JSON.stringify(notices)).not.toContain("Private words");
    const audit = await vi.waitFor(async () => {
      const rows = await db
        .select()
        .from(auditLogTable)
        .where(
          and(
            eq(auditLogTable.workspaceId, scene.workspaceId),
            eq(auditLogTable.targetType, "time_week"),
          ),
        );
      expect(rows).toHaveLength(3);
      return rows;
    });
    expect(JSON.stringify(audit)).not.toContain("Private words");
  });

  it("reminds once a week whoever hasn't handed in last week", async () => {
    const scene = await hoursScene();
    await handedIn(scene);
    await ok(await scene.log(scene.noah, AT, UNTIL));
    const early = new Date("2026-03-09T05:00:00Z");
    const later = new Date("2026-03-09T09:00:00Z");
    expect(await remindAboutWeeks(early)).toMatchObject({ reminded: 0 });
    expect(await remindAboutWeeks(later)).toEqual({
      degraded: false,
      reminded: 1,
    });
    expect(await remindAboutWeeks(later)).toMatchObject({ reminded: 0 });
    const reminded = await db
      .select({ userId: notificationTable.userId })
      .from(notificationTable)
      .where(eq(notificationTable.type, "time_week_reminder"));
    expect(reminded).toEqual([{ userId: scene.noah.id }]);
    // The approver gets one "weeks waiting" notice in the same pass (P5-8).
    const waiting = await db
      .select({
        userId: notificationTable.userId,
        eventData: notificationTable.eventData,
      })
      .from(notificationTable)
      .where(eq(notificationTable.type, "time_week_waiting"));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.userId).toBe(scene.lead.id);
    expect(waiting[0]?.eventData).toMatchObject({ count: 1 });
  });

  it("leaves the hours of somebody who left with the workspace", async () => {
    const scene = await hoursScene();
    await approved(scene);
    await db
      .delete(workspaceUserTable)
      .where(eq(workspaceUserTable.userId, scene.mia.id));
    expect((await scene.week(scene.admin, scene.mia.id)).status).toBe(404);
    expect(
      await db
        .select({ id: timeEntryTable.id })
        .from(timeEntryTable)
        .where(eq(timeEntryTable.userId, scene.mia.id)),
    ).toHaveLength(1);
  });
});
