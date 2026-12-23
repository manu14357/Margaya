import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  costEntryTable,
  costRateTable,
  peopleSettingsTable,
  timeEntryTable,
  workOrderCostTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { mondayOf } from "../../apps/api/src/time-week/week";
import { resetTestDatabase } from "./helpers/database";
import {
  attendanceOf,
  clocked,
  entriesOf,
  hoursScene,
  MONDAY,
} from "./helpers/people-hours";
import { floorScene, ok, running } from "./helpers/production-floor";

// What an approved week does outside the People app: the costs of a project
// and of a work order follow a correction and nothing else, and the floor
// neither starts work in a week that is signed nor loses any.

beforeEach(async () => {
  await resetTestDatabase();
});

const AT = "2026-03-03T08:00:00Z";
const UNTIL = "2026-03-03T10:00:00Z";

const rate = (workspaceId: string, rateMinor = 6000) =>
  db.insert(costRateTable).values({
    workspaceId,
    kind: "labour",
    subjectType: "default",
    subjectId: "",
    rateMinor,
    validFrom: "2020-01-01",
  });

describe("the costs of a project", () => {
  it("follow a correction, and the entry itself once the week is open again", async () => {
    const scene = await hoursScene({ apps: ["costing"] });
    await rate(scene.workspaceId);
    const entry = await ok(await scene.log(scene.mia, AT, UNTIL));
    const cost = async () => {
      const rows = await db
        .select()
        .from(costEntryTable)
        .where(eq(costEntryTable.projectId, scene.project.id));
      return rows.reduce((sum, row) => sum + row.amountMinor, 0);
    };
    expect(await cost()).toBe(12_000);
    const week = await ok(await scene.submit(scene.mia));
    await ok(await scene.decide(scene.lead, week.id, "approve"));

    const put = (endTime: string) =>
      scene.request(scene.mia, "PUT", `/time-entry/${entry.id}`, {
        startTime: AT,
        endTime,
      });
    expect((await put("2026-03-03T11:00:00Z")).status).toBe(409);
    expect(await cost()).toBe(12_000);

    await ok(await scene.correct(scene.lead, entry.id, 5400));
    expect(await cost()).toBe(9000);
    await ok(await scene.correct(scene.lead, entry.id, 10_800));
    expect(await cost()).toBe(18_000);
    await ok(await scene.correct(scene.lead, entry.id, 0));
    expect(await cost()).toBe(0);

    await ok(await scene.decide(scene.lead, week.id, "reopen", "Wrong day"));
    await ok(await put("2026-03-03T09:00:00Z"));
    expect(await cost()).toBe(6000);
    expect(await entriesOf(scene.mia.id)).toHaveLength(1);
  });
});

async function floorWithPeople() {
  const scene = await floorScene();
  const { workspaceId, owner } = scene;
  await db
    .insert(workspaceAppTable)
    .values(
      (["people", "costing"] as const).map((appKey) => ({
        workspaceId,
        appKey,
        enabled: true,
        enabledBy: owner.id,
      })),
    )
    .onConflictDoUpdate({
      target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
      set: { enabled: true },
    });
  await db
    .insert(peopleSettingsTable)
    .values({ workspaceId, attendance: true, weekSignOff: true });
  const weeks = `/people/${workspaceId}/weeks`;
  const submit = (weekStart: string) =>
    scene.request(scene.owner, "POST", `${weeks}/submit`, { weekStart });
  const decide = (id: string, action: string, reason?: string) =>
    scene.request(
      scene.owner,
      "POST",
      `${weeks}/${id}/${action}`,
      reason ? { reason } : {},
    );
  return { ...scene, weeks, submit, decide };
}

const thisWeek = () => mondayOf(new Date().toISOString().slice(0, 10));

describe("the shop floor", () => {
  it("starts nothing in a week that is signed, and goes on when it is open", async () => {
    const s = await floorWithPeople();
    const { cut } = s.first;
    await ok(await s.act(s.owner, cut, "start"));
    // Nothing is handed in while the timer runs.
    expect((await s.submit(thisWeek())).status).toBe(409);
    await ok(await s.request(s.owner, "POST", `${s.floor}/end-shift`, {}));
    const week = await ok(await s.submit(thisWeek()));
    expect((await s.act(s.owner, cut, "start")).status).toBe(409);
    expect(await running()).toEqual([]);
    await ok(await s.decide(week.id, "approve"));
    expect((await s.act(s.owner, cut, "start")).status).toBe(409);
    await ok(await s.decide(week.id, "reopen", "Still working"));
    await ok(await s.act(s.owner, cut, "start"));
    expect(await running()).toHaveLength(1);
  });

  it("clocks the person out with the end of their shift", async () => {
    const s = await floorWithPeople();
    await clocked(s, s.owner.id, new Date(Date.now() - 3_600_000));
    await ok(await s.request(s.owner, "POST", `${s.floor}/end-shift`, {}));
    const [entry] = await attendanceOf(s.owner.id);
    expect(entry?.clockOut).not.toBeNull();
    // Twice does no harm, and an entry from long ago stays a question.
    await ok(await s.request(s.owner, "POST", `${s.floor}/end-shift`, {}));
    await clocked(s, s.owner.id, new Date(Date.now() - 40 * 3_600_000));
    await ok(await s.request(s.owner, "POST", `${s.floor}/end-shift`, {}));
    const open = (await attendanceOf(s.owner.id)).filter(
      (row) => row.clockOut === null,
    );
    expect(open).toHaveLength(1);
  });

  it("charges a work order what the corrected time costs", async () => {
    const s = await floorWithPeople();
    await rate(s.workspaceId);
    await ok(await s.act(s.owner, s.first.cut, "start"));
    const [timer] = await running();
    if (!timer) throw new Error("timer");
    const started = new Date(Date.parse(AT));
    await db
      .update(timeEntryTable)
      .set({ startTime: started })
      .where(eq(timeEntryTable.id, timer.id));
    await ok(
      await s.request(s.owner, "PUT", `/time-entry/${timer.id}`, {
        startTime: AT,
        endTime: UNTIL,
      }),
    );
    const labour = async () => {
      const rows = await db
        .select()
        .from(workOrderCostTable)
        .where(
          and(
            eq(workOrderCostTable.workOrderId, s.first.id),
            eq(workOrderCostTable.kind, "labour"),
          ),
        );
      return rows.reduce((sum, row) => sum + Number(row.amount), 0);
    };
    expect(await labour()).toBe(120);
    const week = await ok(await s.submit(MONDAY));
    await ok(await s.decide(week.id, "approve"));
    await ok(
      await s.request(
        s.owner,
        "POST",
        `${s.weeks}/entries/${timer.id}/correct`,
        { seconds: 3600, reason: "Lunch" },
      ),
    );
    expect(await labour()).toBe(60);
    const operation = await s.open(s.owner, s.first.cut);
    expect(JSON.stringify(operation)).toContain("3600");
  });
});
