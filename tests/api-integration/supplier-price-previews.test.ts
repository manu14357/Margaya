import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "./helpers/database";
import { type Json, purchasingScene, tokenOf } from "./helpers/purchasing";

// What saving the prices of a supplier quote or an order would change in the
// supplier's price list, shown before it is saved, and the lead times that go
// with a quote's prices.

beforeEach(async () => {
  await resetTestDatabase();
});

async function quoted() {
  const s = await purchasingScene();
  const bolt = await s.item("L-BOLT");
  const alpha = await s.supplier("LAlpha");
  const rfq = await s.ok(s.owner, "POST", `${s.p}/rfqs`, {
    title: "Fasteners",
    lines: [{ itemId: bolt, quantities: ["100", "1000"] }],
    supplierIds: [alpha],
  });
  const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
    email: false,
  });
  const share = { "X-Share-Token": tokenOf(sent[0].url) };
  const page = await s.ok(
    null,
    "GET",
    "/public-supplier/quote",
    undefined,
    share,
  );
  await s.ok(
    null,
    "POST",
    "/public-supplier/quote",
    {
      name: "Sam Seller",
      currency: page.currency,
      lines: page.lines.map((line: Json) => ({
        lineId: line.id,
        noBid: false,
        prices: line.prices.map((price: Json, tier: number) => ({
          quantity: price.quantity,
          unitPrice: ["1.2", "0.9"][tier],
          leadTimeDays: 7,
        })),
      })),
    },
    share,
  );
  const compared = await s.ok(s.owner, "GET", `${s.p}/rfqs/${rfq.id}/compare`);
  const items = `${s.p}/suppliers/${alpha}/items`;
  return {
    ...s,
    bolt,
    alpha,
    items,
    prices: `${s.p}/quotes/${compared.quotes[0].id}/prices`,
  };
}

describe("price changes before they are saved", () => {
  it("shows a quote's new prices and lead time, then nothing once saved", async () => {
    const s = await quoted();
    const before = await s.ok(s.owner, "GET", s.prices);
    expect(before.changes).toHaveLength(2);
    expect(before.changes[0]).toMatchObject({
      itemId: s.bolt,
      minQuantity: "100",
      currentPrice: null,
      newPrice: "1.2",
      newLeadTimeDays: 7,
      newItem: true,
    });
    // Looking saves nothing.
    expect((await s.ok(s.owner, "GET", s.items)).items).toHaveLength(0);

    await s.ok(s.owner, "POST", s.prices, {});
    const [saved] = (await s.ok(s.owner, "GET", s.items)).items;
    expect(saved).toMatchObject({ leadTimeDays: 7 });
    expect((await s.ok(s.owner, "GET", s.prices)).changes).toEqual([]);
  });

  it("shows an order's changed price with the old one", async () => {
    const s = await quoted();
    await s.ok(s.owner, "POST", s.prices, {});
    const orders = `${s.p}/orders`;
    const { id } = await s.ok(s.owner, "POST", orders, {
      supplierId: s.alpha,
      lines: [{ itemId: s.bolt, quantity: "100", unitPrice: "1.5" }],
    });
    await s.request(s.owner, "POST", `${orders}/${id}/release`, {
      acknowledgedWarnings: ["item_draft", "price_missing"],
    });
    const { changes } = await s.ok(
      s.owner,
      "GET",
      `${orders}/${id}/save-prices`,
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      itemId: s.bolt,
      minQuantity: "100",
      currentPrice: "1.2",
      newPrice: "1.5",
      newItem: false,
    });
    await s.ok(s.owner, "POST", `${orders}/${id}/save-prices`, {});
    expect(
      (await s.ok(s.owner, "GET", `${orders}/${id}/save-prices`)).changes,
    ).toEqual([]);
    expect(
      (await s.request(s.viewer, "GET", `${orders}/${id}/save-prices`)).status,
    ).toBe(403);
    expect((await s.request(s.viewer, "GET", s.prices)).status).toBe(403);
    expect((await s.request(s.stranger, "GET", s.prices)).status).toBe(403);
  });
});
