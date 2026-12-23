/**
 * Screenshots for the Inventory guides: the stock list, stock on an item's
 * page, the locations, a posted receipt, a kanban card, a running count and
 * the Scan page on a phone (apps/docs/core/manufacturing/inventory.mdx and
 * inventory-counts-and-scanning.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The places, items and documents are fictional.
 * ensureInventory() looks each one up before it creates it, so a run that
 * stopped half way can simply be repeated. No planning names a project, so
 * no reorder task is created.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";

const demo = await ensureInventory();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

export default [
  {
    name: "inventory/stock",
    url: (seed) => `${ws(seed)}/inventory?tab=stock`,
    ready: "Shipping carton 400 x 300",
    viewport: VIEWPORT,
  },
  {
    name: "inventory/item-stock",
    url: (seed) => `${ws(seed)}/items/item/${demo.carton}?view=stock`,
    ready: "Latest movements",
    viewport: VIEWPORT,
  },
  {
    name: "inventory/locations",
    url: (seed) => `${ws(seed)}/inventory?tab=locations`,
    ready: "Quarantine cage",
    viewport: VIEWPORT,
  },
  {
    name: "inventory/document",
    url: (seed) => `${ws(seed)}/inventory/documents/${demo.receipt}`,
    ready: "Harbour Packaging",
    viewport: VIEWPORT,
  },
  {
    name: "inventory/kanban-card",
    url: (seed) => `${ws(seed)}/inventory?tab=kanban&view=${demo.card}`,
    ready: "Ask for refill",
    viewport: VIEWPORT,
  },
  {
    name: "inventory/count",
    url: (seed) => `${ws(seed)}/inventory/counts/${demo.count}`,
    ready: "Finish counting",
    viewport: VIEWPORT,
  },
  {
    name: "inventory/scan",
    url: (seed) => `${ws(seed)}/inventory/scan?view=lookup`,
    ready: "Look up",
    prepare: async (page) => {
      await page.getByPlaceholder("Scan or type a code").fill("PK-A-02");
      await page.getByRole("button", { name: "Find", exact: true }).click();
      await page
        .getByText("Pallet wrap, clear")
        .first()
        .waitFor({ timeout: 30_000 });
    },
    viewport: PHONE,
  },
];

async function ensureInventory() {
  const press = await signIn(DEMO_USERS.press);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  const root = `/inventory/${id}`;
  // Inventory needs Items, so Items goes first.
  for (const app of ["items", "inventory"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }

  // The purchasing section uses the first site too, whichever runs first.
  const sites = await press.get(`/workspace/${id}/sites`);
  const site =
    sites[0] ??
    (await press.call("POST", `/workspace/${id}/sites`, {
      code: "LDS",
      name: "Leeds plant",
    }));

  // ----------------------------------------------------------- locations
  const location = async (code, name, extra = {}) => {
    const { locations } = await press.get(`${root}/locations`, {
      q: code,
      view: "all",
    });
    return (
      locations.find((entry) => entry.code === code) ??
      (await press.call("POST", `${root}/locations`, {
        siteId: site.id,
        code,
        name,
        ...extra,
      }))
    );
  };
  const receiving = await location("PK-IN", "Receiving area");
  const zone = await location("PK-A", "Packing store", {
    storageTypes: ["rack"],
  });
  const inZone = (code, name) =>
    location(code, name, { parentId: zone.id, storageTypes: ["rack"] });
  const shelf1 = await inZone("PK-A-01", "Shelf 1, cartons");
  const shelf2 = await inZone("PK-A-02", "Shelf 2, wrap and tape");
  const shelf3 = await inZone("PK-A-03", "Shelf 3, labels");
  const bench = await location("PK-B-01", "Packing bench 1");
  await location("PK-Q", "Quarantine cage", { nettable: false });
  await press.call("PATCH", `${root}/site-settings/${site.id}`, {
    receivingBinId: receiving.id,
  });

  // --------------------------------------------------------------- items
  const item = async (name) => {
    const { items } = await press.get(`/items/workspace/${id}`, {
      q: name,
      limit: 50,
    });
    return (
      items.find((entry) => entry.name === name) ??
      (await press.call("POST", `/items/workspace/${id}`, {
        name,
        kind: "consumable",
        supply: "buy",
        tracking: "quantity",
      }))
    );
  };
  const carton = await item("Shipping carton 400 x 300");
  const wrap = await item("Pallet wrap, clear");
  const tape = await item("Packing tape, 50 mm");
  const labels = await item("Thermal labels, 100 x 50");
  const corners = await item("Corner protectors");

  // ----------------------------------------------------------- documents
  // Found again by its reference; one left as a draft is posted now.
  const document = async (reference, body, lines) => {
    const { documents } = await press.get(`${root}/documents`, {
      q: reference,
    });
    const known =
      documents.find((entry) => entry.reference === reference) ??
      (await press.call("POST", `${root}/documents`, {
        ...body,
        siteId: site.id,
        reference,
        lines,
      }));
    if (known.status === "draft") {
      await press.call("POST", `${root}/documents/${known.id}/post`, {});
    }
    return known.id;
  };
  const into = (target, quantity, bin) => ({
    itemId: target.id,
    quantity,
    toBinId: bin.id,
  });
  const outOf = (target, quantity, bin) => ({
    itemId: target.id,
    quantity,
    fromBinId: bin.id,
  });
  await document("First stock take", { kind: "receipt", purpose: "other" }, [
    into(carton, "320", shelf1),
    into(wrap, "18", shelf2),
    into(tape, "96", shelf2),
    into(labels, "6", shelf3),
    into(corners, "240", shelf1),
  ]);
  const receipt = await document(
    "Delivery note 88214",
    {
      kind: "receipt",
      purpose: "supplier",
      partnerName: "Harbour Packaging",
      carrier: "Northline Freight",
    },
    [
      into(carton, "250", receiving),
      into(wrap, "12", receiving),
      into(corners, "100", receiving),
    ],
  );
  await document(
    "Pack order 1042",
    { kind: "shipment", purpose: "customer", partnerName: "Fenwick Tools" },
    [outOf(carton, "40", shelf1), outOf(corners, "80", shelf1)],
  );
  // The key makes a later run answer this same move instead of moving again.
  await press.call("POST", `${root}/moves`, {
    itemId: carton.id,
    siteId: site.id,
    fromBinId: receiving.id,
    toBinId: bench.id,
    quantity: "50",
    idempotencyKey: "docs-shots-inventory-move-1",
  });

  // ------------------------------------------------------------ planning
  const plan = (target, body) =>
    press.call(
      "PATCH",
      `${root}/stock/items/${target.id}/sites/${site.id}`,
      body,
    );
  await plan(carton, {
    minQuantity: "200",
    maxQuantity: "800",
    reorderQuantity: "250",
    leadTimeDays: 5,
    defaultBinId: shelf1.id,
  });
  // Six rolls are left, so this one shows as below its minimum.
  await plan(labels, { minQuantity: "10", reorderQuantity: "12" });

  const { cards } = await press.get(`${root}/kanban`, {
    itemId: carton.id,
    view: "all",
  });
  const card =
    cards[0] ??
    (await press.call("POST", `${root}/kanban`, {
      itemId: carton.id,
      siteId: site.id,
      binId: bench.id,
      fromBinId: shelf1.id,
      quantity: "50",
      action: "transfer",
    }));

  // --------------------------------------------------------------- count
  const name = "Packing store, monthly count";
  const { counts } = await press.get(`${root}/counts`, { q: name });
  const count =
    counts.find((entry) => entry.name === name) ??
    (await press.call("POST", `${root}/counts`, {
      name,
      siteId: site.id,
      scope: { binIds: [zone.id] },
      blind: true,
    }));
  if (count.status === "draft") {
    await press.call("POST", `${root}/counts/${count.id}/start`, {});
    for (const [target, bin, quantity] of [
      [carton, shelf1, "278"],
      [wrap, shelf2, "18"],
    ]) {
      await press.call("POST", `${root}/counts/${count.id}/entries`, {
        itemId: target.id,
        binId: bin.id,
        quantity,
      });
    }
  }
  return { carton: carton.id, receipt, card: card.id, count: count.id };
}
