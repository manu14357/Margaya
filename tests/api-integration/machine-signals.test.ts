import { eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  machineSignalTable,
  machineStateLogTable,
  maintenanceOrderTable,
  maintenanceSettingsTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workCenterTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import {
  cleanUpMachines,
  watchMachines,
} from "../../apps/api/src/machine-signal/jobs";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  ago,
  backdate,
  iso,
  type MachineScene,
  machineEntries,
  machineScene,
  minutesOf,
  reviews,
  sourceRow,
  stateLog,
  switchMaintenance,
  unclaimed,
} from "./helpers/machine-signals";
import { type Json, ok, refused, type User } from "./helpers/production-floor";

const MINUTE = 60_000;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});

describe("running time", () => {
  const auto = { attributeTime: true };

  it("records what the machine ran while an operation is under way", async () => {
    const s = await machineScene(auto);
    const { cut } = s.first;
    await ok(await s.act(s.owner, cut, "start"));
    await backdate(cut, 60);
    await s.send(["running", 50]);
    let entries = await machineEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      operationId: cut,
      workCenterId: s.saw,
      userId: null,
      endTime: null,
      billable: false,
    });
    expect(entries.map(minutesOf)).toEqual([50]);
    // A short pause between two parts goes on as the same run.
    await s.send(["idle", 40], ["running", 37]);
    entries = await machineEntries();
    expect(entries.map(({ endTime }) => endTime)).toEqual([null]);
    // Standing still ends it where the machine stopped.
    await s.send(["idle", 20]);
    entries = await machineEntries();
    expect(entries.map(minutesOf)).toEqual([30]);
    expect(entries[0]?.endTime).not.toBeNull();
    expect(await reviews()).toEqual([]);
    await watchMachines();
    await watchMachines();
    expect(await machineEntries()).toEqual(entries);
  });

  it("asks a person about running time with nothing loaded", async () => {
    const s = await machineScene(auto);
    await s.send(["running", 60]);
    // While it runs someone may still load an operation.
    expect(await reviews()).toEqual([]);
    await s.send(["down", 30]);
    const rows = await reviews();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "open", workCenterId: s.saw });
    expect(rows.map(minutesOf)).toEqual([30]);
    expect(await machineEntries()).toEqual([]);
    await watchMachines();
    expect(await reviews()).toEqual(rows);
    const list = await ok(await s.call(s.owner, "GET", "/machines"));
    expect(list.openTime).toBe(1);
  });

  it("asks only about the time before an operation was started", async () => {
    const s = await machineScene(auto);
    await s.send(["running", 60], ["running", 0]);
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await backdate(s.first.cut, 25);
    await watchMachines();
    expect((await reviews()).map(minutesOf)).toEqual([35]);
    expect((await machineEntries()).map(minutesOf)).toEqual([25]);
  });

  it("leaves time alone when that is switched off", async () => {
    const s = await machineScene();
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await s.send(["running", 60], ["idle", 30]);
    await watchMachines();
    expect([await machineEntries(), await reviews()]).toEqual([[], []]);
  });

  it("follows the person: a machine timer they stop stays stopped", async () => {
    const s = await machineScene(auto);
    const { cut } = s.first;
    await ok(await s.act(s.owner, cut, "start", { kind: "machine" }));
    await backdate(cut, 30);
    await s.send(["running", 25]);
    expect(await machineEntries()).toHaveLength(1);
    await ok(await s.act(s.owner, cut, "pause", { kind: "machine" }));
    await s.send(["running", 0]);
    await watchMachines();
    const entries = await machineEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.endTime).not.toBeNull();
  });

  it("stops its timer when the machine goes quiet or is turned off", async () => {
    const s = await machineScene({ ...auto, offlineAfterMinutes: 10 });
    const open = async () =>
      (await machineEntries()).filter(({ endTime }) => !endTime).length;
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await backdate(s.first.cut, 90);
    await s.send(["running", 60], ["running", 20]);
    await watchMachines();
    expect(await open()).toBe(0);
    expect((await machineEntries()).map(minutesOf)).toEqual([40]);
    await s.send(["running", 2]);
    expect(await open()).toBe(1);
    await ok(
      await s.call(s.owner, "PATCH", `/sources/${s.machine.id}`, {
        active: false,
      }),
    );
    expect(await open()).toBe(0);
    expect(
      await db
        .select()
        .from(machineStateLogTable)
        .where(isNull(machineStateLogTable.endedAt)),
    ).toEqual([]);
  });

  it("records nothing on an order that takes no time any more", async () => {
    const s = await machineScene(auto);
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await backdate(s.first.cut, 90);
    await ok(
      await s.request(s.owner, "POST", `${s.orders}/${s.first.id}/pause`, {}),
    );
    await s.send(["running", 60], ["down", 30]);
    expect((await reviews()).map(minutesOf)).toEqual([30]);
  });
});

/** Only its members may see the project of the first order now. */
async function hideOrder(s: MachineScene) {
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, s.first.taskId));
  await db
    .update(projectTable)
    .set({ visibility: "restricted" })
    .where(eq(projectTable.id, task?.projectId ?? ""));
}

/** May run the machines and report work, but is no admin. */
async function planner(s: MachineScene) {
  await db.insert(workspaceRoleTable).values({
    workspaceId: s.workspaceId,
    role: "planner",
    permission: JSON.stringify({
      workspace: ["read"],
      project: ["read"],
      task: ["read"],
      work_center: ["read"],
      machine_signal: ["read", "manage"],
      work_order: ["read", "report"],
    }),
  });
  return addPerson(s.workspaceId, "Pia", "planner");
}

describe("the review of running time", () => {
  const auto = { attributeTime: true };

  it("gives time to an operation, and takes it back", async () => {
    const s = await machineScene(auto);
    const row = await unclaimed(s);
    const { cut } = s.first;
    const operations = `/time/${row.id}/operations`;
    const offered = await ok(await s.call(s.owner, "GET", operations));
    expect(offered.operations.map((one: Json) => one.id)).toEqual([cut]);
    const found = await ok(
      await s.call(s.owner, "GET", `${operations}?q=weld`),
    );
    expect(found.operations.map((one: Json) => one.name)).toEqual(["Weld"]);

    const assign = { operationId: cut };
    await ok(await s.call(s.owner, "POST", `/time/${row.id}/assign`, assign));
    expect(await machineEntries()).toMatchObject([
      {
        operationId: cut,
        startTime: row.startedAt,
        endTime: row.endedAt,
        duration: 1800,
      },
    ]);
    const decided = await ok(
      await s.call(s.owner, "GET", "/time?status=decided"),
    );
    expect(decided.items[0]).toMatchObject({
      status: "assigned",
      operation: { id: cut, order: { number: s.first.number } },
      decidedBy: { id: s.owner.id },
    });
    // Nobody decides twice.
    for (const [action, body] of [
      ["assign", assign],
      ["dismiss", { reason: "Late" }],
    ] as [string, Json][]) {
      const path = `/time/${row.id}/${action}`;
      expect((await s.call(s.owner, "POST", path, body)).status).toBe(409);
    }
    await ok(await s.call(s.owner, "POST", `/time/${row.id}/reopen`));
    expect(await machineEntries()).toEqual([]);
    expect((await reviews())[0]).toMatchObject({
      status: "open",
      operationId: null,
      decidedBy: null,
    });
  });

  it("drops time with a reason, which it needs", async () => {
    const s = await machineScene(auto);
    const row = await unclaimed(s);
    const dismiss = (reason: string) =>
      s.call(s.owner, "POST", `/time/${row.id}/dismiss`, { reason });
    expect((await dismiss("  ")).status).toBe(400);
    await ok(await dismiss("Warm-up"));
    expect((await reviews())[0]).toMatchObject({
      status: "dismissed",
      note: "Warm-up",
    });
    await ok(await s.call(s.owner, "POST", `/time/${row.id}/reopen`));
    expect((await reviews())[0]?.status).toBe("open");
  });

  it("lets one of three people decide", async () => {
    const s = await machineScene(auto);
    const row = await unclaimed(s);
    const path = `/time/${row.id}`;
    const body = { operationId: s.first.cut };
    const answers = await Promise.all([
      s.call(s.owner, "POST", `${path}/assign`, body),
      s.call(s.owner, "POST", `${path}/assign`, body),
      s.call(s.owner, "POST", `${path}/dismiss`, { reason: "Test" }),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    expect((await machineEntries()).length).toBeLessThanOrEqual(1);
  });

  it("refuses time recorded twice, and an order that takes none", async () => {
    const s = await machineScene(auto);
    const row = await unclaimed(s);
    const assign = (operationId: string) =>
      s.call(s.owner, "POST", `/time/${row.id}/assign`, { operationId });
    expect((await assign("nothing")).status).toBe(404);
    await db.insert(timeEntryTable).values({
      taskId: s.first.taskId,
      startTime: ago(50),
      endTime: ago(40),
      duration: 600,
      operationId: s.first.cut,
      workKind: "machine",
      workCenterId: s.saw,
    });
    expect(await refused(await assign(s.first.cut))).toMatchObject({
      status: 422,
      codes: ["machine_time_overlaps"],
    });
    await db.delete(timeEntryTable);
    await ok(
      await s.request(s.owner, "POST", `${s.orders}/${s.first.id}/cancel`, {
        reason: "Not needed",
      }),
    );
    expect((await refused(await assign(s.first.cut))).status).toBe(422);
    expect((await reviews())[0]?.status).toBe("open");
    expect(await machineEntries()).toEqual([]);
  });

  it("shows no order of a hidden project and books none there", async () => {
    const s = await machineScene(auto);
    const row = await unclaimed(s);
    const pia = await planner(s);
    const path = `/time/${row.id}`;
    const body = { operationId: s.first.cut };
    await ok(await s.call(s.owner, "POST", `${path}/assign`, body));
    await hideOrder(s);
    const decided = await ok(await s.call(pia, "GET", "/time?status=decided"));
    expect(decided.items[0].operation).toBeNull();
    expect(JSON.stringify(decided)).not.toContain(s.first.number);
    expect((await s.call(pia, "POST", `${path}/reopen`)).status).toBe(404);
    await ok(await s.call(s.owner, "POST", `${path}/reopen`));
    for (const search of ["", `?q=${s.first.number}`]) {
      const list = await ok(
        await s.call(pia, "GET", `${path}/operations${search}`),
      );
      expect(list.operations).toEqual([]);
    }
    expect((await s.call(pia, "POST", `${path}/assign`, body)).status).toBe(
      404,
    );
    expect(await machineEntries()).toEqual([]);
  });
});

describe("a maintenance request for a fault that lasts", () => {
  async function withRequests(s: MachineScene, requestAfterMinutes: number) {
    const [project] = await db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(eq(projectTable.workspaceId, s.workspaceId))
      .limit(1);
    await db.insert(maintenanceSettingsTable).values({
      workspaceId: s.workspaceId,
      requestProjectId: project?.id,
    });
    await ok(
      await s.call(s.owner, "PATCH", `/sources/${s.machine.id}`, {
        requestAfterMinutes,
      }),
    );
  }

  it("raises one order for one fault", async () => {
    const s = await machineScene({ offlineAfterMinutes: 60 });
    await withRequests(s, 20);
    await s.send(["down", 10]);
    expect(await watchMachines()).toMatchObject({ requests: 0 });
    const later = new Date(Date.now() + 11 * MINUTE);
    const runs = await Promise.all([
      watchMachines(later),
      watchMachines(later),
    ]);
    expect(runs.map(({ requests }) => requests).sort()).toEqual([0, 1]);
    expect(await watchMachines(later)).toMatchObject({ requests: 0 });
    const orders = await db.select().from(maintenanceOrderTable);
    expect(orders).toMatchObject([
      {
        workCenterId: s.saw,
        source: "reactive",
        impact: "down",
        createdBy: null,
      },
    ]);
    const [task] = await db
      .select()
      .from(taskTable)
      .where(eq(taskTable.id, orders[0]?.taskId ?? ""));
    expect(task?.title).toContain("Saw");
    const [center] = await db
      .select()
      .from(workCenterTable)
      .where(eq(workCenterTable.id, s.saw));
    expect(center?.downSince).not.toBeNull();
  });

  it("still raises it when the machine goes quiet after the fault (P5-13)", async () => {
    const s = await machineScene({ offlineAfterMinutes: 10 });
    await withRequests(s, 20);
    await s.send(["down", 30]);
    // Silent for 30 minutes, past its 10: the fault stands all the same.
    expect(await watchMachines()).toMatchObject({ offline: 0, requests: 1 });
    expect((await sourceRow(s.machine.id)).state).toBe("down");
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(1);
    expect(await watchMachines()).toMatchObject({ offline: 0, requests: 0 });
    // Only an up signal ends it.
    await s.send(["running", 0]);
    expect((await sourceRow(s.machine.id)).state).toBe("running");
  });

  it("raises none when an order already holds the work center down", async () => {
    const s = await machineScene();
    await withRequests(s, 5);
    await ok(
      await s.request(
        s.owner,
        "POST",
        `/maintenance/workspace/${s.workspaceId}/requests`,
        { title: "Blade broke", workCenterId: s.saw, impact: "down" },
      ),
    );
    await s.send(["down", 10]);
    expect(await watchMachines()).toMatchObject({ requests: 0 });
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(1);
  });

  it("can't be switched on without a project for requests", async () => {
    const s = await machineScene();
    const answer = await s.call(s.owner, "PATCH", `/sources/${s.machine.id}`, {
      requestAfterMinutes: 5,
    });
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain("Maintenance settings");
  });
});

describe("setting machines up", () => {
  it("allows one active machine per work center", async () => {
    const s = await machineScene();
    const another = { workCenterId: s.saw, name: "Second" };
    const path = `/sources/${s.machine.id}`;
    const add = () => s.call(s.owner, "POST", "/sources", another);
    expect((await add()).status).toBe(409);
    await ok(await s.call(s.owner, "PATCH", path, { active: false }));
    const both = await Promise.all([add(), add()]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    const on = await s.call(s.owner, "PATCH", path, { active: true });
    expect(on.status).toBe(409);
  });

  it("deletes one that never spoke, and only that", async () => {
    const s = await machineScene();
    const silent = await s.add(s.laser);
    await ok(await s.call(s.owner, "DELETE", `/sources/${silent.id}`));
    const signal = { id: "a", state: "idle" };
    expect((await s.push(silent.key, signal)).status).toBe(401);
    await s.send(["idle", 1]);
    const path = `/sources/${s.machine.id}`;
    expect((await s.call(s.owner, "DELETE", path)).status).toBe(409);
    // Its work center stays too.
    const kept = await ok(
      await s.request(s.owner, "DELETE", `/maintenance/work-centers/${s.saw}`),
    );
    expect(kept.deleted).toBe(false);
    expect(kept.references).toContainEqual({ key: "machines", count: 1 });
  });

  it("keeps every other workspace, role and app out", async () => {
    const s = await machineScene({ attributeTime: true });
    const row = await unclaimed(s);
    const viewer = await addPerson(s.workspaceId, "Vic", "viewer");
    const member = await addPerson(s.workspaceId, "Mia", "member");
    const guest = await addPerson(s.workspaceId, "Gus", "guest");
    const operator = await addPerson(s.workspaceId, "Olli", "operator");
    const { user: stranger, workspace: elsewhere } =
      await createWorkspaceMember({ role: "owner" });
    const id = s.machine.id;
    type Call = [method: string, path: string, body?: Json];
    const writes: Call[] = [
      ["POST", "/sources", { workCenterId: s.laser, name: "X" }],
      ["PATCH", `/sources/${id}`, { name: "X" }],
      ["POST", `/sources/${id}/key`],
      ["DELETE", `/sources/${id}`],
      ["GET", "/time"],
      ["GET", `/time/${row.id}/operations`],
      ["POST", `/time/${row.id}/assign`, { operationId: s.first.cut }],
      ["POST", `/time/${row.id}/dismiss`, { reason: "X" }],
      ["POST", `/time/${row.id}/reopen`],
    ];
    const status = async (as: User, [method, path, body]: Call) =>
      (await s.call(as, method, path, body)).status;
    for (const person of [viewer, member, guest, operator, stranger]) {
      for (const call of writes) {
        // A guest learns nothing of the workspace's apps, not even that.
        expect([person.name, ...call, await status(person, call)]).toEqual([
          person.name,
          ...call,
          person === guest ? 404 : 403,
        ]);
      }
    }
    // Reading states needs machine_signal:read; the key's start stays hidden.
    const history = `/machines/${s.saw}/history`;
    for (const path of ["/machines", history]) {
      expect(await status(operator, ["GET", path])).toBe(403);
      expect(await status(stranger, ["GET", path])).toBe(403);
      const text = await (await s.call(viewer, "GET", path)).text();
      expect(text).toContain("Sensor");
      expect(text).not.toContain("mgm_");
    }
    const seen = await ok(await s.call(viewer, "GET", "/machines"));
    expect(seen.openTime).toBe(0);

    // Ids of one workspace don't work under another.
    await switchMaintenance(elsewhere.id, true);
    const foreign = async ([method, path, body]: Call) =>
      (
        await s.request(
          stranger,
          method,
          `/machine-signals/${elsewhere.id}${path}`,
          body,
        )
      ).status;
    for (const call of [
      writes[1],
      writes[2],
      writes[3],
      ["GET", history],
      writes[7],
    ] as Call[]) {
      expect([call[1], await foreign(call)]).toEqual([call[1], 404]);
    }
    expect(await foreign(writes[0] as Call)).toBe(400);

    await switchMaintenance(s.workspaceId, false);
    for (const [method, path, body] of [
      ["GET", "/machines"],
      ["GET", history],
      ...writes,
    ] as Call[]) {
      const answer = await s.call(s.owner, method, path, body);
      expect([path, answer.status]).toEqual([path, 403]);
      expect(await answer.text()).toContain("APP_DISABLED");
    }
  });
});

describe("what other screens show", () => {
  it("tells the floor, the scoreboard and the history", async () => {
    const s = await machineScene();
    await ok(
      await s.push(s.machine.key, {
        signals: [
          { id: "1", state: "running", at: iso(60) },
          { id: "2", state: "down", at: iso(20), note: "E-42" },
        ],
      }),
    );
    const floorMachines = async () => {
      const { workCenters } = await ok(
        await s.request(s.owner, "GET", `${s.floor}/work-centers`),
      );
      return Object.fromEntries(
        workCenters.map((one: Json) => [one.name, one.machine?.state ?? null]),
      );
    };
    expect(await floorMachines()).toMatchObject({ Saw: "down", Laser: null });
    const board = await ok(
      await s.request(
        s.owner,
        "GET",
        `/maintenance/workspace/${s.workspaceId}/scoreboard`,
      ),
    );
    const tile = board.items.find((one: Json) => one.workCenter.id === s.saw);
    expect(tile.machine.state).toBe("down");
    // Down with no order raised, since the machine said so.
    expect(tile).toMatchObject({
      down: true,
      downSince: tile.machine.since,
      state: "alert",
    });
    const history = await ok(
      await s.call(s.owner, "GET", `/machines/${s.saw}/history?days=2`),
    );
    expect(history.days).toHaveLength(2);
    expect(history.summary).toMatchObject({ stops: 1, longestStopMinutes: 20 });
    expect(history.stops).toEqual([
      { startedAt: expect.any(String), endedAt: null, note: "E-42" },
    ]);
    expect(history.machine.state).toBe("down");
    // Without Maintenance the floor knows nothing of machines.
    await switchMaintenance(s.workspaceId, false);
    expect(await floorMachines()).toMatchObject({ Saw: null, Laser: null });
  });

  it("forgets what is too old", async () => {
    const s = await machineScene({ attributeTime: true });
    const row = await unclaimed(s);
    const day = (days: number) =>
      new Date(Date.now() + days * 24 * 60 * MINUTE);
    await cleanUpMachines(day(1));
    expect(await db.select().from(machineSignalTable)).toHaveLength(2);
    await cleanUpMachines(day(5));
    expect(await db.select().from(machineSignalTable)).toEqual([]);
    expect((await reviews())[0]?.status).toBe("open");
    await cleanUpMachines(day(31));
    expect((await reviews())[0]?.status).toBe("expired");
    const again = await s.call(s.owner, "POST", `/time/${row.id}/reopen`);
    expect(again.status).toBe(409);
    await cleanUpMachines(day(181));
    expect(await reviews()).toEqual([]);
    // The state that still lasts stays.
    expect((await stateLog(s.machine.id)).map(({ state }) => state)).toEqual([
      "down",
    ]);
  });
});
