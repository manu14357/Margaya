// The plant floor: work orders in every state, with the material they took,
// the steps people ticked off, scrap with a reason and stops. Reports can be
// up to a day old, so this is yesterday and today; history.mjs has the weeks
// before.

import { day, workday } from "../lib/dates.mjs";
import { breakdown } from "./maintenance.mjs";

export const title = "Production";

const hoursAgo = (hours) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

export async function run(ctx) {
  const root = `/production/${ctx.id}`;
  const item = (key) => ctx.need(`item.${key}`).id;

  await workInstructions(ctx);

  const make = (key, what, quantity, dates, extra = {}) =>
    ctx.scene(`wo.${key}`, async (s) => {
      const { release, ...body } = extra;
      const order = await s.post("tomas", `${root}/orders`, {
        itemId: item(what),
        quantity: String(quantity),
        siteId: ctx.need("sites").plant,
        startDate: day(dates.start),
        dueDate: workday(dates.due),
        ...body,
      });
      if (release !== false)
        await s.post("tomas", `${root}/orders/${order.id}/release`);
      return { id: order.id };
    });

  // From the sales orders: one built, one being built, one late, one new.
  const fromSale = (key, release = true) =>
    ctx.scene(`wo.${key}`, async (s) => {
      const id = ctx.need(`so.${key}`).work.workOrderId;
      if (release) await s.post("tomas", `${root}/orders/${id}/release`);
      return { id };
    });
  await fromSale("done");
  await fromSale("running");
  await fromSale("late");

  await make(
    "shafts",
    "shaft",
    30,
    { start: -9, due: -4 },
    { reference: "Stock" },
  );
  await make(
    "impellers",
    "impeller",
    24,
    { start: -2, due: 2 },
    { reference: "Stock", priority: "high" },
  );
  await make(
    "housings",
    "housing",
    20,
    { start: -3, due: 1 },
    { reference: "Stock" },
  );
  await make(
    "kits",
    "sealkit",
    40,
    { start: 0, due: 3 },
    { reference: "Stock" },
  );
  await make(
    "filters",
    "filter",
    30,
    { start: -6, due: -2 },
    { reference: "Stock", priority: "urgent", deadlineType: "hard" },
  );
  await make(
    "spring",
    "cp200",
    10,
    { start: 6, due: 16 },
    { release: false, reference: "Spring stock" },
  );
  await make(
    "wrong",
    "filter",
    5,
    { start: 1, due: 9 },
    { reference: "Typed twice" },
  );
  await ctx.scene("wo.wrong.off", (s) =>
    s.post("elena", `${root}/orders/${ctx.need("wo.wrong").id}/cancel`, {
      reason: "Typed twice",
    }),
  );
  await ctx.scene("wo.series", async (s) => {
    await s.post("tomas", `${root}/orders/series`, {
      itemId: item("impeller"),
      siteId: ctx.need("sites").plant,
      total: "60",
      size: "20",
      firstDueDate: workday(10),
      everyDays: 7,
      reference: "For the CP-200 of spring",
    });
  });

  const floor = floorTools(ctx);

  // A person has one running timer, wherever it runs. One left over in an
  // earlier demo would refuse yesterday's reports: starting any other ends it.
  await ctx.scene("floor.clear", async (s) => {
    for (const who of ["amara", "maya"]) {
      const timer = await s.post(who, "/time-entry", {
        taskId: ctx.need("task.npd.line").id,
        startTime: new Date().toISOString(),
      });
      await s.del(who, `/time-entry/${timer.id}`);
    }
  });

  await ctx.scene("floor.shafts", async (s) => {
    const { id } = ctx.need("wo.shafts");
    await floor.issue(s, id);
    await floor.work(s, id, 0, {
      who: "amara",
      from: 23.5,
      to: 22.3,
      good: 29,
      scrap: [1, "Out of tolerance"],
      answers: ["24.995"],
    });
    await floor.finishOrder(s, id, { lot: "SH-2412", quantity: "29" });
    await s.post("elena", `${root}/orders/${id}/close`);
  });
  await ctx.scene("floor.done", async (s) => {
    const { id } = ctx.need("wo.done");
    await floor.issue(s, id);
    await floor.work(s, id, 0, {
      who: "amara",
      from: 22,
      to: 18,
      answers: ["22.1", true],
    });
    await floor.work(s, id, 1, {
      who: "maya",
      from: 17.5,
      to: 16.5,
      answers: ["12.02"],
    });
    await floor.work(s, id, 2, { who: "maya", from: 16, to: 15.5 });
    await floor.finishOrder(s, id, {});
  });
  await ctx.scene("floor.impellers", async (s) => {
    const { id } = ctx.need("wo.impellers");
    await floor.issue(s, id);
    await floor.work(s, id, 0, { who: "amara", from: 15, to: 12, good: 24 });
    await floor.start(s, id, 1, "maya", 3);
    await floor.report(s, id, 1, "maya", {
      kind: "good",
      quantity: "11",
      at: 1.2,
    });
    await floor.report(s, id, 1, "maya", {
      kind: "scrap",
      quantity: "2",
      at: 1.1,
      reason: "Out of tolerance",
    });
  });
  await ctx.scene("floor.filters", async (s) => {
    const { id } = ctx.need("wo.filters");
    await floor.issue(s, id);
    await floor.work(s, id, 0, {
      who: "amara",
      from: 11,
      to: 7,
      good: 28,
      scrap: [2, "Out of tolerance"],
    });
  });
  await ctx.scene("floor.housings", async (s) => {
    const { id } = ctx.need("wo.housings");
    await floor.issue(s, id);
    await floor.start(s, id, 0, "amara", 6);
    await floor.report(s, id, 0, "amara", {
      kind: "good",
      quantity: "7",
      at: 4.5,
    });
    await floor.report(s, id, 0, "amara", {
      kind: "scrap",
      quantity: "1",
      at: 4.4,
      reason: "Casting flaw",
    });
    await floor.pause(s, id, 0, "amara", {
      at: 4,
      reason: "Machine fault",
      note: "Error 417 again",
    });
    await s.try("pause the order", () =>
      s.post("tomas", `${root}/orders/${id}/pause`, {
        note: "Milling centre 2 is down.",
      }),
    );
  });
  // The fault that stopped the housings is a repair now.
  if (ctx.find("floor.housings")) await breakdown(ctx);
  await ctx.scene("floor.running", async (s) => {
    const { id } = ctx.need("wo.running");
    await floor.issue(s, id);
    await floor.start(s, id, 0, "amara", 0.8);
  });
  // Two orders share one set-up of the lathe.
  await ctx.scene("floor.batch", async (s) => {
    const { orders } = await s.get("maya", `${root}/orders`, {
      q: "For the CP-200 of spring",
    });
    const ids = [];
    for (const order of orders.slice(0, 2)) {
      if (order.status === "draft")
        await s.post("tomas", `${root}/orders/${order.id}/release`);
      ids.push((await floor.operation(s, order.id, 0)).id);
    }
    await s.post("maya", `${root}/batches`, {
      operationIds: ids,
      note: "Same bar, same tool",
    });
  });
  await ctx.scene("floor.requests", async (s) => {
    const operation = await floor.operation(s, ctx.need("wo.running").id, 0);
    await s.post(
      "amara",
      `${root}/operations/${operation.id}/material-requests`,
      {
        itemId: item("grease"),
        quantity: "1",
        toBinId: ctx.need("bins").lineSide,
        note: "The tin at the line is empty.",
      },
    );
  });
  await ctx.scene("floor.record", async (s) => {
    const { id } = ctx.need("wo.done");
    await s.post("maya", `${root}/orders/${id}/records`);
  });
  await ctx.scene("floor.cost", async (s) => {
    const { id } = ctx.need("wo.done");
    await s.post("elena", `${root}/orders/${id}/cost/entries`, {
      amount: "24.50",
      note: "Taxi for the missing seals",
    });
    for (const key of ["done", "shafts"]) {
      await s.try("price the order", () =>
        s.post(
          "elena",
          `${root}/orders/${ctx.need(`wo.${key}`).id}/cost/price`,
        ),
      );
    }
  });
}

/** What an operator does on the tablet, in the past hours. */
function floorTools(ctx) {
  const root = `/production/${ctx.id}`;
  const reasonIds = new Map();
  const reasonOf = async (s, name) => {
    if (reasonIds.size === 0) {
      const { reasons } = await s.get("maya", `${root}/reasons`);
      for (const row of reasons) reasonIds.set(row.name, row.id);
    }
    return reasonIds.get(name) ?? null;
  };
  const operation = async (s, orderId, index) => {
    const order = await s.get("maya", `${root}/orders/${orderId}`);
    return order.operations[index];
  };
  const floorPath = (id, rest = "") => `${root}/floor/operations/${id}${rest}`;
  const lotsOf = async (s, orderId) => {
    const order = await s.get("maya", `${root}/orders/${orderId}`);
    if (order.item.tracking !== "serial") return [];
    const { lots } = await s.get("maya", `/lots/${ctx.id}/lots`, {
      itemId: order.item.id,
      limit: 100,
    });
    const own = [];
    for (const lot of lots) {
      const detail = await s.get("maya", `/lots/${ctx.id}/lots/${lot.id}`);
      if (detail.workOrder?.id === orderId) own.push(lot.id);
    }
    return own;
  };

  const report = async (
    s,
    orderId,
    index,
    who,
    { kind, quantity, at, reason, lotIds },
  ) => {
    const { id } = await operation(s, orderId, index);
    return s.post(who, floorPath(id, "/reports"), {
      kind,
      quantity,
      occurredAt: hoursAgo(at),
      ...(reason ? { reasonId: await reasonOf(s, reason) } : {}),
      ...(lotIds?.length ? { lotIds } : {}),
    });
  };
  const start = async (s, orderId, index, who, at) => {
    const { id } = await operation(s, orderId, index);
    return s.post(who, floorPath(id, "/start"), {
      kind: "labour",
      occurredAt: hoursAgo(at),
    });
  };
  const pause = async (s, orderId, index, who, { at, reason, note }) => {
    const { id } = await operation(s, orderId, index);
    await s.post(who, floorPath(id, "/pause"), { occurredAt: hoursAgo(at) });
    if (reason) {
      await s.post(who, floorPath(id, "/stop-reason"), {
        reasonId: await reasonOf(s, reason),
        note,
        occurredAt: hoursAgo(at),
      });
    }
  };

  return {
    operation,
    report,
    start,
    pause,
    /** Takes everything the order still needs out of stock, oldest lot first. */
    async issue(s, orderId) {
      const { materials } = await s.get(
        "elena",
        `${root}/orders/${orderId}/materials`,
      );
      const lines = [];
      for (const material of materials) {
        const needed = Number(material.remaining);
        if (needed <= 0 || material.consume === "backflush") continue;
        const place = await findStock(ctx, s, material.item.id, needed);
        if (!place) continue;
        lines.push({
          materialId: material.id,
          quantity: String(place.quantity),
          binId: place.binId,
          ...(place.lots ? { lots: place.lots } : {}),
        });
      }
      if (lines.length === 0) return null;
      return s.post("elena", `${root}/orders/${orderId}/materials/issue`, {
        lines,
        postingDate: day(-1),
      });
    },
    /** One operation from start to finish. */
    async work(
      s,
      orderId,
      index,
      { who, from, to, good, scrap, answers = [] },
    ) {
      const { id } = await operation(s, orderId, index);
      const lotIds = await lotsOf(s, orderId);
      await s.post(who, floorPath(id, "/start"), {
        kind: "labour",
        occurredAt: hoursAgo(from),
      });
      const detail = await s.get(who, floorPath(id));
      const middle = (from + to) / 2;
      for (const [at, step] of (detail.steps ?? []).entries()) {
        if (answers[at] === undefined) continue;
        for (const lotId of lotIds.length ? lotIds : [null]) {
          await s.post(who, floorPath(id, `/steps/${step.id}/answers`), {
            value: step.kind === "number" ? answers[at] : answers[at],
            lotId,
            occurredAt: hoursAgo(middle),
          });
        }
      }
      if (scrap) {
        await report(s, orderId, index, who, {
          kind: "scrap",
          quantity: String(scrap[0]),
          at: middle,
          reason: scrap[1],
        });
      }
      const quantity = good ?? Number(detail.targetQuantity);
      await report(s, orderId, index, who, {
        kind: "good",
        quantity: String(quantity),
        at: to,
        lotIds,
      });
      await s.post(who, floorPath(id, "/finish"), {
        occurredAt: hoursAgo(to),
        ...(good ? { shortReason: "The rest is scrap" } : {}),
      });
    },
    /** Puts what was made on the shelf and completes the order. */
    async finishOrder(s, orderId, { lot, quantity }) {
      const order = await s.get("maya", `${root}/orders/${orderId}`);
      if (Number(order.receivedQuantity) === 0) {
        const lotIds = await lotsOf(s, orderId);
        await s.post("elena", `${root}/orders/${orderId}/output/receive`, {
          binId: ctx.need("bins").finished,
          ...(quantity ? { quantity } : {}),
          ...(lot
            ? { lots: [{ number: lot, quantity, manufacturedOn: day(-1) }] }
            : {}),
          ...(lotIds.length
            ? { lots: lotIds.map((lotId) => ({ lotId, quantity: "1" })) }
            : {}),
        });
      }
      const now = await s.get("maya", `${root}/orders/${orderId}`);
      if (!["completed", "closed"].includes(now.status)) {
        await s.post(
          "maya",
          `${root}/orders/${orderId}/complete`,
          quantity ? { shortReason: "One piece is scrap" } : {},
        );
      }
    },
  };
}

/** A bin (and lots) that can give `needed` of an item. */
export async function findStock(ctx, s, itemId, needed) {
  const sitePlant = ctx.need("sites").plant;
  const { lots } = await s.get("elena", `/lots/${ctx.id}/lots`, {
    itemId,
    view: "in_stock",
    status: "available",
    limit: 50,
  });
  const byBin = new Map();
  if (lots.length) {
    for (const lot of lots.toReversed()) {
      if (lot.expiry === "expired") continue;
      const detail = await s.get("elena", `/lots/${ctx.id}/lots/${lot.id}`);
      for (const row of detail.stock ?? []) {
        if (row.site.id !== sitePlant || !row.bin) continue;
        const list = byBin.get(row.bin.id) ?? [];
        list.push({ lotId: lot.id, onHand: Number(row.onHand) });
        byBin.set(row.bin.id, list);
      }
    }
    for (const [binId, rows] of byBin) {
      const total = rows.reduce((sum, row) => sum + row.onHand, 0);
      if (total < needed) continue;
      let open = needed;
      const picked = [];
      for (const row of rows) {
        const quantity = Math.min(open, row.onHand);
        if (quantity <= 0) continue;
        picked.push({ lotId: row.lotId, quantity: String(round(quantity)) });
        open = round(open - quantity);
      }
      return { binId, quantity: round(needed), lots: picked };
    }
    return null;
  }
  const detail = await s.get(
    "elena",
    `/inventory/${ctx.id}/stock/items/${itemId}`,
  );
  const place = detail.sites
    .filter((row) => row.site.id === sitePlant)
    .flatMap((row) => row.bins)
    .find((row) => row.bin && Number(row.available) >= needed);
  return place ? { binId: place.bin.id, quantity: round(needed) } : null;
}

const round = (value) => Math.round(value * 1e6) / 1e6;

async function workInstructions(ctx) {
  const root = `/work-instructions/${ctx.id}/instructions`;
  const write = (key, name, description, what, steps, publish = true) =>
    ctx.scene(`instruction.${key}`, async (s) => {
      const made = await s.post("maya", root, {
        name,
        description,
        itemId: ctx.need(`item.${what}`).id,
      });
      const full = await s.get("maya", `${root}/${made.id}`);
      const version = full.draft?.id ?? full.draftVersionId ?? full.version?.id;
      for (const step of steps) {
        await s.post(
          "maya",
          `${root}/${made.id}/versions/${version}/steps`,
          step,
        );
      }
      if (publish)
        await s.post("maya", `${root}/${made.id}/versions/${version}/publish`, {
          note: "First version",
        });
      return { id: made.id };
    });
  await write(
    "pump",
    "Assemble a CP-200",
    "From the parts to a pump that turns freely.",
    "cp200",
    [
      {
        title: "Lay out the parts",
        content:
          "Housing, impeller, shaft, seal kit, motor, **two bearings and eight bolts**. Nothing left in the box?",
        required: true,
      },
      {
        title: "Grease and press the bearings",
        content: "A thin film of grease. Press on the outer ring only.",
        required: true,
      },
      {
        title: "Fit the seal",
        content:
          "The shiny side looks at the impeller. Do not touch it with bare fingers.",
        checkKind: "pass_fail",
        checkLabel: "Seal is clean and straight",
        required: true,
      },
      {
        title: "Tighten the bolts",
        content: "Crosswise, in two rounds.",
        checkKind: "number",
        checkLabel: "Torque",
        min: "21",
        max: "23",
        unit: "Nm",
        required: true,
      },
      {
        title: "Turn the shaft by hand",
        content: "It should turn without a sound.",
      },
    ],
  );
  await write(
    "leak",
    "Leak test at 12 bar",
    "Five minutes that save a visit to the customer.",
    "cp200",
    [
      { title: "Close both sides", content: "Use the blue caps." },
      {
        title: "Go up to 12 bar",
        content: "Slowly. Stand beside the pump, not behind it.",
        checkKind: "number",
        checkLabel: "Pressure",
        min: "11.8",
        max: "12.5",
        unit: "bar",
        required: true,
      },
      {
        title: "Wait five minutes",
        content: "Look for bubbles.",
        checkKind: "pass_fail",
        checkLabel: "No bubbles",
        required: true,
      },
    ],
  );
  await write(
    "coat",
    "Mix and spray the coating",
    "Draft: photos are still missing.",
    "housing",
    [
      {
        title: "Mix 4 to 1",
        content: "Stir for two minutes. Use it within 40 minutes.",
      },
      { title: "Two thin coats", content: "20 minutes between them." },
    ],
    false,
  );
}
