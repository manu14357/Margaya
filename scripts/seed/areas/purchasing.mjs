// Buying: requests, quotes from suppliers, orders in every state, goods that
// came in, goods that went back, and the suppliers' bills.

import { day, workday } from "../lib/dates.mjs";

export const title = "Purchasing";

export async function run(ctx) {
  const buy = `/purchasing/${ctx.id}`;
  const fin = `/finance/workspace/${ctx.id}`;
  const item = (key) => ctx.need(`item.${key}`).id;
  const supplier = (key) => ctx.need(`supplier.${key}`).id;

  await ctx.scene("approval.policies", async (s) => {
    const root = `/workspace/${ctx.id}/approval-policies`;
    await s.post("elena", root, {
      recordType: "purchase_order",
      name: "Orders over 5,000 euros",
      minAmount: "5000",
      currency: "EUR",
      approverUserIds: ctx.uids("omar", "elena"),
      requiredCount: 1,
    });
    // The tasks to approve lie with the purchase requests.
    const { id } = await s.post("elena", `${buy}/requests/setup`);
    await s.patch("elena", `${buy}/settings`, { approvalProjectId: id });
  });

  await ctx.scene("buy.requests", async (s) => {
    const ids = [];
    for (const [who, body] of [
      [
        "maya",
        {
          title: "Second leak tester",
          description: "We need one more for the new pump.",
          neededBy: day(40),
        },
      ],
      [
        "amara",
        {
          title: "Safety shoes, size 38",
          description: "Two pairs.",
          neededBy: day(9),
        },
      ],
      [
        "grace",
        {
          title: "Crates for the spring",
          neededBy: day(18),
          supplierId: supplier("crates"),
          items: [{ itemId: item("crate"), quantity: "100" }],
        },
      ],
      [
        "viktor",
        {
          title: "Grease for the machines",
          neededBy: day(4),
          supplierId: supplier("coatings"),
          items: [{ itemId: item("grease"), quantity: "15" }],
        },
      ],
    ]) {
      const made = await s.try(`the request ${body.title}`, () =>
        s.post(
          who === "amara" || who === "grace" || who === "viktor"
            ? "ines"
            : "elena",
          `${buy}/requests`,
          body,
        ),
      );
      if (made) ids.push(made.taskId ?? made.id);
    }
    return ids;
  });

  /**
   * An order: lines are [item, quantity, price]. `steps` says how far it got.
   * Receipts are [days ago, share of the quantity, lots by item].
   */
  const order = (key, from, dates, lines, steps = {}) =>
    ctx.scene(`po.${key}`, async (s) => {
      const root = `${buy}/orders`;
      const made = await s.post("ines", root, {
        supplierId: supplier(from),
        contactId: ctx.need(`supplier.${from}`).contactId,
        currency: "EUR",
        orderDate: day(dates.ordered),
        requiredDate: workday(dates.required),
        shipToSiteId: ctx.need("sites").plant,
        paymentTerms: "30 days",
        incoterm: "DAP",
        internalNotes: steps.note ?? null,
        shippingCost: steps.shipping ?? "0",
        lines: lines.map(([what, quantity, unitPrice]) =>
          typeof what === "string" && what.startsWith("text:")
            ? {
                kind: "service",
                description: what.slice(5),
                quantity: String(quantity),
                unitPrice,
              }
            : { itemId: item(what), quantity: String(quantity), unitPrice },
        ),
      });
      const result = { id: made.id, number: made.number };
      if (steps.release === false) return result;
      await s.post("ines", `${root}/${made.id}/release`);
      if (steps.waiting) return result;
      if (steps.approve) {
        result.approve = true;
        return result;
      }
      if (steps.confirm !== undefined) {
        await s.post("ines", `${root}/${made.id}/confirm`, {
          name: "By phone",
          promisedDate: workday(steps.confirm),
        });
      }
      const full = await s.get("ines", `${root}/${made.id}`);
      const rows = full.lines.filter((line) => line.kind !== "service");
      result.lines = rows.map((line) => line.id);
      result.receipts = [];
      for (const [ago, share, lots = {}] of steps.receive ?? []) {
        const receipt = await s.post("grace", `${root}/${made.id}/receive`, {
          siteId: ctx.need("sites").plant,
          postingDate: day(-ago),
          reference: `DN-${4000 + ago * 7}`,
          carrier: "Hollow Freight",
          lines: rows
            .map((line, index) => ({ line, spec: lines[index] }))
            .filter(
              ({ spec }) =>
                (share[spec[0]] ?? (typeof share === "number" ? share : 0)) > 0,
            )
            .map(({ line, spec }) => {
              const quantity = String(
                spec[1] * (typeof share === "number" ? share : share[spec[0]]),
              );
              const lot = lots[spec[0]];
              return {
                lineId: line.id,
                quantity,
                ...(lot
                  ? {
                      lots: Array.isArray(lot)
                        ? lot.map((number) => ({ number, quantity: "1" }))
                        : [
                            {
                              number: lot,
                              quantity,
                              supplierLot: lot,
                              ...(steps.expires
                                ? { expiresOn: day(steps.expires) }
                                : {}),
                            },
                          ],
                    }
                  : {}),
              };
            }),
        });
        result.receipts.push(
          receipt.id ?? receipt.documentId ?? receipt.document?.id ?? null,
        );
      }
      if (steps.close)
        await s.post("ines", `${root}/${made.id}/close`, {
          reason: "All here",
        });
      if (steps.cancel)
        await s.post("ines", `${root}/${made.id}/cancel`, {
          reason: steps.cancel,
        });
      return result;
    });

  // Finished ones from the past months, so spend and delivery times show.
  await order(
    "bolts1",
    "fasteners",
    { ordered: -88, required: -84 },
    [
      ["bolt", 5000, "0.08"],
      ["bearing", 100, "3.90"],
    ],
    { receive: [[84, 1]] },
  );
  await order(
    "motors1",
    "motors",
    { ordered: -74, required: -58 },
    [["motor", 20, "112.00"]],
    { confirm: -57, receive: [[55, 1, { motor: "BM-12101" }]] },
  );
  await order(
    "cast1",
    "foundry",
    { ordered: -66, required: -36 },
    [["casting", 50, "38.50"]],
    { confirm: -35, receive: [[31, 1, { casting: "IV-3388" }]] },
  );
  await order(
    "bars1",
    "metal",
    { ordered: -48, required: -40 },
    [
      ["steel", 100, "8.90"],
      ["alu", 200, "6.40"],
    ],
    { receive: [[41, 1, { steel: "MM-7850", alu: "MM-7851" }]] },
  );
  await order(
    "paint1",
    "coatings",
    { ordered: -34, required: -27 },
    [
      ["paint", 10, "18.00"],
      ["oil", 40, "4.10"],
    ],
    { receive: [[26, 1, { paint: "LC-2355" }]], expires: 150 },
  );
  await order(
    "seals1",
    "seals",
    { ordered: -25, required: -14 },
    [
      ["seal", 50, "14.20"],
      ["oring", 500, "0.42"],
    ],
    {
      confirm: -13,
      receive: [[12, 1, { seal: "SW-0966", oring: "SW-O-590" }]],
    },
  );

  // Now: late, partly here, on its way, waiting, being written, cancelled.
  await order(
    "late",
    "foundry",
    { ordered: -39, required: -6 },
    [["casting", 40, "38.50"]],
    { confirm: -2, note: "Petra promised a new date for Friday." },
  );
  await order(
    "partly",
    "fasteners",
    { ordered: -12, required: -3 },
    [
      ["bearing", 200, "3.90"],
      ["cutter", 10, "25.00"],
      ["wrench", 1, "145.00"],
    ],
    { receive: [[4, { bearing: 0.5, cutter: 1 }]] },
  );
  await order(
    "onway",
    "motors",
    { ordered: -9, required: 6 },
    [["motor", 40, "112.00"]],
    { confirm: 5, shipping: "60.00" },
  );
  await order(
    "frames",
    "metal",
    { ordered: -4, required: 17 },
    [
      ["frame", 10, "96.00"],
      ["steel", 50, "9.80"],
    ],
    {},
  );
  await order(
    "plating",
    "plating",
    { ordered: -2, required: 4 },
    [["text:Zinc plating, 120 brackets", 120, "2.40"]],
    { shipping: "15.00" },
  );
  await order(
    "big",
    "motors",
    { ordered: 0, required: 30 },
    [["motor", 100, "104.50"]],
    { waiting: true, note: "For the CP-300 pilot and the spring." },
  );
  await order(
    "draft",
    "coatings",
    { ordered: 0, required: 12 },
    [
      ["paint", 25, "16.20"],
      ["grease", 15, "12.00"],
    ],
    { release: false },
  );
  await order(
    "control",
    "controls",
    { ordered: -20, required: 15 },
    [["control", 6, "240.00"]],
    { confirm: 14 },
  );
  await order(
    "off",
    "crates",
    { ordered: -50, required: -30 },
    [["text:Used steel plates", 1, "480.00"]],
    { cancel: "The supplier could not deliver." },
  );

  await ctx.scene("rfq.crates", async (s) => {
    const rfq = await s.post("ines", `${buy}/rfqs`, {
      title: "Crates and name plates for the year",
      dueDate: day(6),
      requiredDate: day(35),
      supplierNotes: "Please quote for delivery to Mill Road.",
      lines: [
        { itemId: item("crate"), quantities: ["100", "300"] },
        { itemId: item("label"), quantities: ["1000"] },
      ],
      supplierIds: [
        supplier("crates"),
        supplier("metal"),
        supplier("fasteners"),
      ],
    });
    const { sent } = await s.post("ines", `${buy}/rfqs/${rfq.id}/send`, {
      email: false,
    });
    // Two of three suppliers answered on their own page.
    for (const [index, answers] of [
      [["9.90", "9.10"], ["0.33"]],
      [["10.40", "8.95"], null],
    ].entries()) {
      const link = sent[index];
      if (link?.url) {
        await s.try("a supplier's answer", () =>
          answerQuote(ctx, s, link.url, answers),
        );
      }
    }
    return { id: rfq.id };
  });
  await ctx.scene("rfq.tool", async (s) => {
    const rfq = await s.post("ines", `${buy}/rfqs`, {
      title: "Casting tool for the CP-300",
      requiredDate: day(60),
      internalNotes: "Ask for the delivery time of the first ten castings.",
      lines: [{ description: "Casting tool, two halves", quantities: ["1"] }],
      supplierIds: [supplier("foundry")],
    });
    return { id: rfq.id };
  });
  await ctx.scene("supplier.quote", async (s) => {
    const quote = await s.post("ines", `${buy}/quotes`, {
      supplierId: supplier("coatings"),
      supplierReference: "LC-Q-118",
      validUntil: day(20),
      lines: [
        {
          itemId: item("paint"),
          prices: [
            { quantity: "25", unitPrice: "15.90", leadTimeDays: 6 },
            { quantity: "100", unitPrice: "14.40", leadTimeDays: 12 },
          ],
        },
      ],
    });
    return { id: quote.id };
  });

  await ctx.scene("buy.return", async (s) => {
    const seals = ctx.need("po.seals1");
    const receipt = await s.get(
      "ines",
      `/inventory/${ctx.id}/documents/${seals.receipts[0]}`,
    );
    const line = (receipt.lines ?? receipt.document.lines).find(
      (row) => (row.itemId ?? row.item?.id) === item("oring"),
    );
    const back = await s.post("ines", `${buy}/returns`, {
      purchaseOrderId: seals.id,
      siteId: ctx.need("sites").plant,
      reason: "Wrong size in one bag",
      supplierRma: "SW-R-41",
      lines: [
        {
          receiptLineId: line.id,
          quantity: "100",
          reason: "50 mm instead of 60 mm",
        },
      ],
    });
    await s.try("send the goods back", () =>
      s.post("daniel", `${buy}/returns/${back.id}/ship`),
    );
    await s.post("ines", `${buy}/returns`, {
      supplierId: supplier("fasteners"),
      siteId: ctx.need("sites").plant,
      reason: "Cutters are too short",
      lines: [
        {
          itemId: item("cutter"),
          quantity: "2",
          binId: ctx.need("bins").a1,
          reason: "Too short",
        },
      ],
    });
    return { id: back.id };
  });

  // Bills: paid, approved, one that does not match, one new.
  const bill = (key, po, reference, ago, steps = {}) =>
    ctx.scene(`bill.${key}`, async (s) => {
      const made = await s.post("omar", `${fin}/bills`, {
        supplierId: supplier(steps.from),
        supplierReference: reference,
        billDate: day(-ago),
        dueDate: day(30 - ago),
        orderIds: [ctx.need(`po.${po}`).id],
        fromReceipts: true,
      });
      const id = (made.bill ?? made).id;
      if (steps.price) {
        // Billed a little above the order: this is what the variance shows.
        const full = await s.get("omar", `${fin}/bills/${id}`);
        const line = (full.lines ?? full.bill.lines)[0];
        await s.patch("omar", `${fin}/bills/${id}/lines/${line.id}`, {
          unitPrice: steps.price,
        });
      }
      if (steps.extra) {
        await s.post("omar", `${fin}/bills/${id}/lines`, {
          lines: [
            {
              description: steps.extra[0],
              quantity: "1",
              unitPrice: steps.extra[1],
            },
          ],
        });
      }
      if (steps.match === false) return { id };
      await s.post("omar", `${fin}/bills/${id}/match`);
      if (steps.approve === false) return { id };
      await s.post(
        "elena",
        `${fin}/bills/${id}/approve`,
        steps.extra || steps.price
          ? { overrideReason: "Agreed on the phone." }
          : {},
      );
      if (steps.paid !== undefined) {
        await s.post("omar", `${fin}/bills/${id}/paid`, {
          paidOn: day(-steps.paid),
        });
      }
      return { id };
    });
  await bill("motors", "motors1", "BR-55120", 52, { from: "motors", paid: 24 });
  await bill("bolts", "bolts1", "NF-9001", 80, { from: "fasteners", paid: 55 });
  await bill("cast", "cast1", "IV-2291", 29, {
    from: "foundry",
    extra: ["Express freight", "85.00"],
    paid: 2,
  });
  await bill("bars", "bars1", "MM-3307", 39, { from: "metal" });
  await bill("paint", "paint1", "LC-7718", 24, {
    from: "coatings",
    extra: ["Hazard surcharge", "42.00"],
    approve: false,
  });
  await bill("bearings", "partly", "NF-9077", 3, {
    from: "fasteners",
    price: "4.05",
  });
  await bill("seals", "seals1", "SW-1190", 10, { from: "seals", match: false });
}

/** Fills in a supplier's quote page the way the supplier would. */
async function answerQuote(ctx, s, url, prices) {
  const token = new URL(url).pathname.split("/").pop();
  const headers = { "X-Share-Token": token };
  const visitor = ctx.publicSession();
  const quote = await visitor.call("GET", "/public-supplier/quote", undefined, {
    headers,
  });
  const lines = quote.lines.map((line, index) => ({
    lineId: line.id,
    noBid: !prices[index],
    prices: line.prices.map(({ quantity }, at) => ({
      quantity,
      unitPrice: prices[index]?.[at] ?? null,
      leadTimeDays: prices[index] ? 10 + at * 4 : null,
    })),
  }));
  await s.write(
    visitor,
    "POST",
    "/public-supplier/quote",
    {
      name: "Sales desk",
      currency: quote.currency,
      validUntil: day(45),
      shippingCost: "25.00",
      lines,
    },
    { headers },
  );
}
