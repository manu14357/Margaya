// Looking ahead: safety stock, a forecast, the material plan with some of
// its proposals taken, the schedule and who works where.

import { day, mondayOffset } from "../lib/dates.mjs";

export const title = "Planning and schedule";

export async function run(ctx) {
  const plan = `/planning/${ctx.id}`;
  const schedule = `/scheduling/${ctx.id}`;
  const item = (key) => ctx.need(`item.${key}`).id;

  await ctx.scene("planning.settings", async (s) => {
    const site = ctx.need("sites").plant;
    await s.patch("elena", `${plan}/settings`, {
      horizonWeeks: 16,
      defaultLeadTimeDays: 14,
      timeFenceDays: 5,
      toleranceDays: 2,
      nightlyRun: true,
    });
    for (const [key, body] of [
      ["cp200", { policy: "period", safetyStock: "2", periodWeeks: 2 }],
      [
        "impeller",
        {
          policy: "fixed",
          safetyStock: "6",
          minOrderQuantity: "20",
          orderMultiple: "10",
        },
      ],
      [
        "shaft",
        { policy: "lot_for_lot", safetyStock: "6", minOrderQuantity: "10" },
      ],
      [
        "motor",
        { policy: "reorder_point", safetyStock: "10", minOrderQuantity: "5" },
      ],
      [
        "casting",
        { policy: "lot_for_lot", safetyStock: "10", orderMultiple: "10" },
      ],
      [
        "bolt",
        {
          policy: "reorder_point",
          minOrderQuantity: "500",
          orderMultiple: "500",
        },
      ],
      ["filter", { policy: "lot_for_lot", safetyStock: "10" }],
    ]) {
      if (body.policy === "fixed") {
        // The fixed quantity is the reorder quantity of the stock settings.
        await s.patch(
          "elena",
          `/inventory/${ctx.id}/stock/items/${item(key)}/sites/${site}`,
          { reorderQuantity: body.minOrderQuantity },
        );
      }
      await s.patch("tomas", `${plan}/items/${item(key)}/sites/${site}`, body);
    }
  });
  await ctx.scene("forecast", async (s) => {
    const site = ctx.need("sites").plant;
    const weeks = Array.from({ length: 12 }, (_, index) =>
      day(mondayOffset(index)),
    );
    for (const [key, pattern] of [
      ["cp200", [4, 3, 5, 4, 6, 5, 7, 6, 8, 8, 9, 8]],
      ["filter", [10, 10, 12, 10, 14, 12, 16, 14, 16, 18, 18, 20]],
      ["bs400", [0, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1, 1]],
    ]) {
      await s.put("tomas", `${plan}/forecast/${item(key)}/${site}`, {
        cells: weeks.map((week, index) => ({
          week,
          quantity: String(pattern[index]),
        })),
      });
    }
  });
  await ctx.scene("planning.run", async (s) => {
    await s.post("tomas", `${plan}/runs`);
    await waitFor(async () => {
      const { runs } = await s.get("tomas", `${plan}/runs`);
      return ["done", "completed", "succeeded", "failed"].includes(
        runs[0]?.status,
      );
    });
    const planned = await s.get("tomas", `${plan}/planned-orders`);
    const rows =
      planned.plannedOrders ??
      planned.orders ??
      Object.values(planned).find(Array.isArray) ??
      [];
    if (rows[0])
      await s.patch("tomas", `${plan}/planned-orders/${rows[0].id}`, {
        firm: true,
      });
    const make = rows.find(
      (row) => row.kind === "make" && row.id !== rows[0]?.id,
    );
    if (make)
      await s.try("turn a proposal into an order", () =>
        s.post("elena", `${plan}/planned-orders/convert`, { ids: [make.id] }),
      );
    const { actions = [] } = await s.get("tomas", `${plan}/actions`);
    if (actions.length > 2) {
      await s.post("tomas", `${plan}/actions/decide`, {
        ids: [actions.at(-1).id],
        decision: "dismissed",
      });
    }
  });

  await ctx.scene("calendar", async (s) => {
    await s.patch("elena", `${schedule}/calendars/workspace`, {
      workingDays: [1, 2, 3, 4, 5],
      dayStart: "06:00",
      dayEnd: "16:30",
    });
    await s.patch(
      "elena",
      `${schedule}/calendars/sites/${ctx.need("sites").plant}`,
      { workingDays: [1, 2, 3, 4, 5], dayStart: "06:00", dayEnd: "22:00" },
    );
    await s.put("elena", `${schedule}/holidays/${day(24)}`, {
      name: "Founders' day",
    });
    await s.put("elena", `${schedule}/holidays/${day(52)}`, {
      name: "Stocktaking, plant closed",
      siteId: ctx.need("sites").plant,
    });
    await s.patch("elena", `${schedule}/settings`, {
      staffingRequired: false,
      skillsRequired: false,
      waitForMaterial: false,
    });
  });
  await ctx.scene("staffing", async (s) => {
    const centers = ctx.need("workcenters");
    const shifts = ctx.need("shifts");
    const operators = ctx.find("operators") ?? {};
    const monday = mondayOffset(0);
    for (const [userId, center, shift, days] of [
      [ctx.uid("amara"), "mill1", "early", [0, 1, 2, 3, 4]],
      [operators.leo, "line", "early", [0, 1, 2, 3, 4]],
      [operators.priti, "mill2", "late", [0, 1, 2]],
      [operators.oskar, "booth", "early", [1, 3]],
      [operators.oskar, "line", "late", [0, 2, 4]],
    ]) {
      if (!userId) continue;
      for (const offset of days) {
        await s.try("a shift", () =>
          s.post("elena", `${schedule}/staffing`, {
            userId,
            workCenterId: centers[center],
            day: day(monday + offset),
            shiftId: shifts[shift],
            overtime: false,
          }),
        );
      }
    }
    await s.try("next week like this week", () =>
      s.post("elena", `${schedule}/staffing/copy`, {
        from: day(monday),
        to: day(monday + 7),
        days: 5,
      }),
    );
  });
  await ctx.scene("schedule.plan", async (s) => {
    await s.post("tomas", `${schedule}/plan/run`);
    await waitFor(async () => {
      const { run } = await s.get("tomas", `${schedule}/plan/state`);
      return run && run.outcome !== "running";
    });
    await s.post("tomas", `${schedule}/plan/publish`, {});
  });
}

async function waitFor(check, seconds = 40) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}
