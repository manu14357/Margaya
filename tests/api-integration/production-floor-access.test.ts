import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inspectionRunTable,
  notificationTable,
  processTable,
  processWorkCenterTable,
  projectMemberTable,
  projectTable,
  recordEventTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderUnitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  operationRow,
  refused,
  type User,
} from "./helpers/production-floor";

// Planning the floor, and who may see and do what there.

beforeEach(async () => {
  await resetTestDatabase();
});

describe("planning the floor", () => {
  it("ranks, moves and assigns, and tells the person once", async () => {
    const s = await floorScene();
    const second = await s.order({ priority: "urgent" });
    const ben = await addPerson(s.workspaceId, "Ben");
    const { cut } = s.first;
    const queue = async (workCenterId = s.saw) =>
      (
        await ok(
          await s.request(
            s.owner,
            "GET",
            `${s.floor}/queue?workCenterId=${workCenterId}`,
          ),
        )
      ).cards.map((card: Json) => card.id);

    expect(await queue()).toEqual([second.cut, cut]);
    await ok(await s.plan(cut, { position: "first" }));
    expect(await queue()).toEqual([cut, second.cut]);
    await ok(await s.plan(cut, { position: { after: second.cut } }));
    expect(await queue()).toEqual([second.cut, cut]);
    await ok(await s.plan(cut, { position: "auto" }));
    expect(await queue()).toEqual([second.cut, cut]);

    await ok(await s.plan(cut, { assigneeId: ben.id }));
    await ok(await s.plan(cut, { assigneeId: ben.id }));
    await ok(await s.plan(second.cut, { assigneeId: s.owner.id }));
    const notices = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, "operation_assigned"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      userId: ben.id,
      resourceId: s.first.taskId,
      eventData: { operationId: cut, operationName: "Cut" },
    });
    const mine = await ok(await s.request(ben, "GET", `${s.floor}/mine`));
    expect(mine.assigned.map((card: Json) => card.id)).toEqual([cut]);

    await ok(await s.plan(cut, { workCenterId: s.laser }));
    expect(await queue(s.laser)).toEqual([cut]);
    await ok(await s.act(ben, cut, "start"));
    const now = await ok(await s.request(ben, "GET", `${s.floor}/mine`));
    expect(now.running.map((card: Json) => card.id)).toEqual([cut]);
    expect(now.assigned).toEqual([]);
    expect(
      await refused(await s.plan(cut, { workCenterId: s.saw })),
    ).toMatchObject({ status: 422, codes: ["timers_running"] });
    expect((await s.plan(cut, {})).status).toBe(400);
    expect((await s.plan(cut, { position: { after: "nope" } })).status).toBe(
      400,
    );
  });

  it("keeps a process to its work centers, and people to the workspace", async () => {
    const s = await floorScene();
    const { cut } = s.first;
    const [process] = await db
      .insert(processTable)
      .values({ workspaceId: s.workspaceId, name: "Sawing" })
      .returning();
    const processId = process?.id ?? "";
    await db
      .insert(processWorkCenterTable)
      .values({ processId, workCenterId: s.saw });
    await db
      .update(workOrderOperationTable)
      .set({ processId })
      .where(eq(workOrderOperationTable.id, cut));
    expect(
      await refused(await s.plan(cut, { workCenterId: s.laser })),
    ).toMatchObject({ status: 422, codes: ["process_elsewhere"] });
    const other = await createWorkspaceMember({ role: "member" });
    const [foreign] = await db
      .insert(workCenterTable)
      .values({ workspaceId: other.workspace.id, name: "Elsewhere" })
      .returning();
    expect((await s.plan(cut, { workCenterId: foreign?.id })).status).toBe(400);
    expect(
      await refused(await s.plan(cut, { assigneeId: other.user.id })),
    ).toMatchObject({ status: 422, codes: ["assignee_no_access"] });
    expect((await s.plan(cut, { workCenterId: null })).status).toBe(200);
  });
});

describe("who may", () => {
  it("lets a viewer look, an operator work, and nobody outside in", async () => {
    const s = await floorScene();
    const { cut } = s.first;
    const viewer = await addPerson(s.workspaceId, "Vic", "viewer");
    expect(await s.open(viewer, cut)).toMatchObject({
      canReport: false,
      canOverride: false,
    });
    const actions: [string, Json][] = [
      ["start", {}],
      ["pause", {}],
      ["reports", { kind: "good", quantity: "1" }],
      ["finish", {}],
      ["reopen", {}],
      ["steps/x/answers", { value: true }],
    ];
    for (const [action, body] of actions) {
      const response = await s.act(viewer, cut, action, body);
      expect([action, response.status]).toEqual([action, 403]);
    }
    const end = `${s.floor}/end-shift`;
    expect((await s.request(viewer, "POST", end, {})).status).toBe(403);
    expect((await s.plan(cut, { position: "first" }, viewer)).status).toBe(403);

    const olga = await addPerson(s.workspaceId, "Olga", "operator");
    await ok(await s.act(olga, cut, "start"));
    await ok(await s.good(olga, cut, "1"));
    expect((await s.plan(cut, { position: "first" }, olga)).status).toBe(403);

    const other = await createWorkspaceMember({ role: "owner" });
    expect((await s.act(other.user, cut, "start")).status).toBe(404);
    expect(
      (await s.request(other.user, "GET", `${s.floor}/queue`)).status,
    ).toBe(403);
    // Another workspace's path doesn't reach this one's operation.
    const elsewhere = `/production/${other.workspace.id}/floor/operations/${cut}`;
    expect((await s.request(other.user, "GET", elsewhere)).status).toBe(404);
  });

  it("opens a finished operation again only for who may change the order", async () => {
    const s = await floorScene();
    const { cut } = s.first;
    const mia = await addPerson(s.workspaceId, "Mia");
    const olga = await addPerson(s.workspaceId, "Olga", "operator");
    await ok(await s.good(olga, cut, "10"));
    await ok(await s.act(olga, cut, "finish"));
    // Mia's workspace role may; her role in this private project may not.
    const visibility = (value: "open" | "restricted") =>
      db
        .update(projectTable)
        .set({ visibility: value })
        .where(eq(projectTable.id, s.project.id));
    await visibility("restricted");
    await db.insert(projectMemberTable).values(
      [olga, mia].map(({ id }) => ({
        projectId: s.project.id,
        userId: id,
        role: "operator",
      })),
    );
    for (const person of [olga, mia]) {
      expect((await s.open(person, cut)).canOverride).toBe(false);
      expect((await s.act(person, cut, "reopen")).status).toBe(403);
    }
    expect((await operationRow(cut)).status).toBe("done");
    await visibility("open");
    await ok(await s.act(mia, cut, "reopen"));
    expect((await operationRow(cut)).status).not.toBe("done");
  });

  it("hides the work of a project someone can't see", async () => {
    const s = await floorScene({ serial: true, quantity: "2" });
    const { cut, number } = s.first;
    const mia = await addPerson(s.workspaceId, "Mia");
    const [unit] = await db.select().from(workOrderUnitTable).limit(1);
    await ok(await s.plan(cut, { assigneeId: mia.id }));
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const read = (path: string) => s.request(mia, "GET", `${s.floor}/${path}`);
    for (const path of ["queue", "mine", `scan?code=${number}`]) {
      const body = JSON.stringify(await ok(await read(path)));
      expect(body, path).not.toContain(number);
      expect(body, path).not.toContain(cut);
    }
    const centers = await ok(await read("work-centers"));
    expect(centers.unassigned).toBe(0);
    expect(
      centers.workCenters.every((one: Json) => one.ready + one.waiting === 0),
    ).toBe(true);
    for (const path of [`operations/${cut}`, `units/${unit?.lotId}`]) {
      expect([path, (await read(path)).status]).toEqual([path, 404]);
    }
    expect((await s.act(mia, cut, "start")).status).toBe(404);

    await db.insert(projectMemberTable).values({
      projectId: s.project.id,
      userId: mia.id,
      role: "member",
    });
    await ok(await s.act(mia, cut, "start"));
  });

  it("doesn't name the hidden order a machine runs for, nor keep its name", async () => {
    const s = await floorScene();
    const mia = await addPerson(s.workspaceId, "Mia");
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "Quiet line",
      slug: "QUI",
    });
    const quiet = await s.order({ projectId: project.id });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const machine = (as: User, operationId: string, body: Json = {}) =>
      s.act(as, operationId, "start", { kind: "machine", ...body });
    const accept = { acknowledgedWarnings: ["machine_busy"] };
    const unnamed = {
      code: "machine_busy",
      values: { number: null, operation: null },
      target: null,
    };

    await ok(await machine(s.owner, quiet.cut));
    const hidden = await machine(mia, s.first.cut);
    const said = await hidden.text();
    expect(hidden.status, said).toBe(409);
    expect(JSON.parse(said).problems).toMatchObject([unnamed]);
    expect(said).not.toContain(quiet.number);
    expect(said).not.toContain(quiet.cut);

    // Who may see it is told.
    const seen = await machine(s.owner, s.first.cut);
    expect(JSON.parse(await seen.text()).problems).toMatchObject([
      {
        values: { number: quiet.number, operation: "Cut" },
        target: { type: "work_order_operation", id: quiet.cut },
      },
    ]);

    // Accepted by either, the order's history names neither.
    await ok(await machine(s.owner, s.first.cut, accept));
    const history = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, s.first.id),
          eq(recordEventTable.action, "warnings_acknowledged"),
        ),
      );
    const kept = JSON.stringify(history);
    expect(kept).toContain("machine_busy");
    expect(kept).not.toContain(quiet.number);
    expect(kept).not.toContain(quiet.cut);
  });

  it("answers 403 while the app is off", async () => {
    const s = await floorScene();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "production"),
        ),
      );
    for (const path of ["queue", "mine", `operations/${s.first.cut}`]) {
      const response = await s.request(s.owner, "GET", `${s.floor}/${path}`);
      expect([path, response.status]).toEqual([path, 403]);
    }
    expect((await s.act(s.owner, s.first.cut, "start")).status).toBe(403);
  });
});

describe("what other apps show of it", () => {
  it("shows a work center on a wallboard: what runs and what comes next", async () => {
    const s = await floorScene();
    const { cut, number } = s.first;
    const second = await s.order();
    await ok(await s.act(s.owner, cut, "start"));
    const boards = `/wallboard/project/${s.project.id}`;
    const slide = { source: "work_center", dwellSeconds: 20 };
    expect(
      (
        await s.request(s.owner, "POST", boards, {
          name: "Saw",
          slides: [{ ...slide, workCenterId: "nope" }],
        })
      ).status,
    ).toBe(400);
    const { token } = await ok(
      await s.request(s.owner, "POST", boards, {
        name: "Saw",
        slides: [{ ...slide, workCenterId: s.saw }],
      }),
    );
    const screen = `/wallboard-screen/${token}`;
    const summary = await ok(await s.request(s.owner, "GET", screen));
    expect(summary.slides).toMatchObject([
      { source: "work_center", name: "Saw", layout: "queue" },
    ]);
    const content = await ok(
      await s.request(s.owner, "GET", `${screen}/slides/0`),
    );
    expect(content.queue).toMatchObject({
      down: false,
      running: [{ order: number, operation: "Cut", people: [s.owner.name] }],
      next: [{ order: second.number, operation: "Cut", ready: true }],
      waitingCount: 1,
    });
    expect(JSON.stringify(content)).not.toContain(cut);
  });

  it("ties an inspection to its operation, and only to one of its order", async () => {
    const s = await floorScene();
    const second = await s.order();
    await db
      .update(projectTable)
      .set({ inspectionsEnabled: true })
      .where(eq(projectTable.id, s.project.id));
    const checklist = await ok(
      await s.request(
        s.owner,
        "POST",
        `/inspection/project/${s.project.id}/checklists`,
        {
          name: "First piece",
          sections: [
            {
              id: "size",
              title: "Size",
              items: [{ id: "fits", kind: "pass_fail", label: "Fits" }],
            },
          ],
        },
      ),
    );
    const start = (operationId: string) =>
      s.request(s.owner, "POST", `/inspection/task/${s.first.taskId}`, {
        checklistId: checklist.id,
        start: true,
        operationId,
      });
    expect((await start(second.cut)).status).toBe(400);
    const run = await ok(await start(s.first.cut));
    const [row] = await db
      .select({ operationId: inspectionRunTable.operationId })
      .from(inspectionRunTable)
      .where(eq(inspectionRunTable.id, run.id));
    expect(row?.operationId).toBe(s.first.cut);
  });
});
