// Four weeks of work the plant did before today: orders made on the lathe,
// the milling centres, the booth and the line, so output, scrap, hours and
// OEE have something to compare. A supervisor enters it afterwards, the way
// a plant does that starts in the middle of a month ("Enter earlier work").
// It uses lots of the opening stock that are there for it (stock.mjs) and what
// it made is sold, so the shelves of today stay as the other areas want them.

import { at, base, day } from "../lib/dates.mjs";
import { HISTORY_LOTS } from "./stock.mjs";

export const title = "The past four weeks on the floor";

const BLOCKS = 9;

/** The working days before the day before yesterday, the oldest first. */
function workdays(count) {
  const days = [];
  for (let offset = -3; days.length < count; offset -= 1) {
    if (![0, 6].includes(base(offset).getDay())) days.unshift(offset);
  }
  return days;
}

/**
 * The orders of block `n`: two working days and the one after. A run is
 * [operation, day of the block, from, to, who, good, scrap, reason]; nobody
 * named means the machine ran it. The milling centres run two shifts.
 */
function ordersOf(n) {
  // A slow block, a bad batch of castings: no two weeks alike.
  const slow = n === 3 ? 10 : 0;
  const flaw = n === 6 ? 6 : n % 3 === 0 ? 1 : 0;
  const odd = n % 2;
  const orders = [
    {
      key: "shaft",
      quantity: 78,
      answers: { 0: [[24.99, 24.991, 24.992, 24.993][n % 4]] },
      runs: [
        [0, 0, [6, 10], [12, 20], null, 38 - odd, odd, "Out of tolerance"],
        [0, 1, [6, 5], [13, 5], null, 40, 0],
      ],
    },
    {
      key: "filter",
      quantity: 112 - slow * 4,
      late: slow > 0,
      runs: [
        [0, 0, [6, 20], [13, 50], null, 30 - slow, 0],
        [0, 0, [14, 20], [21, 0], null, 28 - slow, 0],
        [0, 1, [6, 10], [13, 50], null, 29 - slow, 1, "Out of tolerance"],
        [0, 1, [14, 15], [20, 40], null, 24 - slow, 0],
        [1, 2, [9, 0], [11, 0], "grace", 111 - slow * 4, 0],
      ],
    },
    {
      key: "housing",
      quantity: 60,
      late: flaw > 1,
      answers: { 1: [true] },
      runs: [
        [0, 0, [6, 30], [13, 40], null, 15 - flaw, flaw, "Casting flaw"],
        [0, 0, [14, 10], [20, 30], null, 15, 0],
        [0, 1, [6, 15], [13, 30], null, 15, 0],
        [0, 1, [14, 20], [20, 10], null, 15, 0],
        [
          1,
          2,
          [6, 10],
          [14, 30],
          null,
          60 - flaw - odd,
          odd,
          "Scratch in the coating",
        ],
      ],
    },
  ];
  if (odd) {
    orders.push({
      key: "cp200",
      quantity: 12,
      answers: { 0: [22.1, true], 1: [12.04] },
      runs: [
        [0, 0, [6, 30], [12, 0], "amara", 12, 0],
        [1, 0, [12, 10], [13, 50], "maya", 12, 0],
        [2, 0, [14, 0], [15, 15], "amara", 12, 0],
      ],
    });
  } else {
    orders.push({
      key: "sealkit",
      quantity: 240,
      runs: [[0, 0, [6, 30], [14, 40], "amara", 240, 0]],
    });
  }
  return orders;
}

export async function run(ctx) {
  const root = `/production/${ctx.id}`;
  const inv = `/inventory/${ctx.id}`;
  const { plant } = ctx.need("sites");
  const item = (key) => ctx.need(`item.${key}`).id;
  const days = workdays(BLOCKS * 2 + 1);

  // Where the lots of these weeks lie, by item.
  const material = await ctx.scene("history.material", async (s) => {
    const places = {};
    for (const [key, number] of Object.entries(HISTORY_LOTS)) {
      const { lots } = await s.get("elena", `/lots/${ctx.id}/lots`, {
        itemId: item(key),
        limit: 100,
      });
      const lot = lots.find((one) => one.number === number);
      if (!lot) throw new Error(`there is no lot ${number}`);
      const { stock } = await s.get("elena", `/lots/${ctx.id}/lots/${lot.id}`);
      places[item(key)] = { lotId: lot.id, binId: stock[0]?.bin?.id ?? null };
    }
    return places;
  });
  if (!material) return;

  const { reasons } = await ctx.as("maya").get(`${root}/reasons`);
  const reasonId = (name) => reasons.find((row) => row.name === name)?.id;

  // Blocks follow each other; the orders of one are made side by side.
  for (let block = 0; block < BLOCKS; block += 1) {
    const dayOf = (index) => days[block * 2 + index];
    await ctx.all(
      ordersOf(block).map(
        (order) => () =>
          ctx.scene(`history.${order.key}.${block}`, (s) =>
            make(
              s,
              // The newest ones still wait to be closed.
              { ...order, close: block < BLOCKS - 2 },
              dayOf,
            ),
          ),
      ),
      2,
    );
    await sell(block, dayOf(2) + 1);
  }

  async function make(s, order, dayOf) {
    const { key, quantity, answers = {}, runs, late, close } = order;
    const { id } = await s.post("tomas", `${root}/orders`, {
      itemId: item(key),
      quantity: String(quantity),
      siteId: plant,
      startDate: day(dayOf(0)),
      dueDate: day(late ? dayOf(0) : dayOf(2) + 1),
      reference: "Stock",
    });
    await s.post("tomas", `${root}/orders/${id}/release`);
    const { operations } = await s.get("maya", `${root}/orders/${id}`);
    const { materials } = await s.get(
      "elena",
      `${root}/orders/${id}/materials`,
    );
    const lines = materials.flatMap((one) => {
      const from = material[one.item.id];
      const quantity = one.remaining;
      // The rest, such as bolts, is taken by itself when the order is done.
      return from && Number(quantity) > 0
        ? [
            {
              materialId: one.id,
              quantity,
              binId: from.binId,
              lots: [{ lotId: from.lotId, quantity }],
            },
          ]
        : [];
    });
    if (lines.length > 0) {
      await s.post("elena", `${root}/orders/${id}/materials/issue`, {
        lines,
        postingDate: day(dayOf(0)),
      });
    }
    for (const [index, run] of runs.entries()) {
      const [at_, on, from, to, who, good, scrap, reason] = run;
      const operation = operations[at_];
      const last = runs.findLastIndex(([other]) => other === at_) === index;
      if (last) await answer(s, operation, answers[at_]);
      const lotIds =
        key === "cp200"
          ? (
              await s.get("maya", `${root}/floor/operations/${operation.id}`)
            ).units.map((unit) => unit.lotId)
          : [];
      await s.post("maya", `${root}/operations/${operation.id}/earlier-work`, {
        userId: who ? ctx.uid(who) : null,
        kind: who ? "labour" : "machine",
        start: at(dayOf(on), ...from),
        end: at(dayOf(on), ...to),
        good: String(good),
        ...(lotIds.length ? { goodLotIds: lotIds } : {}),
        ...(scrap
          ? { scrap: String(scrap), scrapReasonId: reasonId(reason) }
          : {}),
        ...(last ? { finish: true, shortReason: "The rest is scrap" } : {}),
      });
    }
    if (close) await s.post("maya", `${root}/orders/${id}/close`);
    return { id };
  }

  /** What was measured then, typed in from the paper of the day. */
  async function answer(s, operation, values = []) {
    for (const [index, value] of values.entries()) {
      const step = operation.steps[index];
      if (!step) continue;
      await s.post(
        "maya",
        `${root}/floor/operations/${operation.id}/steps/${step.id}/answers`,
        { value },
      );
    }
  }

  /** What these orders put on the shelf leaves for customers. */
  async function sell(block, offset) {
    await ctx.scene(`history.sold.${block}`, async (s) => {
      const lines = [];
      for (const { key } of ordersOf(block)) {
        const order = ctx.find(`history.${key}.${block}`);
        if (!order) continue;
        const { units, received, documents } = await s.get(
          "elena",
          `${root}/orders/${order.id}/output`,
        );
        const receipt = documents.find((one) => one.kind === "receipt");
        if (!receipt) continue;
        // It leaves from the shelf it was put on.
        const put = await s.get("elena", `${inv}/documents/${receipt.id}`);
        const [line] = (put.document ?? put).lines;
        lines.push({
          itemId: item(key),
          quantity: received,
          fromBinId: line?.toBin?.id ?? null,
          ...(units.length
            ? {
                lots: units.map((unit) => ({
                  lotId: unit.lotId,
                  quantity: unit.received,
                })),
              }
            : {}),
        });
      }
      if (lines.length === 0) return true;
      const { id } = await s.post("grace", `${inv}/documents`, {
        kind: "shipment",
        siteId: plant,
        reference: "Spare parts, weekly",
        partnerName: "Alder Service Parts",
        lines,
      });
      await s.post("grace", `${inv}/documents/${id}/post`, {
        postingDate: day(Math.min(offset, -1)),
      });
      return true;
    });
  }
}
