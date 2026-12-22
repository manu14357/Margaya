import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  columnTable,
  itemTable,
  productionSettingsTable,
  projectMemberTable,
  projectTable,
  siteTable,
  taskTable,
  workOrderTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import type { Json, User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Cancelling a sales order with the work made for it: the picked work
// orders and tasks are cancelled in the same step, each with its own right
// in its own project; the rest stays open and is warned about.

beforeEach(async () => {
  await resetTestDatabase();
});

const codesOf = (res: { json: Json }) =>
  (res.json.problems as Json[] | undefined)?.map((problem) => problem.code);

async function scene() {
  const s = await sellingScene({ apps: ["items", "sales", "production"] });
  const { workspaceId, owner } = s;
  const customerId = await s.customer("Northwind");
  const itemId = await s.item("BOLT");
  await db
    .update(itemTable)
    .set({ revisionStatus: "released" })
    .where(eq(itemTable.id, itemId));
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const { project } = await createProjectFixture({ workspaceId });
  await db.insert(columnTable).values({
    projectId: project.id,
    name: "Cancelled",
    slug: "cancelled",
    position: 9,
    group: "cancelled",
    isFinal: true,
  });
  await db.insert(productionSettingsTable).values({
    workspaceId,
    defaultProjectId: project.id,
    defaultSiteId: site?.id ?? "",
  });
  const orders = `/sales/${workspaceId}/orders`;
  const created = await s.ok(owner, "POST", orders, {
    customerId,
    lines: [
      { itemId, quantity: "10", unitPrice: "2" },
      { itemId, quantity: "5", unitPrice: "2" },
    ],
  });
  const id = created.id as string;
  const confirmed = await s.request(owner, "POST", `${orders}/${id}/confirm`, {
    acknowledgedWarnings: ["price_missing", "promised_date_missing"],
  });
  expect(confirmed.status, confirmed.text).toBe(200);
  const lineIds = (await s.ok(owner, "GET", `${orders}/${id}`)).lines.map(
    (line: Json) => line.id,
  ) as string[];
  const make = async (lineIndex: number, body: Json) => {
    const res = await s.request(
      owner,
      "POST",
      `${orders}/${id}/lines/${lineIds[lineIndex]}/make`,
      { projectId: project.id, ...body },
    );
    expect(res.status, res.text).toBe(200);
    return res.json;
  };
  const wo = await make(0, { as: "work_order" });
  const taskA = await make(1, { as: "task", quantity: "2" });
  const taskB = await make(1, { as: "task", quantity: "3" });
  const order = async (as: User = owner) => s.ok(as, "GET", `${orders}/${id}`);
  const workIds = async () => {
    const lines = (await order()).lines as Json[];
    const all = lines.flatMap((line) => line.work as Json[]);
    const of = (taskId: string) =>
      all.find((work) => work.task?.id === taskId)?.id as string;
    return {
      wo: of(wo.taskId),
      taskA: of(taskA.taskId),
      taskB: of(taskB.taskId),
    };
  };
  const cancel = (body: Json, as: User = owner) =>
    s.request(as, "POST", `${orders}/${id}/cancel`, body);
  const groupOf = async (taskId: string) => {
    const [row] = await db
      .select({ group: columnTable.group })
      .from(taskTable)
      .innerJoin(columnTable, eq(columnTable.id, taskTable.columnId))
      .where(eq(taskTable.id, taskId));
    return row?.group;
  };
  const woStatus = async () => {
    const [row] = await db
      .select({ status: workOrderTable.status })
      .from(workOrderTable)
      .where(eq(workOrderTable.id, wo.workOrderId));
    return row?.status;
  };
  return {
    ...s,
    project,
    id,
    wo,
    taskA,
    taskB,
    order,
    workIds,
    cancel,
    groupOf,
    woStatus,
  };
}

describe("cancelling a sales order with its work", () => {
  it("cancels the picked work order and task in the same step, and warns about the rest", async () => {
    const s = await scene();
    const ids = await s.workIds();
    const cancelWork = [ids.wo, ids.taskA];

    const warned = await s.cancel({ cancelWork });
    expect(warned.status, warned.text).toBe(409);
    // Only the task left out is still open work.
    expect(codesOf(warned)).toEqual(["work_open"]);
    expect(warned.json.problems[0].values.count).toBe(1);
    expect(await s.woStatus()).not.toBe("cancelled");

    const done = await s.cancel({
      reason: "Customer changed plans",
      cancelWork,
      acknowledgedWarnings: ["work_open"],
    });
    expect(done.status, done.text).toBe(200);
    expect(done.json.status).toBe("cancelled");
    expect(await s.woStatus()).toBe("cancelled");
    expect(await s.groupOf(s.taskA.taskId)).toBe("cancelled");
    expect(await s.groupOf(s.taskB.taskId)).not.toBe("cancelled");
    const work = (done.json.lines as Json[]).flatMap(
      (line) => line.work as Json[],
    );
    expect(work.filter((row) => row.cancelled)).toHaveLength(2);
  });

  it("needs each piece of work's own right, in its own project", async () => {
    const s = await scene();
    const ids = await s.workIds();
    // May cancel orders and move tasks, but not cancel work orders.
    const closer = await s.role("closer", {
      workspace: ["read"],
      project: ["read"],
      task: ["read", "update"],
      item: ["read"],
      sales_order: ["read", "close"],
      work_order: ["read"],
    });
    const refused = await s.cancel(
      { cancelWork: [ids.wo], acknowledgedWarnings: ["work_open"] },
      closer,
    );
    expect(refused.status, refused.text).toBe(403);
    expect((await s.order()).status).toBe("open");
    expect(await s.woStatus()).not.toBe("cancelled");

    const ok = await s.cancel(
      { cancelWork: [ids.taskA], acknowledgedWarnings: ["work_open"] },
      closer,
    );
    expect(ok.status, ok.text).toBe(200);
    expect(await s.groupOf(s.taskA.taskId)).toBe("cancelled");
    expect(await s.woStatus()).not.toBe("cancelled");
  });

  it("answers 404 for work in a hidden project or of another order", async () => {
    const s = await scene();
    const ids = await s.workIds();
    const closer = await s.role("closer", {
      workspace: ["read"],
      project: ["read"],
      task: ["read", "update"],
      item: ["read"],
      sales_order: ["read", "close"],
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.userId, closer.id));
    const hidden = await s.cancel(
      { cancelWork: [ids.taskA], acknowledgedWarnings: ["work_open"] },
      closer,
    );
    expect(hidden.status, hidden.text).toBe(404);
    expect(hidden.text).not.toContain(s.taskA.taskId);

    const unknown = await s.cancel({
      cancelWork: ["not-a-work-id"],
      acknowledgedWarnings: ["work_open"],
    });
    expect(unknown.status).toBe(404);
    expect((await s.order()).status).toBe("open");
  });

  it("refuses a picked task whose project has no cancelled column, writing nothing", async () => {
    const s = await scene();
    const ids = await s.workIds();
    await db.delete(columnTable).where(eq(columnTable.slug, "cancelled"));
    const blocked = await s.cancel({
      cancelWork: [ids.taskA],
      acknowledgedWarnings: ["work_open"],
    });
    expect(blocked.status, blocked.text).toBe(422);
    expect(codesOf(blocked)).toContain("task_without_cancelled_column");
    expect((await s.order()).status).toBe("open");
  });
});
