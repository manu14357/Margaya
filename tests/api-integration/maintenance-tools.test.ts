import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  gaugeTable,
  itemTable,
  jobLeaseTable,
  notificationTable,
  projectMemberTable,
  projectTable,
  registerItemTable,
  taskTable,
  toolCheckoutTable,
  unitTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { runToolOverdueNotices } from "../../apps/api/src/tool/jobs";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The tool crib from real rows: who may read, add and hand out tools, the
// app gate, workspace walls, out and in, lost and found, the double
// check-out, the gauge gate, deleting with history, and the overdue notice.

type User = typeof schema.userTable.$inferSelect;
type Tool = {
  id: string;
  number: string;
  status: string;
  state: string;
  checkout: {
    holder: { kind: string; id: string | null; name: string | null };
  } | null;
  history: unknown[];
};

const DAY = 24 * 3_600_000;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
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
  const add = async (name = "W torque wrench", extra: object = {}) => {
    const res = await call(owner, "POST", `${w}/tools`, { name, ...extra });
    expect(res.status).toBe(201);
    return (await res.json()) as Tool;
  };
  const lend = (as: User, toolId: string, body: object = {}) =>
    call(as, "POST", `/tools/${toolId}/check-out`, {
      holderKind: "member",
      userId: member.id,
      ...body,
    });
  const giveBack = (as: User, toolId: string) =>
    call(as, "POST", `/tools/${toolId}/check-in`, { note: null });
  return {
    owner,
    admin,
    member,
    viewer,
    workspace,
    call,
    w,
    add,
    lend,
    giveBack,
  };
}

describe("who may use the tool crib", () => {
  it("lets viewers read, members hand out, and admins do everything", async () => {
    const s = await scene();
    const tool = await s.add();
    expect(tool.number).toBe("TL-0001");
    expect(tool.state).toBe("in");

    // Viewer: read only.
    expect((await s.call(s.viewer, "GET", `${s.w}/tools`)).status).toBe(200);
    expect((await s.call(s.viewer, "GET", `/tools/${tool.id}`)).status).toBe(
      200,
    );
    expect(
      (await s.call(s.viewer, "POST", `${s.w}/tools`, { name: "W file" }))
        .status,
    ).toBe(403);
    expect((await s.lend(s.viewer, tool.id)).status).toBe(403);

    // Member: read and hand out, never add or edit.
    expect(
      (await s.call(s.member, "POST", `${s.w}/tools`, { name: "W file" }))
        .status,
    ).toBe(403);
    expect(
      (
        await s.call(s.member, "PATCH", `/tools/${tool.id}`, {
          status: "lost",
        })
      ).status,
    ).toBe(403);
    expect((await s.call(s.member, "DELETE", `/tools/${tool.id}`)).status).toBe(
      403,
    );
    expect((await s.lend(s.member, tool.id)).status).toBe(200);
    expect((await s.giveBack(s.member, tool.id)).status).toBe(200);

    // Admin: everything.
    const edited = await s.call(s.admin, "PATCH", `/tools/${tool.id}`, {
      name: "W torque wrench 40 Nm",
    });
    expect(edited.status).toBe(200);
    expect(((await edited.json()) as { name: string }).name).toBe(
      "W torque wrench 40 Nm",
    );
    const other = await s.add("W spare file");
    expect((await s.call(s.admin, "DELETE", `/tools/${other.id}`)).status).toBe(
      200,
    );
  });

  it("answers 403 while the Maintenance app is off", async () => {
    const s = await scene({ appOn: false });
    expect((await s.call(s.owner, "GET", `${s.w}/tools`)).status).toBe(403);
    expect(
      (await s.call(s.owner, "POST", `${s.w}/tools`, { name: "W file" }))
        .status,
    ).toBe(403);
  });

  it("hides another workspace's tools", async () => {
    const s = await scene();
    const tool = await s.add();
    const other = await scene();
    expect(
      (await other.call(other.owner, "GET", `/tools/${tool.id}`)).status,
    ).toBe(404);
    expect((await other.lend(other.owner, tool.id)).status).toBe(404);
    expect((await other.call(other.owner, "GET", `${s.w}/tools`)).status).toBe(
      403,
    );
    // A holder from another workspace is refused.
    expect(
      (
        await s.lend(s.owner, tool.id, {
          userId: other.member.id,
        })
      ).status,
    ).toBe(400);
  });
});

describe("out and in, lost and found", () => {
  it("hands a tool out once, takes it back, and keeps the history", async () => {
    const s = await scene();
    const tool = await s.add();
    const due = new Date(Date.now() + DAY).toISOString();
    const out = await s.lend(s.owner, tool.id, { dueBackAt: due });
    expect(out.status).toBe(200);
    const outTool = (await out.json()) as Tool;
    expect(outTool.state).toBe("out");
    expect(outTool.checkout?.holder).toMatchObject({
      kind: "member",
      id: s.member.id,
    });

    // Already out: refused, and only one open checkout exists.
    expect((await s.lend(s.admin, tool.id)).status).toBe(409);
    const results = await Promise.all([
      s.lend(s.owner, tool.id),
      s.lend(s.admin, tool.id),
    ]);
    expect(results.map((res) => res.status)).toEqual([409, 409]);
    expect(
      await db.$count(toolCheckoutTable, eq(toolCheckoutTable.toolId, tool.id)),
    ).toBe(1);

    // Who has it.
    const whoHasIt = (await (
      await s.call(s.viewer, "GET", `${s.w}/tools/out`)
    ).json()) as { items: Tool[] };
    expect(whoHasIt.items.map((one) => one.id)).toEqual([tool.id]);

    // Can't be marked lost while out.
    expect(
      (
        await s.call(s.owner, "PATCH", `/tools/${tool.id}`, {
          status: "lost",
        })
      ).status,
    ).toBe(409);

    const back = await s.giveBack(s.member, tool.id);
    expect(back.status).toBe(200);
    const backTool = (await back.json()) as Tool;
    expect(backTool.state).toBe("in");
    expect(backTool.history).toHaveLength(1);
    expect((await s.giveBack(s.member, tool.id)).status).toBe(409);
    expect(
      (
        (await (await s.call(s.viewer, "GET", `${s.w}/tools/out`)).json()) as {
          items: Tool[];
        }
      ).items,
    ).toHaveLength(0);
  });

  it("refuses a lost or retired tool until it is put back in use", async () => {
    const s = await scene();
    const tool = await s.add();
    for (const status of ["lost", "retired"] as const) {
      expect(
        (await s.call(s.owner, "PATCH", `/tools/${tool.id}`, { status }))
          .status,
      ).toBe(200);
      expect((await s.lend(s.member, tool.id)).status).toBe(422);
      const listed = (await (
        await s.call(s.viewer, "GET", `${s.w}/tools?status=${status}`)
      ).json()) as { items: Tool[] };
      expect(listed.items.map((one) => one.id)).toEqual([tool.id]);
      expect(
        (
          await s.call(s.owner, "PATCH", `/tools/${tool.id}`, {
            status: "active",
          })
        ).status,
      ).toBe(200);
    }
    expect((await s.lend(s.member, tool.id)).status).toBe(200);
  });

  it("refuses a due-back time in the past", async () => {
    const s = await scene();
    const tool = await s.add();
    expect(
      (
        await s.lend(s.member, tool.id, {
          dueBackAt: new Date(Date.now() - DAY).toISOString(),
        })
      ).status,
    ).toBe(400);
  });

  it("deletes a tool only while it has no history", async () => {
    const s = await scene();
    const tool = await s.add();
    await s.lend(s.member, tool.id);
    await s.giveBack(s.member, tool.id);
    expect((await s.call(s.owner, "DELETE", `/tools/${tool.id}`)).status).toBe(
      409,
    );
    expect(
      (
        await s.call(s.owner, "PATCH", `/tools/${tool.id}`, {
          status: "retired",
        })
      ).status,
    ).toBe(200);
  });
});

describe("a tool for a work order", () => {
  /** A work order of a project, straight into the tables. */
  async function order(workspaceId: string, status: "released" | "closed") {
    const { project } = await createProjectFixture({ workspaceId });
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: project.id,
        title: "Make brackets",
        number: 1,
        status: "to-do",
        position: 1,
      })
      .returning();
    const [unit] = await db
      .insert(unitTable)
      .values({
        workspaceId,
        code: `U-${status}`,
        name: status,
        dimension: "count",
      })
      .returning();
    const [item] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number: `BRACKET-${status}`,
        kind: "part",
        name: "Bracket",
        unitId: unit?.id as string,
        tracking: "quantity",
      })
      .returning();
    const [row] = await db
      .insert(workOrderTable)
      .values({
        workspaceId,
        number: `WO-${status}`,
        taskId: task?.id as string,
        itemId: item?.id as string,
        status,
        quantity: "1",
      })
      .returning();
    return { id: row?.id as string, projectId: project.id };
  }

  it("answers for an order in a hidden project as if there was none", async () => {
    const s = await scene();
    const tool = await s.add();
    const open = await order(s.workspace.id, "released");
    const closed = await order(s.workspace.id, "closed");
    const lend = async (as: User, workOrderId: string) => {
      const res = await s.lend(as, tool.id, {
        holderKind: "work_order",
        userId: undefined,
        workOrderId,
      });
      return { status: res.status, text: await res.text() };
    };
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.workspaceId, s.workspace.id));

    const unknown = await lend(s.member, "no-such-order");
    expect(unknown.status).toBe(400);
    expect(await lend(s.member, open.id)).toEqual(unknown);
    expect(await lend(s.member, closed.id)).toEqual(unknown);
    expect(await db.select().from(toolCheckoutTable)).toHaveLength(0);

    // Somebody on the project may, and hears that the other one is closed.
    await db.insert(projectMemberTable).values(
      [open, closed].map(({ projectId }) => ({
        projectId,
        userId: s.member.id,
        role: "member",
      })),
    );
    expect((await lend(s.member, closed.id)).text).toContain("closed");
    const lent = await lend(s.member, open.id);
    expect(lent.status, lent.text).toBe(200);
    expect((JSON.parse(lent.text) as Tool).checkout?.holder).toMatchObject({
      id: open.id,
      name: "WO-released",
    });
    // The reader outside the project sees that it is out, not for what.
    const seen = await s.call(s.viewer, "GET", `/tools/${tool.id}`);
    expect(((await seen.json()) as Tool).checkout?.holder).toEqual({
      kind: "work_order",
      id: null,
      name: null,
    });
  });
});

describe("tools that are gauges", () => {
  it("stay in while the gauge is overdue or failed", async () => {
    const s = await scene();
    const [asset] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspace.id,
        kind: "asset",
        name: "W caliper",
        code: "W-CAL-1",
      })
      .returning();
    if (!asset) throw new Error("register item");
    const now = Date.now();
    await db.insert(gaugeTable).values({
      registerItemId: asset.id,
      workspaceId: s.workspace.id,
      number: "G-0001",
      lastCalibratedAt: new Date(now - 200 * DAY),
      lastResult: "pass",
      nextCalibrationDue: new Date(now - 2 * DAY),
    });
    const tool = await s.add("W caliper", { gaugeId: asset.id });
    expect(tool).toMatchObject({ gauge: { id: asset.id, status: "overdue" } });

    const overdue = await s.lend(s.member, tool.id);
    expect(overdue.status).toBe(422);
    expect(await overdue.text()).toMatch(/calibration due date/);

    await db
      .update(gaugeTable)
      .set({ lastCalibratedAt: new Date(now), lastResult: "fail" })
      .where(eq(gaugeTable.registerItemId, asset.id));
    expect((await s.lend(s.member, tool.id)).status).toBe(422);

    await db
      .update(gaugeTable)
      .set({
        lastResult: "pass",
        nextCalibrationDue: new Date(now + 100 * DAY),
      })
      .where(eq(gaugeTable.registerItemId, asset.id));
    expect((await s.lend(s.member, tool.id)).status).toBe(200);
  });
});

describe("the overdue notice", () => {
  it("tells the holder once per due-back time", async () => {
    const s = await scene();
    const tool = await s.add();
    const res = await s.lend(s.owner, tool.id, {
      dueBackAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(res.status).toBe(200);
    const past = new Date(Date.now() - 3_600_000);
    await db
      .update(toolCheckoutTable)
      .set({ dueBackAt: past })
      .where(eq(toolCheckoutTable.toolId, tool.id));

    await db.delete(jobLeaseTable);
    expect(await runToolOverdueNotices(new Date())).toMatchObject({
      notified: 1,
    });
    await expect
      .poll(async () =>
        db.$count(
          notificationTable,
          and(
            eq(notificationTable.userId, s.member.id),
            eq(notificationTable.type, "tool_overdue"),
          ),
        ),
      )
      .toBe(1);
    const [notice] = await db
      .select({ eventData: notificationTable.eventData })
      .from(notificationTable)
      .where(eq(notificationTable.type, "tool_overdue"));
    expect(JSON.stringify(notice?.eventData ?? {})).not.toMatch(
      /cost|price|rate/i,
    );

    await db.delete(jobLeaseTable);
    expect(await runToolOverdueNotices(new Date())).toMatchObject({
      notified: 0,
    });
  });
});
