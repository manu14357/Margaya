// Selling: the pipeline, quotes in every state and the customers' orders.
// What has to be made goes to the plant as work orders; the area "shipping"
// sends and invoices it once it is built.

import { day, workday } from "../lib/dates.mjs";

export const title = "Sales";

export async function run(ctx) {
  const root = `/sales/${ctx.id}`;
  const item = (key) => ctx.need(`item.${key}`).id;
  const customer = (key) => ctx.need(`customer.${key}`).id;

  await ctx.scene("sales.settings", async (s) => {
    const pipeline = await s.post("elena", `${root}/pipeline/setup`);
    await s.patch("elena", `${root}/settings`, {
      quoteValidDays: 30,
      quoteTerms: "Prices without tax. Delivery four weeks after your order.",
      invoiceTerms: "Please pay without deduction.",
      paymentDays: 30,
      onlineAnswers: true,
      workProjectId: ctx.need("project.plant").id,
      approvalProjectId: pipeline.id,
    });
    for (const [kind, name] of [
      ["lost", "Too expensive"],
      ["lost", "Delivery takes too long"],
      ["lost", "Bought from somebody else"],
      ["no_quote", "We do not make this"],
    ]) {
      await s.try(`the reason ${name}`, () =>
        s.post("elena", `${root}/reasons`, { kind, name }),
      );
    }
    await s.post("elena", `${root}/rules`, {
      name: "Not below 590 euros",
      condition: "min_unit_price",
      severity: "warn",
      value: "590",
      itemId: item("cp200"),
      message: "Please ask Elena first.",
    });
    await s.post("elena", `${root}/rules`, {
      name: "The old pump is not sold any more",
      condition: "not_sold",
      severity: "block",
      itemId: item("oldpump"),
    });
    await s.post("elena", `/finance/workspace/${ctx.id}/pricing-rules`, {
      name: "Food industry: 5 % off spare parts",
      priority: 10,
      customerType: "Food",
      itemCategoryId: ctx.need("categories").made,
      kind: "discount",
      discountPercent: "5",
      validFrom: day(-30),
      validTo: day(120),
    });
    await s.post("elena", `/workspace/${ctx.id}/approval-policies`, {
      recordType: "sales_order",
      name: "Orders over 25,000 euros",
      minAmount: "25000",
      currency: "EUR",
      approverUserIds: ctx.uids("elena"),
      requiredCount: 1,
    });
    return { pipeline: pipeline.id };
  });

  const { stages, lost } = (await ctx.scene("sales.lists", async (s) => {
    const { reasons } = await s.get("elena", `${root}/reasons`);
    const columns = await s.get(
      "elena",
      `/column/${ctx.need("sales.settings").pipeline}`,
    );
    return {
      stages: columns
        .filter((c) => !["completed", "cancelled"].includes(c.group))
        .map((c) => c.slug),
      lost: reasons.filter((row) => row.kind === "lost").map((row) => row.id),
    };
  })) ?? { stages: [], lost: [] };

  await ctx.scene("pipeline", async (s) => {
    const made = {};
    for (const [key, name, who, value, close, stage, outcome] of [
      [
        "cooling",
        "First three pumps for their new line",
        "cooling",
        "2070",
        21,
        0,
      ],
      ["brew", "Booster set for the bottling hall", "brewery", "4900", 12, 1],
      ["water", "Frame contract, 40 pumps a year", "water", "24400", 38, 2],
      ["dairy", "Blue pumps for the cheese room", "dairy", "3300", 30, 1],
      ["tools", "CP-300 for the new milling machine", "tools", "18400", 75, 0],
      ["farms", "Pump for the greenhouse", "farms", "690", -8, 1],
      ["won", "Spare parts package", "water", "1160", -10, 1, "won"],
      ["lostA", "Six pumps for the wash hall", "tools", "4140", -20, 1, "lost"],
    ]) {
      const card = await s.try(`the opportunity ${name}`, () =>
        s.post("marcus", `${root}/pipeline`, {
          title: name,
          ownerId: ctx.uid("marcus"),
          customerId: customer(who),
          value,
          currency: "EUR",
          expectedCloseOn: day(close),
          stage: stages[Math.min(stage, stages.length - 1)],
        }),
      );
      if (!card) continue;
      made[key] = card.taskId ?? card.id ?? card.task?.id;
      if (outcome) {
        await s.post("marcus", `${root}/pipeline/${made[key]}/outcome`, {
          outcome,
          ...(outcome === "lost"
            ? {
                lostReasonId: lost[0],
                lostNote: "300 euros less somewhere else.",
              }
            : {}),
        });
      }
    }
    return made;
  });

  const quote = (key, who, lines, story, extra = {}) =>
    ctx.scene(`quote.${key}`, async (s) => {
      const made = await s.post("marcus", `${root}/quotes`, {
        customerId: customer(who),
        ownerId: ctx.uid("marcus"),
        currency: "EUR",
        expiresOn: day(24),
        customerNotes: "Thank you for asking us.",
        lines: lines.map(([what, breaks]) =>
          what.startsWith("text:")
            ? {
                kind: "charge",
                description: what.slice(5),
                breaks: breaks.map(([quantity, unitPrice]) => ({
                  quantity,
                  unitPrice,
                })),
              }
            : {
                itemId: item(what),
                breaks: breaks.map(([quantity, unitPrice, leadTimeDays]) => ({
                  quantity,
                  ...(unitPrice ? { unitPrice } : {}),
                  leadTimeDays: leadTimeDays ?? 28,
                })),
              },
        ),
        ...extra,
      });
      const result = { id: made.id };
      await story?.(s, made.id, result);
      return result;
    });
  const send = (s, id) =>
    s.post("marcus", `${root}/quotes/${id}/send`, {
      link: true,
      idempotencyKey: `seed-send-${id}`,
    });
  const accept = async (s, id) => {
    const full = await s.get("marcus", `${root}/quotes/${id}`);
    const rows = full.lines ?? full.quote.lines;
    await s.post("marcus", `${root}/quotes/${id}/accept`, {
      name: "Clara Voss",
      customerPo: "AVW-2093",
      lines: rows.map((line) => ({
        lineId: line.id,
        breakId: line.breaks[0].id,
      })),
    });
  };
  await quote("draft", "tools", [
    [
      "cp300",
      [
        ["5", null],
        ["10", "865.00"],
      ],
    ],
    ["text:Start-up at your site", [["1", "480.00"]]],
  ]);
  await quote(
    "sent",
    "brewery",
    [
      [
        "bs400",
        [
          ["1", null],
          ["2", "2390.00"],
        ],
      ],
      ["filter", [["2", null]]],
    ],
    send,
    {
      opportunityTaskId: ctx.find("pipeline")?.brew ?? null,
      expiresOn: day(9),
    },
  );
  await quote(
    "soon",
    "cooling",
    [
      [
        "cp200",
        [
          ["3", null],
          ["10", null],
        ],
      ],
    ],
    send,
    {
      opportunityTaskId: ctx.find("pipeline")?.cooling ?? null,
      expiresOn: day(2),
    },
  );
  await quote(
    "won",
    "water",
    [
      ["cp200", [["4", null]]],
      ["sealkit", [["10", null]]],
    ],
    async (s, id, result) => {
      await send(s, id);
      await accept(s, id);
      const order = await s.post("marcus", `${root}/quotes/${id}/convert`, {
        idempotencyKey: `seed-convert-${id}`,
      });
      result.orderId = order.orderId ?? order.order?.id ?? order.id;
    },
  );
  await quote("lost", "tools", [["cp200", [["6", null]]]], async (s, id) => {
    await send(s, id);
    await s.post("marcus", `${root}/quotes/${id}/lose`, {
      reasonId: lost[0],
      note: "300 euros less somewhere else.",
    });
  });
  await quote(
    "revised",
    "dairy",
    [
      ["cp200", [["4", null]]],
      ["text:Food safe blue coating", [["1", "340.00"]]],
    ],
    async (s, id, result) => {
      await send(s, id);
      const next = await s.post("marcus", `${root}/quotes/${id}/revise`);
      result.next = next.id ?? next.quote?.id;
    },
  );

  /** lines: [item, quantity, fulfilment, price?] */
  const order = (key, who, dates, lines, steps = {}) =>
    ctx.scene(`so.${key}`, async (s) => {
      let id = steps.from?.();
      if (id) {
        await s.patch("marcus", `${root}/orders/${id}`, {
          orderDate: day(dates.ordered),
          promisedDate: workday(dates.promised),
          siteId: ctx.need("sites").plant,
          customerPo: steps.po,
        });
      } else {
        const made = await s.post("marcus", `${root}/orders`, {
          customerId: customer(who),
          ownerId: ctx.uid("marcus"),
          customerPo: steps.po ?? null,
          currency: "EUR",
          orderDate: day(dates.ordered),
          promisedDate: workday(dates.promised),
          siteId: ctx.need("sites").plant,
          carrier: "Hollow Freight",
          customerNotes: steps.note ?? null,
          lines: lines.map(([what, quantity, fulfilment, unitPrice]) =>
            what.startsWith("text:")
              ? {
                  kind: "charge",
                  description: what.slice(5),
                  quantity: String(quantity),
                  unitPrice,
                }
              : {
                  itemId: item(what),
                  quantity: String(quantity),
                  fulfilment,
                  ...(unitPrice ? { unitPrice } : {}),
                },
          ),
        });
        id = made.id;
      }
      const result = { id };
      if (steps.confirm === false) return result;
      await s.post("marcus", `${root}/orders/${id}/confirm`);
      const full = await s.get("elena", `${root}/orders/${id}`);
      const rows = full.lines ?? full.order.lines;
      result.lines = rows.map((line) => line.id);
      for (const [index, due] of steps.make ?? []) {
        const work = await s.post(
          "elena",
          `${root}/orders/${id}/lines/${rows[index].id}/make`,
          {
            as: "work_order",
            projectId: ctx.need("project.plant").id,
            dueDate: workday(due),
          },
        );
        result.work = work;
      }
      if (steps.cancel)
        await s.post("elena", `${root}/orders/${id}/cancel`, {
          reason: steps.cancel,
        });
      return result;
    });
  await order("done", "water", { ordered: -26, promised: -1 }, [], {
    from: () => ctx.need("quote.won").orderId,
    po: "AVW-2093",
    make: [[0, -2]],
  });
  await order(
    "running",
    "dairy",
    { ordered: -8, promised: 6 },
    [
      ["cp200", 2, "make"],
      ["text:Food safe blue coating", 1, null, "170.00"],
    ],
    { po: "BD-771", make: [[0, 4]], note: "Please call before you deliver." },
  );
  await order(
    "late",
    "brewery",
    { ordered: -31, promised: -3 },
    [
      ["bs400", 1, "make"],
      ["filter", 4, "stock"],
    ],
    { po: "4500-18", make: [[0, -5]] },
  );
  await order(
    "parts",
    "tools",
    { ordered: -14, promised: -7 },
    [
      ["filter", 10, "stock"],
      ["bearing", 6, "stock", "9.50"],
    ],
    { po: "CMT-90114" },
  );
  await order(
    "ready",
    "water",
    { ordered: -3, promised: 2 },
    [
      ["sealkit", 5, "stock"],
      ["impeller", 2, "stock"],
    ],
    { po: "AVW-2101" },
  );
  await order(
    "big",
    "tools",
    { ordered: -1, promised: 32 },
    [["cp200", 12, "make"]],
    { po: "CMT-90170" },
  );
  await order(
    "draft",
    "dairy",
    { ordered: 0, promised: 40 },
    [["cp200", 4, "make"]],
    { confirm: false },
  );
  await order(
    "off",
    "cooling",
    { ordered: -18, promised: 10 },
    [["cp200", 1, "make"]],
    { cancel: "The customer waits for the new model." },
  );
}
