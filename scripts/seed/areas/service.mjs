// After the sale: pumps at the customers, visits, repairs, contracts,
// planned service and returns.

import { day, workday } from "../lib/dates.mjs";
import { signature } from "../lib/pictures.mjs";

export const title = "Service";

export async function run(ctx) {
  const root = `/service/${ctx.id}`;
  const customer = (key) => ctx.need(`customer.${key}`).id;
  const item = (key) => ctx.need(`item.${key}`).id;

  await ctx.scene("service.settings", (s) =>
    s.patch("elena", `${root}/settings`, {
      jobProjectId: ctx.need("project.svc").id,
      labourWarrantyMonths: 12,
      partsWarrantyMonths: 24,
      createUnitsOnShipment: true,
      defaultBillRate: "95.00",
      estimateTerms: "The estimate is valid for 30 days.",
      emailCustomers: false,
      returnReasons: ["Leaks", "Noise", "Wrong item", "Not needed"],
      restockFeePercent: "10",
    }),
  );

  await ctx.scene("service.units", async (s) => {
    const made = {};
    for (const [key, who, what, serialNumber, shipped, extra] of [
      [
        "w1",
        "water",
        "cp200",
        "CP200-0088",
        -392,
        { notes: "Pump station north, line 1" },
      ],
      [
        "w2",
        "water",
        "cp200",
        "CP200-0091",
        -392,
        { notes: "Pump station north, line 2" },
      ],
      ["d1", "dairy", "bs400", "BS400-0012", -210, {}],
      ["d2", "dairy", "cp200", "CP200-0130", -180, {}],
      ["t1", "tools", "cp200", "CP200-0141", -95, {}],
      [
        "b1",
        "brewery",
        "oldpump",
        "CP150-0702",
        -2300,
        { notes: "Still quiet after six years." },
      ],
      ["f1", "farms", "cp200", "CP200-0099", -350, {}],
    ]) {
      const unit = await s.post("elena", `${root}/units`, {
        customerId: customer(who),
        itemId: item(what),
        serialNumber,
        shippedOn: day(shipped),
        labourWarrantyEnds: day(shipped + 365),
        partsWarrantyEnds: day(shipped + 730),
        ...extra,
      });
      made[key] = unit.id;
    }
    await s.post("elena", `${root}/units/${made.w1}/hours`, {
      hours: "8320",
      readOn: day(-14),
    });
    await s.post("elena", `${root}/units/${made.d1}/hours`, {
      hours: "3910",
      readOn: day(-30),
    });
    await s.post("elena", `${root}/units/${made.f1}/status`, {
      status: "retired",
      reason: "Greenhouse was sold",
    });
    return made;
  });
  await ctx.scene("service.van", (s) =>
    s.put("elena", `${root}/vans/${ctx.uid("viktor")}`, {
      siteId: ctx.need("sites").depot,
      binId: ctx.need("bins").d2,
    }),
  );

  await ctx.scene("contracts", async (s) => {
    const units = ctx.need("service.units");
    const made = {};
    for (const [key, body] of [
      [
        "water",
        {
          customerId: customer("water"),
          name: "Full care, pump station north",
          startsOn: day(-300),
          endsOn: day(65),
          responseHours: 24,
          includedVisits: 4,
          includedHours: "20",
          billing: "included",
          fee: {
            amount: "240.00",
            frequency: "monthly",
            nextBillingOn: day(4),
          },
          renewalNoticeDays: 90,
          unitIds: [units.w1, units.w2],
        },
      ],
      [
        "dairy",
        {
          customerId: customer("dairy"),
          name: "Two visits a year",
          startsOn: day(-120),
          endsOn: day(245),
          responseHours: 48,
          includedVisits: 2,
          billing: "contract_rate",
          contractRate: "82.00",
          unitIds: [units.d1, units.d2],
        },
      ],
      [
        "old",
        {
          customerId: customer("brewery"),
          name: "Old pump, one visit",
          startsOn: day(-500),
          endsOn: day(-135),
          includedVisits: 1,
          unitIds: [units.b1],
        },
      ],
    ]) {
      made[key] = (await s.post("elena", `${root}/contracts`, body)).id;
    }
    return made;
  });

  await ctx.scene("service.plans", async (s) => {
    const units = ctx.need("service.units");
    for (const body of [
      {
        unitId: units.w1,
        name: "Yearly service",
        everyMonths: 12,
        nextDueOn: day(12),
        leadDays: 14,
        instructions: "Seal, bearings, noise, running hours.",
      },
      {
        unitId: units.d1,
        name: "Check every 2,000 hours",
        everyHours: 2000,
        everyMonths: 6,
        nextDueOn: day(40),
        leadDays: 10,
      },
      {
        unitId: units.t1,
        name: "First check after 100 days",
        everyMonths: 6,
        nextDueOn: day(3),
        leadDays: 7,
      },
    ]) {
      await s.post("elena", `${root}/plans`, {
        projectId: ctx.need("project.svc").id,
        ...body,
      });
    }
  });

  const job = (key, body, story) =>
    ctx.scene(`job.${key}`, async (s) => {
      const units = ctx.need("service.units");
      const { unit, who, ...rest } = body;
      const made = await s.post("elena", `${root}/jobs`, {
        customerId: customer(who),
        unitId: unit ? units[unit] : null,
        projectId: ctx.need("project.svc").id,
        assigneeIds: key === "new" ? [] : ctx.uids("viktor"),
        ...rest,
      });
      await story?.(s, `${root}/jobs/${made.id}`);
      return { id: made.id };
    });
  await job(
    "done",
    {
      who: "water",
      unit: "w1",
      title: "Pump line 1 leaks",
      problem: "Water under the pump since Sunday.",
      coverage: "contract",
      workSite: "customer_site",
      priority: "high",
      dueDate: workday(-6),
      customerReference: "Ticket 5512",
    },
    async (s, path) => {
      await s.post("viktor", `${path}/start`);
      await s.try("a part from the van", () =>
        s.post("viktor", `${path}/parts`, {
          itemId: item("sealkit"),
          quantity: "1",
          fromStock: false,
        }),
      );
      await s.post("viktor", `${path}/time`, {
        minutes: 145,
        note: "Drive and repair",
      });
      await s.put("viktor", `${path}/signature`, {
        name: "Henrik Dahl",
        data: signature().toString("base64"),
      });
      await s.post("viktor", `${path}/complete`, {
        findings: "Seal worn on one side.",
        resolution: "New seal kit, tested at 12 bar.",
        signedByName: "Henrik Dahl",
      });
    },
  );
  await job(
    "billed",
    {
      who: "tools",
      unit: "t1",
      title: "Start-up and first training",
      coverage: "billable",
      workSite: "customer_site",
      dueDate: workday(-12),
    },
    async (s, path) => {
      await s.post("viktor", `${path}/start`);
      await s.post("viktor", `${path}/time`, { minutes: 210 });
      await s.post("elena", `${path}/parts`, {
        kind: "charge",
        description: "Travel",
        quantity: "1",
        unitPrice: "65.00",
      });
      await s.post("viktor", `${path}/complete`, {
        findings: "New machine.",
        resolution: "Running, two people trained.",
      });
      await s.post("elena", `${path}/invoice`, {});
    },
  );
  await job(
    "running",
    {
      who: "dairy",
      unit: "d1",
      title: "Booster set changes over too often",
      problem: "Every two minutes instead of every hour.",
      coverage: "contract",
      workSite: "customer_site",
      priority: "urgent",
      dueDate: workday(0),
    },
    async (s, path) => {
      await s.post("viktor", `${path}/start`);
      await s.put("viktor", `${path}/work`, {
        findings: "Pressure switch is set too tight.",
      });
    },
  );
  await job(
    "estimate",
    {
      who: "brewery",
      unit: "b1",
      title: "Overhaul of the old pump",
      problem: "Louder than last year.",
      coverage: "billable",
      workSite: "depot",
      dueDate: workday(15),
    },
    async (s, path) => {
      await s.put("elena", `${path}/estimate`, {
        lines: [
          {
            kind: "labour",
            description: "Take apart, clean, put together",
            quantity: "6",
            unitPrice: "95.00",
          },
          {
            kind: "part",
            itemId: item("sealkit"),
            quantity: "1",
            unitPrice: "34.00",
          },
          {
            kind: "part",
            itemId: item("bearing"),
            quantity: "2",
            unitPrice: "9.50",
          },
        ],
      });
      await s.post("elena", `${path}/estimate/send`, {});
    },
  );
  await job(
    "hold",
    {
      who: "water",
      unit: "w2",
      title: "Second pump hums",
      coverage: "contract",
      workSite: "customer_site",
      dueDate: workday(-2),
    },
    async (s, path) => {
      await s.post("viktor", `${path}/start`);
      await s.post("viktor", `${path}/hold`, {
        reason: "Waiting for a bearing",
      });
    },
  );
  await job("new", {
    who: "dairy",
    unit: "d2",
    title: "Yearly check",
    coverage: "contract",
    workSite: "customer_site",
    dueDate: workday(9),
  });
  await job(
    "off",
    {
      who: "farms",
      title: "Look at the greenhouse pump",
      coverage: "billable",
      dueDate: workday(-20),
    },
    (s, path) =>
      s.post("elena", `${path}/cancel`, { reason: "The greenhouse was sold" }),
  );

  await ctx.scene("dispatch", async (s) => {
    for (const [key, who, offset, hours, note] of [
      ["running", "viktor", 0, "3", "Gate 2, ask for Jon"],
      ["hold", "viktor", 1, "2", null],
      ["new", "viktor", 6, "4", null],
      ["estimate", "daniel", 2, "6", "In our workshop"],
    ]) {
      await s.post("elena", `${root}/dispatch/visits`, {
        jobId: ctx.need(`job.${key}`).id,
        userId: ctx.uid(who),
        day: workday(offset),
        hours,
        note,
      });
    }
  });

  await ctx.scene("return.limits", async (s) => {
    await s.post("elena", `${root}/return-limits`, { days: 60 });
    await s.post("elena", `${root}/return-limits`, {
      customerId: customer("water"),
      days: 120,
    });
  });
  const giveBack = (key, who, lines, story, extra = {}) =>
    ctx.scene(`return.${key}`, async (s) => {
      const made = await s.post("elena", `${root}/returns`, {
        customerId: customer(who),
        siteId: ctx.need("sites").plant,
        lines,
        ...extra,
      });
      const path = `${root}/returns/${made.id}`;
      const full = await s.get("elena", path);
      await story?.(s, path, full.lines ?? full.return?.lines);
      return { id: made.id };
    });
  const binId = () => ctx.need("bins").reject;
  await giveBack(
    "credit",
    "tools",
    [{ itemId: item("bearing"), quantity: "2", reason: "Not needed" }],
    async (s, path, lines) => {
      await s.post("elena", `${path}/authorize`);
      await s.post("elena", `${path}/receive`, {
        postingDate: day(-1),
        lines: [
          { lineId: lines[0].id, quantity: "2", to: "hold", binId: binId() },
        ],
      });
      await s.post("elena", `${path}/lines/${lines[0].id}/decide`, {
        disposition: "credit",
        goods: "stock",
        binId: ctx.need("bins").a2,
      });
      await s.post("elena", `${path}/credit-note`);
      await s.post("elena", `${path}/close`);
    },
    { orderId: ctx.need("so.parts").id, reference: "CMT-R-7" },
  );
  await giveBack(
    "here",
    "dairy",
    [{ itemId: item("filter"), quantity: "1", reason: "Wrong item" }],
    async (s, path, lines) => {
      await s.post("elena", `${path}/authorize`);
      await s.post("elena", `${path}/receive`, {
        lines: [
          { lineId: lines[0].id, quantity: "1", to: "hold", binId: binId() },
        ],
      });
    },
  );
  await giveBack(
    "onway",
    "water",
    [{ itemId: item("impeller"), quantity: "1", reason: "Noise" }],
    (s, path) => s.post("elena", `${path}/authorize`),
  );
  await giveBack("draft", "brewery", [
    {
      description: "Control box, screen is dark",
      quantity: "1",
      reason: "Not needed",
    },
  ]);
}
