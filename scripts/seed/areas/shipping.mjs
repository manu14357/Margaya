// The end of the customers' orders: what was shipped, invoiced and paid.

import { day } from "../lib/dates.mjs";
import { findStock } from "./production.mjs";

export const title = "Shipping and invoices";

export async function run(ctx) {
  const root = `/sales/${ctx.id}`;

  /** Ships lines [index, quantity] of an order out of what is in stock. */
  const ship = (key, lines, ago, tracking) =>
    ctx.scene(`ship.${key}.${tracking}`, async (s) => {
      const { id } = ctx.need(`so.${key}`);
      const full = await s.get("elena", `${root}/orders/${id}`);
      const rows = full.lines ?? full.order.lines;
      const out = [];
      for (const [index, quantity] of lines) {
        const row = rows[index];
        const place = await findStock(
          ctx,
          s,
          row.itemId ?? row.item.id,
          quantity,
        );
        if (!place)
          throw new Error(`not enough in stock for line ${index + 1}`);
        out.push({
          lineId: row.id,
          quantity: String(quantity),
          binId: place.binId,
          ...(place.lots ? { lots: place.lots } : {}),
        });
      }
      await s.post("elena", `${root}/orders/${id}/ship`, {
        siteId: ctx.need("sites").plant,
        postingDate: day(-ago),
        carrier: "Hollow Freight",
        trackingNumber: tracking,
        lines: out,
      });
    });
  await ship(
    "done",
    [
      [0, 4],
      [1, 10],
    ],
    0,
    "HF-55018",
  );
  await ship("parts", [[1, 6]], 5, "HF-54820");

  const invoice = (key, body, story) =>
    ctx.scene(`invoice.${key}`, async (s) => {
      const made = await s.post("omar", `${root}/invoices`, body());
      await story?.(s, made.id);
      return { id: made.id };
    });
  const customer = (key) => ctx.need(`customer.${key}`).id;
  const item = (key) => ctx.need(`item.${key}`).id;
  const dated = (s, id, ago, days = 30) =>
    s.patch("omar", `${root}/invoices/${id}`, {
      invoiceDate: day(-ago),
      dueDate: day(days - ago),
    });
  const send = (s, id) => s.post("omar", `${root}/invoices/${id}/send`);

  // The months before: paid, late, and one that was wrong.
  await invoice(
    "old1",
    () => ({
      customerId: customer("water"),
      currency: "EUR",
      lines: [{ itemId: item("cp200"), quantity: "6", unitPrice: "655.00" }],
    }),
    async (s, id) => {
      await dated(s, id, 82);
      await send(s, id);
      await s.post("omar", `${root}/invoices/${id}/pay`, {
        paidOn: day(-56),
        note: "Bank transfer",
      });
    },
  );
  await invoice(
    "old2",
    () => ({
      customerId: customer("tools"),
      currency: "EUR",
      lines: [
        { itemId: item("cp200"), quantity: "8", unitPrice: "640.00" },
        {
          description: "Start-up at your site",
          quantity: "1",
          unitPrice: "380.00",
        },
      ],
    }),
    async (s, id) => {
      await dated(s, id, 51, 45);
      await send(s, id);
      await s.post("omar", `${root}/invoices/${id}/pay`, { paidOn: day(-11) });
    },
  );
  await invoice(
    "late",
    () => ({
      customerId: customer("farms"),
      currency: "EUR",
      lines: [{ itemId: item("filter"), quantity: "12", unitPrice: "64.00" }],
    }),
    async (s, id) => {
      await dated(s, id, 78, 14);
      await send(s, id);
    },
  );
  await invoice(
    "late2",
    () => ({
      customerId: customer("brewery"),
      currency: "EUR",
      lines: [{ itemId: item("sealkit"), quantity: "20", unitPrice: "29.00" }],
    }),
    async (s, id) => {
      await dated(s, id, 41);
      await send(s, id);
    },
  );
  await invoice(
    "wrong",
    () => ({
      customerId: customer("dairy"),
      currency: "EUR",
      lines: [{ itemId: item("impeller"), quantity: "2", unitPrice: "78.00" }],
    }),
    async (s, id) => {
      await dated(s, id, 20, 14);
      await send(s, id);
      await s.post("omar", `${root}/invoices/${id}/void`, {
        reason: "Wrong price",
      });
    },
  );
  await invoice("draft", () => ({
    customerId: customer("dairy"),
    currency: "EUR",
    lines: [{ itemId: item("sealkit"), quantity: "4", unitPrice: "34.00" }],
  }));
  // From the orders above.
  await invoice("done", () => ({ orderId: ctx.need("so.done").id }), send);
  await invoice(
    "parts",
    () => ({ orderId: ctx.need("so.parts").id }),
    async (s, id) => {
      await dated(s, id, 5, 45);
      await send(s, id);
    },
  );

  await ctx.scene("costing.export", (s) =>
    s.post("elena", `/costing/workspace/${ctx.id}/exports`, {
      from: day(-60),
      to: day(-30),
      format: "summary",
    }),
  );

  await ctx.scene("sales.links", async (s) => {
    const links = {};
    for (const [key, body] of [
      [
        "order",
        {
          recordType: "sales_order",
          recordId: ctx.need("so.running").id,
          kind: "order_status",
          recipientName: "Tilda Moor",
        },
      ],
      [
        "portal",
        {
          recordType: "customer",
          recordId: customer("water"),
          kind: "portal",
          recipientName: "Clara Voss",
          showPrices: true,
        },
      ],
    ]) {
      const link = await s.try(`a ${key} link`, () =>
        s.post("elena", `/workspace/${ctx.id}/share-links`, {
          ...body,
          expiresInDays: 60,
        }),
      );
      links[key] = link?.url ?? null;
    }
    return links;
  });
}
