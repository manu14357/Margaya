import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "./helpers/database";
import { purchasingScene } from "./helpers/purchasing";

// Shipping method, delivery terms and carrier: kept on the supplier, copied
// onto a new order, changeable on the order, and following a new supplier
// on a draft.

beforeEach(async () => {
  await resetTestDatabase();
});

describe("shipping terms", () => {
  it("copies the supplier's terms onto new orders", async () => {
    const s = await purchasingScene();
    const acme = await s.supplier("Acme");
    const other = await s.supplier("Other", {
      shippingMethod: "Air",
      incoterm: "DDP",
      carrier: "Fast Air",
    });
    const supplier = await s.ok(s.owner, "PATCH", `${s.p}/suppliers/${acme}`, {
      shippingMethod: " Road freight ",
      incoterm: "FCA",
      carrier: "North Haulage",
    });
    expect(supplier).toMatchObject({
      shippingMethod: "Road freight",
      incoterm: "FCA",
      carrier: "North Haulage",
    });
    expect(
      (
        await s.request(s.owner, "PATCH", `${s.p}/suppliers/${acme}`, {
          incoterm: "XYZ",
        })
      ).status,
    ).toBe(400);
    // A member without supplier rights can't change them.
    expect(
      (
        await s.request(s.viewer, "PATCH", `${s.p}/suppliers/${acme}`, {
          carrier: "Nope",
        })
      ).status,
    ).toBe(403);

    const created = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId: acme,
      lines: [],
    });
    let order = await s.ok(s.owner, "GET", `${s.p}/orders/${created.id}`);
    expect(order).toMatchObject({
      shippingMethod: "Road freight",
      incoterm: "FCA",
      carrier: "North Haulage",
    });

    order = await s.ok(s.owner, "PATCH", `${s.p}/orders/${created.id}`, {
      carrier: "South Haulage",
    });
    expect(order.carrier).toBe("South Haulage");

    // A new supplier on a draft brings its own terms.
    order = await s.ok(s.owner, "PATCH", `${s.p}/orders/${created.id}`, {
      supplierId: other,
    });
    expect(order).toMatchObject({
      shippingMethod: "Air",
      incoterm: "DDP",
      carrier: "Fast Air",
    });

    // Given terms win over the supplier's.
    const given = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId: acme,
      incoterm: "EXW",
      carrier: null,
      lines: [],
    });
    order = await s.ok(s.owner, "GET", `${s.p}/orders/${given.id}`);
    expect(order).toMatchObject({
      shippingMethod: "Road freight",
      incoterm: "EXW",
      carrier: null,
    });
  });
});
