import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  machineSourceTable,
  machineStateLogTable,
  maintenanceOrderTable,
  workCenterTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { syncOrdersForTasks } from "../../apps/api/src/maintenance/orders";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// OEE and MTBF from real rows: who may read them, the app gate, and the
// running time from working hours less downtime or from machine signals.

type User = typeof schema.userTable.$inferSelect;

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
  });
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "maintenance",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/maintenance${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const w = `/workspace/${workspace.id}`;
  /** A work center that works round the clock, so planned time is known. */
  const addWorkCenter = async (name: string) => {
    const res = await call(owner, "POST", `${w}/work-centers`, { name });
    expect(res.status).toBe(200);
    const center = (await res.json()) as { id: string };
    await db
      .update(workCenterTable)
      .set({ alwaysOn: true })
      .where(eq(workCenterTable.id, center.id));
    return center;
  };
  /** A down order on the work center, done, that kept it down [raised, ended]. */
  const downFor = async (
    workCenterId: string,
    raised: number,
    ended: number,
  ) => {
    const res = await call(owner, "POST", "/orders", {
      projectId: project.id,
      title: "Hydraulic leak",
      workCenterId,
      impact: "down",
    });
    expect(res.status).toBe(200);
    const order = await res.json();
    await db
      .update(schema.taskTable)
      .set({ columnId: columns.done.id, status: "done" })
      .where(eq(schema.taskTable.id, order.task.id));
    await syncOrdersForTasks([order.task.id], member.id);
    await db
      .update(maintenanceOrderTable)
      .set({
        createdAt: ago(raised),
        actualStart: ago(raised),
        actualEnd: ago(ended),
      })
      .where(eq(maintenanceOrderTable.id, order.id));
  };
  const from = ago(48).toISOString().slice(0, 10);
  const oee = async (as: User = viewer, query = `?from=${from}`) =>
    call(as, "GET", `${w}/oee${query}`);
  return {
    owner,
    member,
    viewer,
    workspace,
    call,
    w,
    from,
    addWorkCenter,
    downFor,
    oee,
  };
}

async function giveRole(
  workspaceId: string,
  userId: string,
  permission: Record<string, string[]>,
) {
  await db.insert(schema.workspaceRoleTable).values({
    workspaceId,
    role: "limited",
    permission: JSON.stringify({
      workspace: ["read"],
      project: ["read"],
      ...permission,
    }),
  });
  await db
    .update(schema.workspaceUserTable)
    .set({ role: "limited" })
    .where(eq(schema.workspaceUserTable.userId, userId));
}

describe("who may read OEE", () => {
  it("answers viewers, members and admins", async () => {
    const s = await scene();
    const admin = await addWorkspaceMember(s.workspace.id, "admin");
    await s.addWorkCenter("Press 1");
    for (const as of [s.viewer, s.member, admin, s.owner]) {
      expect((await s.oee(as)).status).toBe(200);
    }
  });

  it("answers 403 APP_DISABLED while Maintenance is off", async () => {
    const s = await scene({ appOn: false });
    const res = await s.oee(s.owner);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("APP_DISABLED");
  });

  it("needs maintenance:read and work_center:read", async () => {
    const s = await scene();
    await giveRole(s.workspace.id, s.member.id, { work_center: ["read"] });
    expect((await s.oee(s.member)).status).toBe(403);
    await db
      .update(schema.workspaceRoleTable)
      .set({
        permission: JSON.stringify({
          workspace: ["read"],
          project: ["read"],
          maintenance: ["read"],
        }),
      })
      .where(eq(schema.workspaceRoleTable.workspaceId, s.workspace.id));
    expect((await s.oee(s.member)).status).toBe(403);
  });

  it("refuses someone from another workspace", async () => {
    const s = await scene();
    await s.addWorkCenter("Press 1");
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const res = await s.oee(stranger);
    expect([403, 404]).toContain(res.status);
  });

  it("rejects a malformed, far-off or too long period, for the KPIs too", async () => {
    const s = await scene();
    await s.addWorkCenter("Press 1");
    for (const query of [
      "?from=yesterday",
      "?from=0001-01-01",
      "?from=0001-01-01&to=9999-12-31",
      "?to=9999-12-31",
      "?from=2026-02-30",
    ]) {
      expect((await s.oee(s.viewer, query)).status, query).toBe(400);
      const kpis = await s.call(s.viewer, "GET", `${s.w}/kpis${query}`);
      expect(kpis.status, query).toBe(400);
    }
    const long = await s.oee(s.viewer, "?from=2001-01-01&to=2004-01-01");
    expect(long.status).toBe(400);
    expect(await long.text()).toContain("at most 2 years");
    const year = await s.call(
      s.viewer,
      "GET",
      `${s.w}/kpis?from=2024-01-01&to=2025-12-31`,
    );
    expect(year.status).toBe(200);
  });
});

describe("OEE figures", () => {
  it("takes running time from working hours less downtime", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    await s.downFor(wc.id, 5, 3);
    const body = await (await s.oee()).json();
    expect(body.productionOn).toBe(false);
    const row = body.workCenters.find((r: { id: string }) => r.id === wc.id);
    expect(row.source).toBe("calendar");
    expect(row.downMinutes).toBe(120);
    expect(row.plannedMinutes).toBeGreaterThan(24 * 60);
    expect(
      Math.abs(row.runningMinutes - (row.plannedMinutes - 120)),
    ).toBeLessThanOrEqual(1);
    expect(row.availability).toBeCloseTo(
      row.runningMinutes / row.plannedMinutes,
      2,
    );
    // Without Production there are no pieces: no performance, no OEE.
    expect(row.performance).toBeNull();
    expect(row.quality).toBeNull();
    expect(row.oee).toBeNull();
    expect(row.good).toBeNull();
    expect(body.total.availability).toBeCloseTo(row.availability, 3);
  });

  /** A machine's log on the work center: [state, from hours ago, to]. */
  async function signals(
    workspaceId: string,
    workCenterId: string,
    log: ["running" | "idle" | "down" | "offline", number, number | null][],
  ) {
    const [machine] = await db
      .insert(machineSourceTable)
      .values({
        workspaceId,
        workCenterId,
        name: "Sensor",
        keyHash: `hash-${workCenterId}`,
        keyPrefix: "mk_test",
      })
      .returning();
    if (!machine) throw new Error("no machine");
    await db.insert(machineStateLogTable).values(
      log.map(([state, start, end]) => ({
        workspaceId,
        sourceId: machine.id,
        workCenterId,
        state,
        startedAt: ago(start),
        endedAt: end === null ? null : ago(end),
      })),
    );
  }
  const rowOf = (body: { workCenters: { id: string }[] }, id: string) =>
    // biome-ignore lint/suspicious/noExplicitAny: a response body
    body.workCenters.find((row) => row.id === id) as any;

  it("takes running time from machine signals when the machine was heard throughout", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Lathe 2");
    await signals(s.workspace.id, wc.id, [
      ["idle", 100, 5],
      ["running", 5, 3],
      ["idle", 3, null],
    ]);
    // Down by an order meanwhile: what the machine said counts.
    await s.downFor(wc.id, 5, 4);
    const row = rowOf(await (await s.oee()).json(), wc.id);
    expect(row.source).toBe("machine");
    expect(row.runningMinutes).toBe(120);
    expect(row.availability).toBeCloseTo(120 / row.plannedMinutes, 3);
  });

  it("counts the time a machine wasn't heard by the calendar, not as stopped", async () => {
    const s = await scene();
    // Connected ten hours ago, offline for four of them.
    const wc = await s.addWorkCenter("Lathe 2");
    await signals(s.workspace.id, wc.id, [
      ["running", 10, 8],
      ["offline", 8, 4],
      ["idle", 4, null],
    ]);
    const row = rowOf(await (await s.oee()).json(), wc.id);
    expect(row.source).toBe("mixed");
    // Of the ten hours only the four idle ones it was heard don't count.
    expect(
      Math.abs(row.plannedMinutes - row.runningMinutes - 240),
    ).toBeLessThanOrEqual(1);
  });

  it("chooses the source of MTBF per period", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Lathe 2");
    const now = new Date();
    const day = (offset: number) =>
      new Date(now.getTime() - offset * 24 * HOUR).toISOString().slice(0, 10);
    const sinceMidnight =
      (now.getTime() - Date.parse(`${day(0)}T00:00:00Z`)) / HOUR;
    // Connected at the start of today; a failure yesterday and one today.
    await signals(s.workspace.id, wc.id, [["running", sinceMidnight, null]]);
    await s.downFor(wc.id, sinceMidnight + 6, sinceMidnight + 5);
    await s.downFor(wc.id, sinceMidnight / 2, sinceMidnight / 3);
    const kpis = await (
      await s.call(s.viewer, "GET", `${s.w}/kpis?from=${day(0)}&to=${day(0)}`)
    ).json();
    expect(kpis.mtbfByWorkCenter[0].source).toBe("machine");
    // Before the machine: 24 working hours less one down, not zero.
    expect(kpis.previous.operatingMinutes).toBe(23 * 60);
    expect(kpis.previous.mtbfMinutes).toBe(23 * 60);
  });

  it("narrows to one work center", async () => {
    const s = await scene();
    const one = await s.addWorkCenter("Press 1");
    await s.addWorkCenter("Press 2");
    const body = await (
      await s.oee(s.viewer, `?from=${s.from}&workCenterId=${one.id}`)
    ).json();
    expect(body.workCenters.map((r: { id: string }) => r.id)).toEqual([one.id]);
  });

  it("works out MTBF in the KPIs from running time and failures", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    await s.downFor(wc.id, 5, 3);
    await s.downFor(wc.id, 2, 1);
    const kpis = await (
      await s.call(s.viewer, "GET", `${s.w}/kpis?from=${s.from}`)
    ).json();
    expect(kpis.current.failures).toBe(2);
    expect(kpis.current.operatingMinutes).toBeGreaterThan(0);
    expect(kpis.current.mtbfMinutes).toBeCloseTo(
      kpis.current.operatingMinutes / 2,
      0,
    );
    expect(kpis.mtbfByWorkCenter[0]).toMatchObject({
      id: wc.id,
      source: "calendar",
      failures: 2,
    });
    expect(kpis.previous.mtbfMinutes).toBeNull();
  });
});
