import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemMethodReworkTable,
  itemTable,
  operationBatchTable,
  processTable,
  projectMemberTable,
  projectTable,
  purchaseOrderLineTable,
  supplierTable,
  timeEntryTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderOutsideTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import {
  floorScene,
  type Json,
  ok,
  operationRow,
  type User,
} from "./helpers/production-floor";

// Outside work, batches, material requests, part scrap,
// rework routings, and who may do what with them.

beforeEach(async () => {
  await resetTestDatabase();
});

type Scene = Awaited<ReturnType<typeof floorScene>>;

async function turnOn(s: Scene, ...apps: string[]) {
  for (const appKey of apps) {
    await db
      .insert(workspaceAppTable)
      .values({
        workspaceId: s.workspaceId,
        appKey,
        enabled: true,
        enabledBy: s.owner.id,
      })
      .onConflictDoNothing();
  }
}

async function hideProject(s: Scene) {
  await db
    .update(projectTable)
    .set({ visibility: "restricted" })
    .where(eq(projectTable.id, s.project.id));
}

const extrasPath = (s: Scene, operationId: string) =>
  `/production/${s.workspaceId}/operations/${operationId}`;

describe("outside work", () => {
  async function outsideScene() {
    const s = await floorScene();
    await turnOn(s, "purchasing");
    const [process] = await db
      .insert(processTable)
      .values({ workspaceId: s.workspaceId, name: "Plating", type: "outside" })
      .returning();
    const processId = process?.id ?? "";
    const [supplier] = await db
      .insert(supplierTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SU-P1",
        name: "P Platers",
        currency: "USD",
        status: "active",
      })
      .returning();
    const supplierId = supplier?.id ?? "";
    // Paint is done by the supplier on this order.
    await db
      .update(workOrderOperationTable)
      .set({ processId })
      .where(eq(workOrderOperationTable.id, s.first.paint));
    return { s, processId, supplierId };
  }

  it("prices a supplier's process and hides prices from who may not see them", async () => {
    const { s, processId, supplierId } = await outsideScene();
    const path = `/purchasing/${s.workspaceId}/suppliers/${supplierId}/processes`;
    const saved = await ok(
      await s.request(s.owner, "PUT", `${path}/${processId}`, {
        unitPrice: "2.5",
        minimumPrice: "40",
        leadDays: 5,
      }),
    );
    expect(JSON.stringify(saved)).toContain("2.5");
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect(
      (await s.request(operator, "PUT", `${path}/${processId}`, {})).status,
    ).toBe(403);
    const viewer = await addPerson(s.workspaceId, "P Vic", "viewer");
    const seen = await s.request(viewer, "GET", path);
    if (seen.status === 200) {
      const body = (await seen.json()) as Json;
      expect(body.processes[0]).toMatchObject({
        unitPrice: null,
        minimumPrice: null,
        leadDays: 5,
      });
    } else {
      expect(seen.status).toBe(403);
    }
    await ok(await s.request(s.owner, "DELETE", `${path}/${processId}`));
    const after = await ok(await s.request(s.owner, "GET", path));
    expect(after.processes).toHaveLength(0);
  });

  it("sends an operation out on a purchase order and finishes it on receipt", async () => {
    const { s, processId, supplierId } = await outsideScene();
    await ok(
      await s.request(
        s.owner,
        "PUT",
        `/purchasing/${s.workspaceId}/suppliers/${supplierId}/processes/${processId}`,
        { unitPrice: "2.5", minimumPrice: "40", leadDays: 5 },
      ),
    );
    const { paint } = s.first;
    const send = (as: User, body: Json = { supplierId }) =>
      s.request(as, "POST", `${extrasPath(s, paint)}/outside`, body);

    // Only an outside operation goes out.
    const cut = await s.request(
      s.owner,
      "POST",
      `${extrasPath(s, s.first.cut)}/outside`,
      {
        supplierId,
      },
    );
    expect(cut.status).toBe(400);
    // An operator works; they don't buy.
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect((await send(operator)).status).toBe(403);
    // Never part of a piece, nor more than the ten of the order.
    for (const quantity of ["0.5", "11"]) {
      const refused = await send(s.owner, { supplierId, quantity });
      expect([quantity, refused.status]).toEqual([quantity, 400]);
    }

    const sent = await ok(await send(s.owner));
    expect(sent.purchaseOrderNumber).toBeTruthy();
    expect((await send(s.owner)).status).toBe(409);
    const [line] = await db
      .select()
      .from(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.orderId, sent.purchaseOrderId));
    expect(line).toMatchObject({ kind: "service", taskId: s.first.taskId });
    // 10 at 2.50 is 25: topped up to the 40 minimum.
    expect(Number(line?.setupPrice)).toBe(15);

    // It leaves the floor queue while the supplier has it.
    const queue = await ok(await s.request(s.owner, "GET", `${s.floor}/queue`));
    expect(JSON.stringify(queue)).not.toContain(paint);
    // Nobody starts it in house meanwhile.
    const start = await s.act(s.owner, paint, "start");
    expect(start.status).toBe(422);
    expect(await start.text()).toContain("operation_outside");

    const extras = await ok(
      await s.request(operator, "GET", `${extrasPath(s, paint)}/extras`),
    );
    expect(extras).toMatchObject({ isOutside: true, processId });
    expect(extras.outside).toMatchObject({ status: "ordered", quantity: "10" });
    expect(JSON.stringify(extras)).not.toMatch(/unitPrice|setupPrice|2\.5/);

    const orders = `/purchasing/${s.workspaceId}/orders`;
    const released = await s.request(
      s.owner,
      "POST",
      `${orders}/${sent.purchaseOrderId}/release`,
      {
        acknowledgedWarnings: ["item_draft", "price_missing", "no_items"],
      },
    );
    expect([200, 201], await released.text()).toContain(released.status);
    const receive = (quantity: string) =>
      s.request(s.owner, "POST", `${orders}/${sent.purchaseOrderId}/receive`, {
        siteId: s.siteId,
        lines: [{ lineId: line?.id, quantity }],
      });
    // Cutting is not done yet, so the floor can't take painted pieces: the
    // receipt is booked and counted all the same.
    await ok(await receive("2"));
    let row = await operationRow(paint);
    expect(Number(row.goodQuantity)).toBe(0);
    await ok(await s.good(s.owner, s.first.cut, "10"));
    await ok(await s.act(s.owner, s.first.cut, "finish"));
    // The next receipt catches up on the one that was refused.
    await ok(await receive("2"));
    row = await operationRow(paint);
    expect(Number(row.goodQuantity)).toBe(4);
    expect(row.status).not.toBe("done");
    // Once something came back it can't be taken back in house.
    expect(
      (await s.request(s.owner, "DELETE", `${extrasPath(s, paint)}/outside`))
        .status,
    ).toBe(409);
    await ok(await receive("6"));
    row = await operationRow(paint);
    expect(Number(row.goodQuantity)).toBe(10);
    expect(row.status).toBe("done");
    const [outside] = await db
      .select()
      .from(workOrderOutsideTable)
      .where(eq(workOrderOutsideTable.operationId, paint));
    expect(outside).toMatchObject({ status: "received" });
    expect(Number(outside?.receivedQuantity)).toBe(10);

    const order = await ok(
      await s.request(
        s.owner,
        "GET",
        `/production/${s.workspaceId}/orders/${s.first.id}/extras`,
      ),
    );
    expect(order.outside[0]).toMatchObject({
      status: "received",
      supplierName: "P Platers",
    });
  });

  it("takes work back in house and keeps hidden orders hidden", async () => {
    const { s, supplierId } = await outsideScene();
    const { paint } = s.first;
    await ok(
      await s.request(s.owner, "POST", `${extrasPath(s, paint)}/outside`, {
        supplierId,
      }),
    );
    await ok(
      await s.request(s.owner, "DELETE", `${extrasPath(s, paint)}/outside`),
    );
    const [outside] = await db
      .select()
      .from(workOrderOutsideTable)
      .where(eq(workOrderOutsideTable.operationId, paint));
    expect(outside?.status).toBe("cancelled");
    const queue = await ok(await s.request(s.owner, "GET", `${s.floor}/queue`));
    expect(JSON.stringify(queue)).toContain(paint);

    const mia = await addPerson(s.workspaceId, "P Mia");
    await hideProject(s);
    expect(
      (await s.request(mia, "GET", `${extrasPath(s, paint)}/extras`)).status,
    ).toBe(404);
    expect(
      (
        await s.request(mia, "POST", `${extrasPath(s, paint)}/outside`, {
          supplierId,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await s.request(
          mia,
          "GET",
          `/production/${s.workspaceId}/orders/${s.first.id}/extras`,
        )
      ).status,
    ).toBe(404);
  });
});

describe("taking outside work back", () => {
  it("sees pieces that came back while it waited for the order", async () => {
    const s = await floorScene();
    const [supplier] = await db
      .insert(supplierTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SU-P2",
        name: "P Platers",
        currency: "USD",
        status: "active",
      })
      .returning();
    const [outside] = await db
      .insert(workOrderOutsideTable)
      .values({
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        operationId: s.first.paint,
        supplierId: supplier?.id ?? "",
        quantity: "10",
      })
      .returning();
    const id = outside?.id ?? "";
    const takeBack = () =>
      s.request(s.owner, "DELETE", `${extrasPath(s, s.first.paint)}/outside`);

    // A receipt holds the order while someone takes the work back.
    const held = await db.transaction(async (tx) => {
      await tx
        .select({ id: workOrderTable.id })
        .from(workOrderTable)
        .where(eq(workOrderTable.id, s.first.id))
        .for("update");
      const pending = takeBack();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await tx
        .update(workOrderOutsideTable)
        .set({ receivedQuantity: "10", status: "received" })
        .where(eq(workOrderOutsideTable.id, id));
      return { pending };
    });
    expect((await held.pending).status).toBe(409);
    const status = async () =>
      (
        await db
          .select()
          .from(workOrderOutsideTable)
          .where(eq(workOrderOutsideTable.id, id))
      )[0]?.status;
    expect(await status()).toBe("received");

    await db
      .update(workOrderOutsideTable)
      .set({ receivedQuantity: "0", status: "ordered" })
      .where(eq(workOrderOutsideTable.id, id));
    await ok(await takeBack());
    expect(await status()).toBe("cancelled");
  });
});

describe("operation batches", () => {
  it("runs one operation of several orders together and splits the time", async () => {
    const s = await floorScene();
    const second = await s.order({ quantity: "30" });
    const batches = `/production/${s.workspaceId}/batches`;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    const body = { operationIds: [s.first.cut, second.cut] };

    expect((await s.request(operator, "POST", batches, body)).status).toBe(403);
    expect(
      (
        await s.request(s.owner, "POST", batches, {
          operationIds: [s.first.cut, second.weld],
        })
      ).status,
    ).toBe(400);
    const batch = await ok(await s.request(s.owner, "POST", batches, body));
    expect(batch.number).toMatch(/^OB-/);
    // An operation sits in one batch at a time.
    expect((await s.request(s.owner, "POST", batches, body)).status).toBe(409);

    await ok(
      await s.request(operator, "POST", `${batches}/${batch.id}/start`, {}),
    );
    // Started a while ago, so there is time to split.
    await db
      .update(operationBatchTable)
      .set({ startedAt: new Date(Date.now() - 400_000) })
      .where(eq(operationBatchTable.id, batch.id));
    const finish = (acknowledgedWarnings: string[] = []) =>
      s.request(operator, "POST", `${batches}/${batch.id}/finish`, {
        reports: [
          { operationId: s.first.cut, good: "10" },
          { operationId: second.cut, good: "30" },
        ],
        acknowledgedWarnings,
      });
    let done = await finish();
    if (done.status === 409) {
      const codes = ((await done.json()) as Json).problems.map(
        (p: Json) => p.code,
      );
      done = await finish(codes);
    }
    expect(done.status, await done.clone().text()).toBe(200);
    for (const id of [s.first.cut, second.cut]) {
      expect((await operationRow(id)).status).toBe("done");
    }
    const entries = await db
      .select()
      .from(timeEntryTable)
      .where(eq(timeEntryTable.description, batch.number));
    const byTask = new Map(
      entries.map((entry) => [entry.taskId, entry.duration ?? 0]),
    );
    const one = byTask.get(s.first.taskId) ?? 0;
    const three = byTask.get(second.taskId) ?? 0;
    expect(one).toBeGreaterThan(0);
    expect(Math.round(three / one)).toBe(3);
    // One after the other: the same minute is never booked twice.
    const [early, late] = [...entries].sort(
      (a, b) => a.startTime.getTime() - b.startTime.getTime(),
    );
    expect(late?.startTime.getTime()).toBe(early?.endTime?.getTime());

    const list = await ok(
      await s.request(operator, "GET", `${batches}?status=done`),
    );
    expect(list.batches[0]).toMatchObject({ id: batch.id, status: "done" });
    expect(list.batches[0].members).toHaveLength(2);

    const analysis = await ok(
      await s.request(
        operator,
        "GET",
        `/production/${s.workspaceId}/analysis/time?days=30`,
      ),
    );
    const cut = analysis.operations.find((op: Json) => op.name === "Cut");
    expect(cut?.count).toBe(2);
    expect(JSON.stringify(analysis)).not.toMatch(/cost|rate|price/i);

    // A machine that ran an hour, with somebody there for a part of it.
    const { id: _, ...entry } = early as NonNullable<typeof early>;
    await db.insert(timeEntryTable).values({
      ...entry,
      userId: null,
      workKind: "machine",
      endTime: new Date(entry.startTime.getTime() + 3_600_000),
      duration: 3600,
    });
    const again = await ok(
      await s.request(
        operator,
        "GET",
        `/production/${s.workspaceId}/analysis/time?days=30`,
      ),
    );
    const ran = again.operations.find((op: Json) => op.name === "Cut");
    expect(ran.box.max).toBe(60);
    expect(ran.actualTotal).toBeCloseTo(60 + (late?.duration ?? 0) / 60, 1);
  });

  it("holds a batch to the same checks as a start on the floor", async () => {
    const s = await floorScene();
    const second = await s.order();
    const batches = `/production/${s.workspaceId}/batches`;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    // Weld waits for Cut on both orders.
    const batch = await ok(
      await s.request(s.owner, "POST", batches, {
        operationIds: [s.first.weld, second.weld],
      }),
    );
    const start = (acknowledgedWarnings: string[] = []) =>
      s.request(operator, "POST", `${batches}/${batch.id}/start`, {
        acknowledgedWarnings,
      });
    const held = await start();
    expect([409, 422]).toContain(held.status);
    const { problems } = (await held.json()) as Json;
    expect(problems.length).toBeGreaterThan(0);
    expect((await operationRow(s.first.weld)).status).not.toBe("in_progress");

    // With Cut done on both, the batch starts.
    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(inArray(workOrderOperationTable.id, [s.first.cut, second.cut]));
    await ok(await start());
    expect((await operationRow(s.first.weld)).status).toBe("in_progress");
  });

  it("finishes a batch short with a reason, without an order already finished", async () => {
    const s = await floorScene();
    const second = await s.order();
    const batches = `/production/${s.workspaceId}/batches`;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    const batch = await ok(
      await s.request(s.owner, "POST", batches, {
        operationIds: [s.first.cut, second.cut],
      }),
    );
    await ok(
      await s.request(operator, "POST", `${batches}/${batch.id}/start`, {}),
    );
    await db
      .update(operationBatchTable)
      .set({ startedAt: new Date(Date.now() - 400_000) })
      .where(eq(operationBatchTable.id, batch.id));
    // Someone finished the first order's Cut on its own meanwhile.
    await db
      .update(workOrderOperationTable)
      .set({ status: "done", finishedAt: new Date() })
      .where(eq(workOrderOperationTable.id, s.first.cut));

    const finish = (extra: Json) =>
      s.request(s.owner, "POST", `${batches}/${batch.id}/finish`, {
        reports: [{ operationId: second.cut, good: "4" }],
        ...extra,
      });
    // The shop says whether work may finish short at all; off, a reason
    // does not help.
    expect((await finish({ shortReason: "Sheet ran out" })).status).toBe(422);
    await ok(
      await s.request(
        s.owner,
        "PATCH",
        `/production/${s.workspaceId}/settings`,
        {
          finishShort: "warn",
        },
      ),
    );
    const refused = await finish({});
    expect([409, 422]).toContain(refused.status);
    let codes: string[] = [];
    let done = await finish({ shortReason: "Sheet ran out" });
    for (let round = 0; done.status === 409 && round < 3; round++) {
      const body = (await done.json()) as Json;
      codes = [...codes, ...body.problems.map((p: Json) => p.code)];
      done = await finish({
        shortReason: "Sheet ran out",
        acknowledgedWarnings: codes,
      });
    }
    expect(done.status, await done.clone().text()).toBe(200);
    expect((await operationRow(second.cut)).status).toBe("done");
    const entries = await db
      .select()
      .from(timeEntryTable)
      .where(eq(timeEntryTable.description, batch.number));
    // All the time goes to the order still in it, and to who started it.
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      taskId: second.taskId,
      userId: operator.id,
    });
  });

  it("keeps a project viewer from running a batch there", async () => {
    const s = await floorScene();
    const second = await s.order();
    const batches = `/production/${s.workspaceId}/batches`;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    const batch = await ok(
      await s.request(s.owner, "POST", batches, {
        operationIds: [s.first.cut, second.cut],
      }),
    );
    await hideProject(s);
    const asProjectRole = async (role: string) => {
      await db
        .delete(projectMemberTable)
        .where(eq(projectMemberTable.userId, operator.id));
      await db
        .insert(projectMemberTable)
        .values({ projectId: s.project.id, userId: operator.id, role });
    };
    const start = () =>
      s.request(operator, "POST", `${batches}/${batch.id}/start`, {});
    expect((await start()).status).toBe(404);
    await asProjectRole("viewer");
    expect((await start()).status).toBe(403);
    await asProjectRole("member");
    await ok(await start());
  });

  it("cancels a planned batch and hides another project's batches", async () => {
    const s = await floorScene();
    const second = await s.order();
    const batches = `/production/${s.workspaceId}/batches`;
    // What the New batch dialog groups by.
    const [process] = await db
      .insert(processTable)
      .values({ workspaceId: s.workspaceId, name: "P Sawing" })
      .returning();
    await db
      .update(workOrderOperationTable)
      .set({ processId: process?.id })
      .where(inArray(workOrderOperationTable.id, [s.first.cut, second.cut]));
    const queued = async () => {
      const { cards } = await ok(
        await s.request(
          s.owner,
          "GET",
          `/production/${s.workspaceId}/floor/queue`,
        ),
      );
      return cards
        .filter((one: Json) => [s.first.cut, second.cut].includes(one.id))
        .map((one: Json) => [one.process?.name, one.inBatch]);
    };
    const free = [
      ["P Sawing", false],
      ["P Sawing", false],
    ];
    expect(await queued()).toEqual(free);
    const batch = await ok(
      await s.request(s.owner, "POST", batches, {
        operationIds: [s.first.cut, second.cut],
      }),
    );
    expect(await queued()).toEqual([
      ["P Sawing", true],
      ["P Sawing", true],
    ]);
    const mia = await addPerson(s.workspaceId, "P Mia");
    await hideProject(s);
    const seen = await ok(await s.request(mia, "GET", batches));
    expect(JSON.stringify(seen)).not.toContain(batch.id);
    expect(
      (await s.request(mia, "POST", `${batches}/${batch.id}/cancel`, {}))
        .status,
    ).toBe(404);
    await ok(
      await s.request(s.owner, "POST", `${batches}/${batch.id}/cancel`, {}),
    );
    const after = await ok(await s.request(s.owner, "GET", batches));
    expect(JSON.stringify(after)).not.toContain(batch.id);
    // Its operations can join another batch now.
    expect(await queued()).toEqual(free);
    await ok(
      await s.request(s.owner, "POST", batches, {
        operationIds: [s.first.cut, second.cut],
      }),
    );
  });
});

describe("part scrap and rework routings", () => {
  it("scraps parts at the operation, raises what the order needs, and takes it back", async () => {
    const s = await floorScene();
    const [material] = await db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, s.first.id));
    const before = Number(material?.requiredQuantity);
    const path = `${extrasPath(s, s.first.cut)}/part-scrap`;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    const viewer = await addPerson(s.workspaceId, "P Vic", "viewer");
    const body = { materialId: material?.id, quantity: "3" };

    expect((await s.request(operator, "POST", path, body)).status).toBe(400);
    expect(
      (await s.request(viewer, "POST", path, { ...body, note: "bent" })).status,
    ).toBe(403);
    const scrap = await ok(
      await s.request(operator, "POST", path, { ...body, note: "bent" }),
    );
    const required = async () => {
      const [row] = await db
        .select()
        .from(workOrderMaterialTable)
        .where(eq(workOrderMaterialTable.id, material?.id ?? ""));
      return Number(row?.requiredQuantity);
    };
    expect(await required()).toBe(before + 3);
    // Half a part can't be spoiled where parts are counted whole.
    const half = { ...body, quantity: "0.5", note: "bent" };
    expect((await s.request(operator, "POST", path, half)).status).toBe(400);
    // Another quantity of the order keeps the parts that were lost.
    const orderPath = `/production/${s.workspaceId}/orders/${s.first.id}`;
    const change = (quantity: string) =>
      s.request(s.owner, "PATCH", orderPath, { quantity });
    await ok(await change("20"));
    // 44.4 rounded up to whole parts, and the three.
    expect([before, await required()]).toEqual([23, 45 + 3]);
    await ok(await change("10"));
    expect(await required()).toBe(before + 3);

    const reverse = `/production/${s.workspaceId}/orders/${s.first.id}/part-scrap/${scrap.id}/reverse`;
    expect((await s.request(operator, "POST", reverse, {})).status).toBe(403);
    await ok(await s.request(s.owner, "POST", reverse, {}));
    expect(await required()).toBe(before);
    expect((await s.request(s.owner, "POST", reverse, {})).status).toBe(409);
    const order = await ok(
      await s.request(
        viewer,
        "GET",
        `/production/${s.workspaceId}/orders/${s.first.id}/extras`,
      ),
    );
    expect(order.partScraps.some((one: Json) => one.reversed)).toBe(true);
  });

  it("sends pieces through a rework routing of the method", async () => {
    const s = await floorScene();
    const [rework] = await db
      .insert(itemMethodReworkTable)
      .values({
        workspaceId: s.workspaceId,
        methodId: s.methodId,
        name: "P Regrind",
        operations: [
          {
            name: "Grind",
            processId: null,
            workCenterId: null,
            setupMinutes: "0",
            runMinutes: "1",
            instruction: null,
          },
          {
            name: "Recheck",
            processId: null,
            workCenterId: null,
            setupMinutes: "0",
            runMinutes: "0.5",
            instruction: null,
          },
        ],
      })
      .returning();
    const { cut } = s.first;
    await ok(await s.good(s.owner, cut, "8"));
    const extras = await ok(
      await s.request(s.owner, "GET", `${extrasPath(s, cut)}/extras`),
    );
    expect(extras.reworks).toEqual([
      { id: rework?.id, name: "P Regrind", operations: ["Grind", "Recheck"] },
    ]);
    const apply = (as: User) =>
      s.request(
        as,
        "POST",
        `${extrasPath(s, cut)}/reworks/${rework?.id}/apply`,
        {
          quantity: "2",
          note: "burrs",
        },
      );
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect((await apply(operator)).status).toBe(403);
    await ok(await apply(s.owner));
    const operations = await db
      .select()
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, s.first.id));
    const grind = operations.find((one) => one.name === "Grind");
    const recheck = operations.find((one) => one.name === "Recheck");
    expect(grind?.reworkOfId).toBeNull();
    expect(recheck?.reworkOfId).toBe(cut);
    expect(Number(grind?.targetQuantity)).toBe(2);
  });
});

describe("material requests", () => {
  it("lets the floor ask, and the asker or the warehouse cancel", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory");
    const [material] = await db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, s.first.id));
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    const viewer = await addPerson(s.workspaceId, "P Vic", "viewer");
    const path = `${extrasPath(s, s.first.cut)}/material-requests`;
    const body = { itemId: material?.itemId, quantity: "5" };
    const stocked = async () => {
      const { materials } = await ok(
        await s.request(
          operator,
          "GET",
          `${extrasPath(s, s.first.cut)}/extras`,
        ),
      );
      return materials.find((one: Json) => one.id === material?.id)?.stocked;
    };
    const track = (tracking: "none" | "quantity") =>
      db
        .update(itemTable)
        .set({ tracking })
        .where(eq(itemTable.id, material?.itemId ?? ""));

    // What is not kept in stock is said so, and can't be asked for.
    await track("none");
    expect(await stocked()).toBe(false);
    expect((await s.request(operator, "POST", path, body)).status).toBe(400);
    await track("quantity");
    expect(
      (await s.request(s.owner, "POST", path, { ...body, quantity: "0.5" }))
        .status,
    ).toBe(400);
    expect(await stocked()).toBe(true);
    expect((await s.request(viewer, "POST", path, body)).status).toBe(403);
    const asked = await ok(await s.request(operator, "POST", path, body));
    expect(asked.number).toMatch(/^MR-/);
    const queue = await ok(
      await s.request(
        s.owner,
        "GET",
        `/production/${s.workspaceId}/material-requests`,
      ),
    );
    expect(queue.requests[0]).toMatchObject({
      id: asked.id,
      status: "open",
      quantity: "5",
    });

    const requests = `/production/${s.workspaceId}/material-requests/${asked.id}`;
    // Delivering moves stock: the floor can't.
    expect(
      (
        await s.request(operator, "POST", `${requests}/deliver`, {
          fromBinId: "x",
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    const mia = await addPerson(s.workspaceId, "P Mia");
    await hideProject(s);
    const hidden = await ok(
      await s.request(
        mia,
        "GET",
        `/production/${s.workspaceId}/material-requests`,
      ),
    );
    expect(JSON.stringify(hidden)).not.toContain(asked.id);
    expect(
      (await s.request(mia, "POST", `${requests}/cancel`, {})).status,
    ).toBe(404);
    await db
      .update(projectTable)
      .set({ visibility: "open" })
      .where(eq(projectTable.id, s.project.id));
    await ok(await s.request(operator, "POST", `${requests}/cancel`, {}));
    expect(
      (await s.request(operator, "POST", `${requests}/cancel`, {})).status,
    ).toBe(409);
  });

  it("is off without the Inventory app", async () => {
    const s = await floorScene();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "inventory"),
        ),
      );
    const [material] = await db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, s.first.id));
    const response = await s.request(
      s.owner,
      "POST",
      `${extrasPath(s, s.first.cut)}/material-requests`,
      { itemId: material?.itemId, quantity: "5" },
    );
    expect(response.status).toBe(403);
  });
});
