import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemMethodLineTable,
  itemMethodTable,
  taskTable,
  workOrderDependencyTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
} from "../../apps/api/src/database/schema";
import {
  changeWorkOrderStatus,
  createWorkOrder,
  lockOperation,
  lockWorkOrder,
  refreshOperationReadiness,
} from "../../apps/api/src/work-order/service";
import { resetTestDatabase } from "./helpers/database";
import { posting, productionScene } from "./helpers/production";

// What the other Production folders build on: creating an order with its task
// and method, the status machine, the card that follows it, and readiness.

beforeEach(async () => {
  await resetTestDatabase();
});

type Scene = Awaited<ReturnType<typeof productionScene>>;

const create = (
  scene: Scene,
  input: Partial<Parameters<typeof createWorkOrder>[1]> = {},
) =>
  posting(scene.workspaceId, scene.user.id, (context) =>
    createWorkOrder(context, {
      workspaceId: scene.workspaceId,
      userId: scene.user.id,
      itemId: scene.itemId,
      quantity: "9",
      scrapAllowance: "1",
      ...input,
    }),
  );

const move = (
  scene: Scene,
  orderId: string,
  to: typeof workOrderTable.$inferSelect.status,
) =>
  posting(scene.workspaceId, scene.user.id, async (context) =>
    changeWorkOrderStatus(context, {
      order: await lockWorkOrder(context, scene.workspaceId, orderId),
      to,
      userId: scene.user.id,
    }),
  );

const operationsOf = (orderId: string) =>
  db
    .select()
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, orderId))
    .orderBy(asc(workOrderOperationTable.position));

const taskStatus = async (taskId: string) =>
  (await db.select().from(taskTable).where(eq(taskTable.id, taskId)))[0]
    ?.status;

describe("creating a work order", () => {
  it("copies the method and puts a card in the project of the settings", async () => {
    const scene = await productionScene();
    const order = await create(scene, { dueDate: "2027-01-10" });
    expect(order.number).toBe("WO-00001");

    const [row] = await db.select().from(workOrderTable);
    expect(row).toMatchObject({
      status: "draft",
      siteId: scene.siteId,
      methodId: scene.methodId,
      methodVersion: 1,
    });
    const [task] = await db.select().from(taskTable);
    expect(task).toMatchObject({
      id: order.taskId,
      projectId: scene.project.id,
      title: "WO-00001 BRACKET",
      status: "to-do",
    });
    const operations = await operationsOf(order.id);
    expect(
      operations.map(({ name, status, targetQuantity }) => [
        name,
        status,
        Number(targetQuantity),
      ]),
    ).toEqual([
      ["Cut", "waiting", 10],
      ["Weld", "waiting", 10],
      ["Paint", "waiting", 10],
    ]);
    const [cut, weld, paint] = operations;
    const links = await db.select().from(workOrderDependencyTable);
    expect(links.map((link) => [link.operationId, link.dependsOnId])).toEqual(
      expect.arrayContaining([
        [weld?.id, cut?.id],
        [paint?.id, cut?.id],
      ]),
    );
    expect(links).toHaveLength(2);
    // 2 each for 10 pieces, a tenth lost: 22.2, in whole pieces 23.
    const [material] = await db.select().from(workOrderMaterialTable);
    expect(material).toMatchObject({
      itemId: scene.materialId,
      operationId: cut?.id,
    });
    expect(Number(material?.requiredQuantity)).toBe(23);
  });

  it("replaces a kit by its parts", async () => {
    const scene = await productionScene();
    const kitId = await scene.item("KIT", { supply: "make" });
    const boltId = await scene.item("BOLT");
    const [kitMethod] = await db
      .insert(itemMethodTable)
      .values({
        workspaceId: scene.workspaceId,
        itemId: kitId,
        version: 1,
        status: "active",
      })
      .returning();
    const line = {
      workspaceId: scene.workspaceId,
      unitId: scene.unitId,
      lineType: "bought" as const,
    };
    await db.insert(itemMethodLineTable).values([
      {
        ...line,
        methodId: kitMethod?.id ?? "",
        parentItemId: kitId,
        componentItemId: boltId,
        quantity: "4",
      },
      {
        ...line,
        methodId: scene.methodId,
        parentItemId: scene.itemId,
        componentItemId: kitId,
        componentMethodId: kitMethod?.id,
        quantity: "2",
        position: 1,
        lineType: "kit",
        consume: "backflush",
        operationId: scene.routing[1]?.id,
      },
    ]);
    const order = await create(scene);
    const materials = await db
      .select()
      .from(workOrderMaterialTable)
      .orderBy(asc(workOrderMaterialTable.position));
    expect(materials.map((row) => row.itemId)).toEqual([
      scene.materialId,
      boltId,
    ]);
    expect(Number(materials[1]?.quantityPer)).toBe(8);
    expect(materials[1]?.consume).toBe("backflush");
    expect(materials[1]?.operationId).toBe(
      (await operationsOf(order.id))[1]?.id,
    );
  });

  it("gives an item without a method one operation", async () => {
    const scene = await productionScene();
    const order = await create(scene, { itemId: await scene.item("PIN") });
    expect((await operationsOf(order.id)).map((row) => row.name)).toEqual([
      "PIN",
    ]);
  });

  it("makes an existing task the card, once", async () => {
    const scene = await productionScene();
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: scene.project.id,
        title: "Make brackets",
        status: "in-progress",
        number: 7,
      })
      .returning();
    const order = await create(scene, { taskId: task?.id });
    expect(order.taskId).toBe(task?.id);
    expect(await db.select().from(taskTable)).toMatchObject([
      { title: "Make brackets" },
    ]);
    await expect(create(scene, { taskId: task?.id })).rejects.toMatchObject({
      status: 409,
    });
  });

  it("refuses what can't be made, and writes nothing", async () => {
    const scene = await productionScene();
    const other = await productionScene();
    const refused = [
      [{ quantity: "0" }, 400],
      [{ quantity: "1.5" }, 400],
      [{ itemId: other.itemId }, 400],
      [{ projectId: other.project.id }, 404],
      [{ siteId: other.siteId }, 400],
      [{ itemId: await scene.item("FREIGHT", { kind: "service" }) }, 422],
      [{ itemId: await scene.item("OLD", { active: false }) }, 422],
      [{ startDate: "2027-02-02", dueDate: "2027-02-01" }, 400],
    ] as const;
    for (const [input, status] of refused) {
      await expect(create(scene, input)).rejects.toMatchObject({ status });
    }
    expect(await db.select().from(workOrderTable)).toEqual([]);
    expect(await db.select().from(taskTable)).toEqual([]);
  });
});

describe("the status of a work order", () => {
  it("moves the card and frees the first operations at release", async () => {
    const scene = await productionScene();
    const order = await create(scene);
    await move(scene, order.id, "released");
    expect((await operationsOf(order.id)).map((row) => row.status)).toEqual([
      "ready",
      "waiting",
      "waiting",
    ]);
    await move(scene, order.id, "in_progress");
    expect(await taskStatus(order.taskId)).toBe("in-progress");

    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(eq(workOrderOperationTable.name, "Cut"));
    await posting(scene.workspaceId, scene.user.id, (context) =>
      refreshOperationReadiness(context, order.id),
    );
    expect((await operationsOf(order.id)).map((row) => row.status)).toEqual([
      "done",
      "ready",
      "ready",
    ]);

    await move(scene, order.id, "completed");
    expect(await taskStatus(order.taskId)).toBe("done");
    await move(scene, order.id, "in_progress");
    expect(await taskStatus(order.taskId)).toBe("in-progress");
  });

  it("remembers what a pause interrupted", async () => {
    const scene = await productionScene();
    const order = await create(scene);
    await move(scene, order.id, "released");
    await move(scene, order.id, "paused");
    await expect(move(scene, order.id, "in_progress")).rejects.toMatchObject({
      status: 409,
    });
    await expect(move(scene, order.id, "completed")).rejects.toMatchObject({
      status: 409,
    });
    expect((await move(scene, order.id, "released")).pausedFrom).toBeNull();
  });

  it("refuses to leave a final status", async () => {
    const scene = await productionScene();
    const order = await create(scene);
    await expect(move(scene, order.id, "closed")).rejects.toMatchObject({
      status: 409,
    });
    await move(scene, order.id, "cancelled");
    for (const to of ["draft", "released", "in_progress"] as const) {
      await expect(move(scene, order.id, to)).rejects.toMatchObject({
        status: 409,
      });
    }
  });

  it("releases once when two people press the button", async () => {
    const scene = await productionScene();
    const order = await create(scene);
    await Promise.all([
      move(scene, order.id, "released"),
      move(scene, order.id, "released"),
    ]);
    const [row] = await db.select().from(workOrderTable);
    expect(row?.status).toBe("released");
  });

  it("hides the order of a trashed task and of another workspace", async () => {
    const scene = await productionScene();
    const other = await productionScene();
    const order = await create(scene);
    const [operation] = await operationsOf(order.id);
    const lock = (from: Scene) =>
      posting(from.workspaceId, from.user.id, (context) =>
        lockOperation(context, from.workspaceId, operation?.id ?? ""),
      );
    await expect(lock(other)).rejects.toMatchObject({ status: 404 });
    expect((await lock(scene)).order.id).toBe(order.id);
    await db.update(taskTable).set({ deletedAt: new Date() });
    await expect(lock(scene)).rejects.toMatchObject({ status: 404 });
  });
});
