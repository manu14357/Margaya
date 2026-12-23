import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  productionReasonTable,
  productionSettingsTable,
  projectMemberTable,
  projectTable,
  workOrderStopTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  running,
  type User,
} from "./helpers/production-floor";

// Why work stopped, through the real routes: a stop is written down the
// moment it happens and never refused, its reason follows, and what is no
// stop (finishing, going home, starting other work) leaves none.

beforeEach(async () => {
  await resetTestDatabase();
});

const stopsOf = (operationId: string) =>
  db
    .select()
    .from(workOrderStopTable)
    .where(eq(workOrderStopTable.operationId, operationId))
    .orderBy(asc(workOrderStopTable.stoppedAt), asc(workOrderStopTable.id));

async function scene() {
  const s = await floorScene();
  const [reason] = await db
    .insert(productionReasonTable)
    .values({ workspaceId: s.workspaceId, kind: "stop", name: "No material" })
    .returning();
  const [scrap] = await db
    .insert(productionReasonTable)
    .values({ workspaceId: s.workspaceId, kind: "scrap", name: "Bent" })
    .returning();
  const ben = await addPerson(s.workspaceId, "Ben");
  const list = async (as: User) =>
    ok(await s.request(as, "GET", `${s.floor}/orders/${s.first.id}/stops`));
  return {
    ...s,
    ben,
    list,
    reasonId: reason?.id ?? "",
    scrapId: scrap?.id ?? "",
  };
}

describe("stopping work", () => {
  it("is written down at once, and its reason follows", async () => {
    const s = await scene();
    const { cut } = s.first;
    await ok(await s.act(s.ben, cut, "start"));
    const paused = await ok(await s.act(s.ben, cut, "pause"));
    expect(paused).toMatchObject({ status: "paused" });
    const [stop] = await stopsOf(cut);
    expect(paused.stopId).toBe(stop?.id);
    expect(stop).toMatchObject({
      userId: s.ben.id,
      workCenterId: s.saw,
      reasonId: null,
      resumedAt: null,
    });
    const seen = await s.open(s.ben, cut);
    expect(seen.reasons.stop).toEqual([
      { id: s.reasonId, name: "No material" },
    ]);
    expect(seen.stop).toMatchObject({
      id: stop?.id,
      reason: null,
      canExplain: true,
    });

    // A repeat of the stop makes no second one.
    expect(await ok(await s.act(s.ben, cut, "pause"))).toMatchObject({
      status: "paused",
    });
    expect(await stopsOf(cut)).toHaveLength(1);

    await ok(
      await s.act(s.ben, cut, "stop-reason", {
        reasonId: s.reasonId,
        note: "Bars come at two",
      }),
    );
    expect((await stopsOf(cut))[0]).toMatchObject({
      reasonId: s.reasonId,
      reasonName: "No material",
      note: "Bars come at two",
    });

    await ok(await s.act(s.ben, cut, "start"));
    expect((await stopsOf(cut))[0]?.resumedAt).toBeInstanceOf(Date);
    expect((await s.open(s.ben, cut)).stop).toBeNull();

    const { stops, more } = await s.list(s.owner);
    expect(more).toBe(false);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      operation: { id: cut, name: "Cut" },
      stoppedBy: { id: s.ben.id },
      reason: "No material",
    });

    // A renamed reason keeps its old name on the order; the dashboard counts
    // by what it is called now.
    await db
      .update(productionReasonTable)
      .set({ name: "Waiting for material" })
      .where(eq(productionReasonTable.id, s.reasonId));
    expect((await s.list(s.owner)).stops[0].reason).toBe("No material");
    const dashboard = await ok(
      await s.request(
        s.owner,
        "GET",
        `/production/${s.workspaceId}/dashboard?days=30`,
      ),
    );
    expect(dashboard.stopsByReason).toEqual([
      {
        reason: "Waiting for material",
        stops: 1,
        seconds: expect.any(Number),
      },
    ]);
  });

  it("never waits for a reason, also when one is required", async () => {
    const s = await scene();
    const { cut } = s.first;
    await db
      .update(productionSettingsTable)
      .set({ requireStopReason: true })
      .where(eq(productionSettingsTable.workspaceId, s.workspaceId));
    await ok(await s.act(s.ben, cut, "start"));
    const paused = await ok(await s.act(s.ben, cut, "pause"));
    expect(paused.stopId).toBeTruthy();
    expect(await running(s.ben.id)).toHaveLength(0);
    expect((await s.open(s.ben, cut)).stopReasonRequired).toBe(true);
    for (const [body, status] of [
      [{}, 400],
      [{ note: "   " }, 400],
      // A scrap reason is no stop reason.
      [{ reasonId: s.scrapId }, 400],
      [{ reasonId: "nope" }, 400],
      [{ reasonId: s.reasonId, stopId: "nope" }, 404],
      [{ note: "Fire drill" }, 200],
    ] as const) {
      const answer = await s.act(s.ben, cut, "stop-reason", { ...body });
      expect(answer.status, JSON.stringify(body)).toBe(status);
    }
    expect((await stopsOf(cut))[0]?.note).toBe("Fire drill");
  });

  it("counts an operation that stands still, not one that others work on", async () => {
    const s = await scene();
    const { cut } = s.first;
    const eva = await addPerson(s.workspaceId, "Eva", "operator");
    await ok(await s.act(s.ben, cut, "start"));
    await ok(await s.act(eva, cut, "start"));
    await ok(await s.act(s.ben, cut, "start", { kind: "machine" }));
    const first = await ok(await s.act(s.ben, cut, "pause"));
    expect(first).toMatchObject({ status: "in_progress", stopId: null });
    await ok(await s.act(eva, cut, "pause"));
    expect(await stopsOf(cut)).toHaveLength(0);
    const last = await ok(
      await s.act(s.ben, cut, "pause", { kind: "machine" }),
    );
    expect(last.stopId).toBeTruthy();
    // It is Ben's stop: Eva can't speak for him, the planner can.
    const named = { stopId: last.stopId, reasonId: s.reasonId };
    expect((await s.act(eva, cut, "stop-reason", named)).status).toBe(403);
    expect(
      await ok(await s.act(eva, cut, "stop-reason", { note: "Mine?" })),
    ).toEqual({ stopId: null });
    await ok(await s.act(s.owner, cut, "stop-reason", named));
  });

  it("leaves no stop after finishing, going home or starting other work", async () => {
    const s = await scene();
    const { cut } = s.first;
    const second = await s.order();
    await ok(await s.act(s.ben, cut, "start", { kind: "setup" }));
    await ok(await s.act(s.ben, cut, "start"));
    await ok(await s.act(s.ben, second.cut, "start"));
    expect(await stopsOf(cut)).toHaveLength(0);
    await ok(await s.request(s.ben, "POST", `${s.floor}/end-shift`, {}));
    expect(await stopsOf(second.cut)).toHaveLength(0);
    await ok(await s.act(s.ben, cut, "start"));
    await ok(await s.act(s.ben, cut, "finish", { good: "10" }));
    expect(await stopsOf(cut)).toHaveLength(0);
    // A stop that stands when the work is finished ends with it.
    await ok(await s.act(s.ben, second.cut, "start"));
    await ok(await s.act(s.ben, second.cut, "pause"));
    await ok(await s.act(s.ben, second.cut, "finish", { good: "10" }));
    const [stop] = await stopsOf(second.cut);
    expect(stop?.resumedAt).toBeInstanceOf(Date);
  });

  it("takes the timer in the header and a paused order as stops too", async () => {
    const s = await scene();
    const { cut } = s.first;
    const { timeEntryId } = await ok(await s.act(s.ben, cut, "start"));
    await ok(
      await s.request(s.ben, "POST", `/time-entry/${timeEntryId}/stop`, {}),
    );
    expect(await stopsOf(cut)).toHaveLength(1);
    await ok(await s.act(s.ben, cut, "start"));
    const pause = `${s.orders}/${s.first.id}/pause`;
    expect(
      (await s.request(s.owner, "POST", pause, { reasonId: "nope" })).status,
    ).toBe(400);
    expect(await running(s.ben.id)).toHaveLength(1);
    await ok(
      await s.request(s.owner, "POST", pause, {
        reasonId: s.reasonId,
        note: "Supplier is late",
      }),
    );
    const stops = await stopsOf(cut);
    expect(stops).toHaveLength(2);
    expect(stops[1]).toMatchObject({
      userId: s.owner.id,
      reasonName: "No material",
      note: "Supplier is late",
      resumedAt: null,
    });
    const history = await ok(
      await s.request(
        s.owner,
        "GET",
        `/workspace/${s.workspaceId}/records/work_order/${s.first.id}/history`,
      ),
    );
    expect(JSON.stringify(history)).toContain("No material: Supplier is late");
  });

  it("keeps the time of a stop and a reason that waited offline", async () => {
    const s = await scene();
    const { cut } = s.first;
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000).toISOString();
    const times = [50, 40, 39, 30, 20, 19];
    const [start, stop, why, again, end, whyEnd] = times.map(minutesAgo);
    const play: [string, Json][] = [
      ["start", { occurredAt: start }],
      ["pause", { occurredAt: stop }],
      ["start", { occurredAt: again }],
      ["pause", { occurredAt: end }],
      // The answers come late; each finds the stop before it.
      ["stop-reason", { occurredAt: why, note: "First" }],
      ["stop-reason", { occurredAt: whyEnd, reasonId: s.reasonId }],
    ];
    for (const [action, body] of play) {
      const key = { "Idempotency-Key": `offline-${body.occurredAt}` };
      await ok(await s.act(s.ben, cut, action, body, key));
      await ok(await s.act(s.ben, cut, action, body, key));
    }
    const rows = await stopsOf(cut);
    expect(rows.map((row) => row.stoppedAt.toISOString())).toEqual([stop, end]);
    expect(rows.map((row) => row.note ?? row.reasonName)).toEqual([
      "First",
      "No material",
    ]);
    expect(rows[0]?.resumedAt?.toISOString()).toBe(again);
  });
});

describe("who sees and writes them", () => {
  it("keeps viewers to reading and hidden projects out", async () => {
    const s = await scene();
    const { cut } = s.first;
    await ok(await s.act(s.ben, cut, "start"));
    await ok(await s.act(s.ben, cut, "pause"));
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    expect((await s.list(viewer)).stops[0].canExplain).toBe(false);
    expect(
      (await s.act(viewer, cut, "stop-reason", { note: "x" })).status,
    ).toBe(403);
    const stopsPath = `${s.floor}/orders/${s.first.id}/stops`;
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    expect([403, 404]).toContain(
      (await s.request(guest, "GET", stopsPath)).status,
    );
    const other = await floorScene();
    expect((await s.request(other.owner, "GET", stopsPath)).status).toBe(404);

    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    await db.delete(projectMemberTable);
    const member = await addWorkspaceMember(s.workspaceId, "member");
    expect((await s.request(member, "GET", stopsPath)).status).toBe(404);
    const dashboard = await ok(
      await s.request(
        member,
        "GET",
        `/production/${s.workspaceId}/dashboard?days=30`,
      ),
    );
    expect(dashboard.stopsByReason).toEqual([]);

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspaceId));
    expect((await s.request(s.owner, "GET", stopsPath)).status).toBe(403);
  });
});
