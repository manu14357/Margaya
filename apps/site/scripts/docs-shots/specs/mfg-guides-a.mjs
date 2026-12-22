/**
 * Screenshots for the manufacturing guides that follow an order or a plan:
 * Make to order, Make to stock, Buy and pay, Configure to order and Outside
 * processing (apps/docs/core/manufacturing/guides/make-to-order.mdx,
 * make-to-stock.mdx, buy-and-pay.mdx, configure-or-engineer-to-order.mdx and
 * outside-processing.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The orders, items, bills and suppliers are
 * fictional. It builds on the Production, Sales and Purchasing demo data
 * (their spec files seed it when imported) and only adds records of its own,
 * each looked up first, so a run that stopped half way can be repeated.
 * Planning runs again on every run.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";
import "./production.mjs";
import "./purchasing.mjs";
import "./sales.mjs";

const day = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const demo = await ensureGuides();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const TALL = { width: 1440, height: 1100 };
const TABLET = { width: 1024, height: 1180 };

export default [
  // ------------------------------------------------------------ make to order
  {
    name: "guides/make-to-order-make-or-buy",
    url: (seed) => `${ws(seed)}/sales/orders/${demo.makeOrder}`,
    ready: "LP-7724",
    prepare: async (page) => {
      await page
        .getByRole("button", { name: "Actions for Guide roller, coated" })
        .first()
        .click();
      await page.getByRole("menuitem", { name: "Make or buy" }).click();
      await page.getByRole("dialog").waitFor({ state: "visible" });
    },
    keepPointer: true,
    viewport: VIEWPORT,
  },
  {
    name: "guides/make-to-order-order",
    url: (seed) => `${ws(seed)}/sales/orders/${demo.linkedOrder}`,
    ready: "LP-7735",
    viewport: VIEWPORT,
  },

  // ------------------------------------------------------------ make to stock
  {
    name: "guides/make-to-stock-worklist",
    url: (seed) => `${ws(seed)}/planning?tab=worklist`,
    ready: "Guide roller, coated",
    viewport: VIEWPORT,
  },
  {
    name: "guides/make-to-stock-grids",
    url: (seed) => `${ws(seed)}/planning?tab=grids&sort=attention`,
    ready: "Guide roller, coated",
    viewport: VIEWPORT,
    clip: { x: 0, y: 0, width: 1440, height: 560 },
  },

  // -------------------------------------------------------------- buy and pay
  {
    name: "guides/buy-and-pay-mismatch",
    url: (seed) => `${ws(seed)}/purchasing/bills/${demo.mismatchBill}`,
    ready: "MTT-30418",
    viewport: VIEWPORT,
  },
  {
    name: "guides/buy-and-pay-tie-out",
    url: (seed) => `${ws(seed)}/purchasing?tab=bills&view=tie-out`,
    ready: "Bills ahead",
    viewport: VIEWPORT,
  },

  // --------------------------------------------------------------- configure
  {
    name: "guides/configure-test",
    url: (seed) => `${ws(seed)}/items/item/${demo.panel}?view=configure`,
    ready: "Panel width",
    prepare: async (page) => {
      // The whole Test section at the bottom, the rules above it.
      await page.locator("#configurator-test").waitFor();
      await page.evaluate(() =>
        document
          .getElementById("configurator-test")
          ?.closest("section")
          ?.scrollIntoView({ block: "end" }),
      );
      await page.waitForTimeout(1_500);
    },
    viewport: TALL,
  },
  {
    name: "guides/configure-quote",
    url: (seed) => `${ws(seed)}/sales/quotes/${demo.configuredQuote}`,
    ready: "HVF-RFQ-2231",
    viewport: TALL,
  },

  // ------------------------------------------------------- outside processing
  {
    name: "guides/outside-processing-card",
    url: (seed) =>
      `${ws(seed)}/production/floor/operations/${demo.outsideOperation}`,
    ready: "Zinc plate",
    viewport: TABLET,
  },
  {
    name: "guides/outside-processing-flow",
    url: (seed) => `${ws(seed)}/production/orders/${demo.outOrder}?view=flow`,
    ready: "Zinc plate",
    viewport: VIEWPORT,
  },
];

async function ensureGuides() {
  const press = await signIn(DEMO_USERS.press);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of [
    "items",
    "inventory",
    "maintenance",
    "production",
    "purchasing",
    "sales",
    "planning",
  ]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }

  /** Sends it, and once more with the warnings it answers with. */
  const go = async (method, path, body = {}, client = press) => {
    try {
      return await client.call(method, path, body);
    } catch (error) {
      const codes = [...String(error.message).matchAll(/"code":"([a-z_]+)"/g)]
        .map((match) => match[1])
        .filter((code) => code !== "warnings");
      if (codes.length === 0) throw error;
      return client.call(method, path, {
        ...body,
        acknowledgedWarnings: [...new Set(codes)],
      });
    }
  };
  const post = (path, body) => go("POST", path, body);
  // The press account keeps a timer running on the coating line, so the
  // earlier floor work here is Jonas's (Priya's week is handed in).
  const jonas = await signIn(DEMO_USERS.jonas);
  const list = (answer) =>
    Array.isArray(answer)
      ? answer
      : (Object.values(answer).find(Array.isArray) ?? []);

  const [site] = await press.get(`/workspace/${id}/sites`);
  const units = list(await press.get(`/workspace/${id}/units`));
  const unit = (code) => units.find((entry) => entry.code === code)?.id;

  const item = async (name, body) => {
    const { items } = await press.get(`/items/workspace/${id}`, {
      q: name,
      limit: 50,
    });
    return (
      items.find((entry) => entry.name === name) ??
      (await press.call("POST", `/items/workspace/${id}`, {
        name,
        kind: "part",
        supply: "buy",
        tracking: "quantity",
        ...body,
      }))
    );
  };
  const centers = list(
    await press.get(`/maintenance/workspace/${id}/work-centers`),
  );
  const center = (name) => {
    const found = centers.find((entry) => entry.name === name);
    if (!found)
      throw new Error(`No work center "${name}"; seed production first`);
    return found;
  };
  /** Gives an item an active method once. */
  const method = async (owner, lines, operations) => {
    const methods = list(await press.get(`/items/item/${owner.id}/methods`));
    if (methods.length > 0) return;
    const created = await press.call(
      "POST",
      `/items/item/${owner.id}/methods`,
      {},
    );
    const methodId = created.id ?? created.method.id;
    for (const [component, quantity] of lines) {
      await press.call("POST", `/items/method/${methodId}/lines`, {
        componentItemId: component.id,
        quantity,
      });
    }
    for (const operation of operations) {
      await press.call(
        "POST",
        `/items/method/${methodId}/operations`,
        operation,
      );
    }
    await press.call("POST", `/items/method/${methodId}/activate`, {});
  };

  // ----------------------------------------------------------- make to order
  const sales = `/sales/${id}`;
  const customer = async (name) => {
    const { customers } = await press.get(`/customers/${id}/customers`, {
      q: name,
    });
    const found = customers.find((entry) => entry.name === name);
    if (!found) throw new Error(`No customer "${name}"; seed sales first`);
    return found;
  };
  const lindqvist = await customer("Lindqvist Packaging");
  const harrow = await customer("Harrow Valley Foods");
  const roller = await item("Guide roller, coated");
  const conveyorRoller = await item("Conveyor roller, 50 mm");

  const salesOrder = async (customerPo, body) => {
    const { orders } = await press.get(`${sales}/orders`, { q: customerPo });
    const there = orders.find((entry) => entry.customerPo === customerPo);
    if (there) return press.get(`${sales}/orders/${there.id}`);
    const made = await post(`${sales}/orders`, {
      customerPo,
      siteId: site.id,
      idempotencyKey: `docs-shots-${customerPo}`,
      ...body,
    });
    const url = `${sales}/orders/${made.id}/confirm`;
    const { problems } = await press.get(url);
    await press.call("POST", url, {
      acknowledgedWarnings: problems
        .filter((problem) => problem.severity !== "block")
        .map((problem) => problem.code),
    });
    return press.get(`${sales}/orders/${made.id}`);
  };
  const makeOrder = await salesOrder("LP-7724", {
    customerId: lindqvist.id,
    promisedDate: day(18),
    lines: [
      {
        kind: "item",
        itemId: roller.id,
        quantity: "60",
        unitPrice: "64.50",
        fulfilment: "make",
      },
    ],
  });
  const linkedOrder = await salesOrder("LP-7735", {
    customerId: lindqvist.id,
    promisedDate: day(9),
    lines: [
      {
        kind: "item",
        itemId: roller.id,
        quantity: "40",
        unitPrice: "64.50",
        fulfilment: "make",
      },
      {
        kind: "item",
        itemId: conveyorRoller.id,
        quantity: "100",
        fulfilment: "stock",
      },
    ],
  });
  const [madeLine, stockLine] = linkedOrder.lines;
  if (!madeLine.work?.some((work) => work.workOrder && !work.cancelled)) {
    await post(`${sales}/orders/${linkedOrder.id}/lines/${madeLine.id}/make`, {
      as: "work_order",
      dueDate: day(7),
      idempotencyKey: `docs-shots-make-${linkedOrder.id}`,
    });
  }
  if (Number(stockLine.shippedQuantity) === 0) {
    await post(`${sales}/orders/${linkedOrder.id}/ship`, {
      siteId: site.id,
      carrier: "Northline Freight",
      trackingNumber: "NF-205310",
      lines: [{ lineId: stockLine.id, quantity: "60" }],
      idempotencyKey: `docs-shots-ship-${linkedOrder.id}`,
    });
  }

  // ------------------------------------------------------------- buy and pay
  const purchasing = `/purchasing/${id}`;
  const supplier = async (name, fields) => {
    const { suppliers } = await press.get(`${purchasing}/suppliers`, {
      q: name,
    });
    const found = suppliers.find((entry) => entry.name === name);
    if (found) return found;
    if (!fields)
      throw new Error(`No supplier "${name}"; seed purchasing first`);
    const { contact, ...rest } = fields;
    const made = await press.call("POST", `${purchasing}/suppliers`, {
      name,
      currency: "USD",
      ...rest,
    });
    await press.call("POST", `${purchasing}/suppliers/${made.id}/contacts`, {
      ...contact,
      email: rest.email,
      isDefault: true,
    });
    return made;
  };
  const moorfield = await supplier("Moorfield Trade Tools");
  const calder = await supplier("Calder Workshop Goods");
  const inserts = await item("Carbide insert CNMG 12");

  const purchaseOrder = async (from, reference, fields, lines) => {
    const { orders } = await press.get(`${purchasing}/orders`, {
      supplierId: from.id,
      limit: 50,
    });
    for (const entry of orders) {
      const full = await press.get(`${purchasing}/orders/${entry.id}`);
      if (full.supplierReference === reference) return full;
    }
    const made = await press.call("POST", `${purchasing}/orders`, {
      supplierId: from.id,
      shipToSiteId: site.id,
      supplierReference: reference,
      ...fields,
      lines: lines.map(([part, quantity, unitPrice]) => ({
        itemId: part.id,
        quantity,
        unitPrice,
      })),
    });
    const url = `${purchasing}/orders/${made.id}/release`;
    const { problems } = await press.get(url);
    await press.call("POST", url, {
      acknowledgedWarnings: problems
        .filter((problem) => problem.severity !== "block")
        .map((problem) => problem.code),
    });
    return press.get(`${purchasing}/orders/${made.id}`);
  };
  const received = await purchaseOrder(
    moorfield,
    "MTT-SO-5521",
    { orderDate: day(-16), requiredDate: day(-6) },
    [[inserts, "60", "7.40"]],
  );
  if (received.status !== "received") {
    await press.call("POST", `${purchasing}/orders/${received.id}/receive`, {
      siteId: site.id,
      lines: received.lines.map((line) => ({
        lineId: line.id,
        quantity: line.quantity,
      })),
    });
  }
  const ahead = await purchaseOrder(
    calder,
    "CW-SO-88120",
    { orderDate: day(-5), requiredDate: day(6) },
    [[inserts, "40", "7.10"]],
  );

  const bills = `/finance/workspace/${id}/bills`;
  const bill = async (from, reference, body) => {
    const { bills: found } = await press.get(bills, {
      supplierId: from.id,
      q: reference,
    });
    const there = found.find((entry) => entry.supplierReference === reference);
    if (there) return there;
    const made = await press.call("POST", bills, {
      supplierId: from.id,
      supplierReference: reference,
      billDate: day(-2),
      dueDate: day(28),
      ...body,
    });
    return made.bill ?? made;
  };
  const mismatch = await bill(moorfield, "MTT-30418", {
    orderIds: [received.id],
  });
  const full = await press.get(`${bills}/${mismatch.id}`);
  if (full.status === "draft") {
    const [first] = full.lines;
    if (first && Number(first.unitPrice) !== 7.95) {
      await press.call("PATCH", `${bills}/${mismatch.id}/lines/${first.id}`, {
        unitPrice: "7.95",
      });
    }
    await post(`${bills}/${mismatch.id}/match`, {});
  }
  const early = await bill(calder, "CW-INV-71204", {
    orderIds: [ahead.id],
    fromReceipts: false,
    lines: ahead.lines.map((line) => ({
      orderLineId: line.id,
      quantity: line.quantity,
    })),
  });
  if ((await press.get(`${bills}/${early.id}`)).status === "draft") {
    await post(`${bills}/${early.id}/match`, {});
  }

  // --------------------------------------------------------------- configure
  const saw = center("Tube saw");
  const coating = center("Coating line 1");
  const bench = center("Finishing bench");
  const panel = await item("Machine guard panel", {
    supply: "make",
    tracking: "none",
    description: "Hinged guard for conveyor sections, built to size.",
  });
  const sheet = await item("Steel sheet, 1.5 mm", {
    kind: "material",
    ...(unit("m2") ? { unitId: unit("m2") } : {}),
  });
  const hinges = await item("Hinge set, guard door");
  const mesh = await item("Wire mesh window");
  await method(
    panel,
    [
      [sheet, "1"],
      [hinges, "1"],
      [mesh, "1"],
    ],
    [
      {
        name: "Cut the sheet",
        workCenterId: saw.id,
        setupMinutes: "15",
        runMinutes: "6",
      },
      {
        name: "Powder coat",
        workCenterId: coating.id,
        setupMinutes: "20",
        runMinutes: "5",
      },
      {
        name: "Fit hinges and mesh",
        type: "assembly",
        workCenterId: bench.id,
        runMinutes: "12",
      },
    ],
  );
  const family = `/configurator/item/${panel.id}`;
  const known = await press.get(family);
  if (!known.configurable) await press.call("POST", family, {});
  if (known.parameters.length === 0) {
    for (const question of [
      {
        key: "width_mm",
        label: "Panel width",
        type: "number",
        unit: "mm",
        min: "400",
        max: "1600",
        defaultValue: "1200",
        required: true,
      },
      {
        key: "height_mm",
        label: "Panel height",
        type: "number",
        unit: "mm",
        min: "400",
        max: "2000",
        defaultValue: "900",
        required: true,
      },
      {
        key: "finish",
        label: "Finish",
        type: "choice",
        options: ["Machine grey", "Safety yellow"],
        defaultValue: "Safety yellow",
      },
      {
        key: "mesh",
        label: "Mesh window",
        type: "boolean",
        defaultValue: "true",
      },
    ]) {
      await press.call("PUT", `${family}/parameters`, question);
    }
  }
  if (known.rules.length === 0) {
    for (const rule of [
      {
        kind: "line",
        label: "Sheet by size",
        componentItemId: sheet.id,
        expressions: { quantity: "round(width_mm * height_mm / 10000) / 100" },
      },
      {
        kind: "line",
        label: "Mesh only when asked",
        componentItemId: mesh.id,
        expressions: { quantity: "if(mesh, 1, 0)" },
      },
      {
        kind: "operation",
        label: "Coating time by area",
        operationName: "Powder coat",
        expressions: { run: "round(width_mm * height_mm / 20000) / 10" },
      },
      {
        kind: "price",
        label: "Safety yellow",
        expressions: { when: 'finish = "Safety yellow"', amount: "12" },
      },
      {
        kind: "price",
        label: "Mesh window",
        expressions: { when: "mesh", amount: "18" },
      },
      {
        kind: "price",
        label: "Wide panel",
        expressions: { when: "width_mm > 1000", amount: "25" },
      },
    ]) {
      await press.call("PUT", `${family}/rules`, rule);
    }
  }
  await press.call("PUT", `/customers/${id}/item-prices/${panel.id}`, {
    currency: "USD",
    breaks: [
      { minQuantity: "1", unitPrice: "240.00" },
      { minQuantity: "10", unitPrice: "225.00" },
    ],
  });
  const QUOTE = "HVF-RFQ-2231";
  const { quotes } = await press.get(`${sales}/quotes`, { q: QUOTE });
  let quote = quotes.find((entry) => entry.reference === QUOTE);
  if (!quote) {
    quote = await post(`${sales}/quotes`, {
      customerId: harrow.id,
      reference: QUOTE,
      customerNotes: "Guards for the two new conveyor sections on line 2.",
      lines: [
        { kind: "item", itemId: panel.id, breaks: [{ quantity: "6" }] },
        { kind: "item", itemId: panel.id, breaks: [{ quantity: "2" }] },
        {
          kind: "item",
          itemId: conveyorRoller.id,
          breaks: [{ quantity: "20", leadTimeDays: 5 }],
        },
      ],
    });
    const { lines } = await press.get(`${sales}/quotes/${quote.id}`);
    const at = (line) =>
      `/configurator/${id}/quotes/${quote.id}/lines/${line.id}/configuration`;
    await post(at(lines[0]), {
      answers: {
        width_mm: 1200,
        height_mm: 900,
        finish: "Safety yellow",
        mesh: true,
      },
    });
    await post(at(lines[1]), {
      answers: {
        width_mm: 800,
        height_mm: 900,
        finish: "Machine grey",
        mesh: false,
      },
    });
  }

  // ------------------------------------------------------ outside processing
  const plating = await supplier("Aire Valley Plating", {
    email: "orders@airevalleyplating.example.com",
    paymentTerms: "30 days net",
    leadTimeDays: 5,
    contact: { name: "Callum Reid", role: "Planning" },
  });
  const processes = list(
    await press.get(`/maintenance/workspace/${id}/processes`),
  );
  const zinc =
    processes.find((entry) => entry.name === "Zinc plating") ??
    (await press.call("POST", `/maintenance/workspace/${id}/processes`, {
      name: "Zinc plating",
      type: "outside",
    }));
  await press.call(
    "PUT",
    `${purchasing}/suppliers/${plating.id}/processes/${zinc.id}`,
    { unitPrice: "1.40", minimumPrice: "45.00", leadDays: 5 },
  );
  const shaft = await item("Drive shaft, 20 mm, zinc plated", {
    supply: "make",
    tracking: "none",
  });
  const bar = await item("Steel bar, 20 mm", { kind: "material" });
  await method(
    shaft,
    [[bar, "0.35"]],
    [
      {
        name: "Cut and turn",
        workCenterId: saw.id,
        setupMinutes: "15",
        runMinutes: "3",
      },
      { name: "Zinc plate", processId: zinc.id },
      {
        name: "Final check",
        type: "inspection",
        workCenterId: bench.id,
        runMinutes: "1",
      },
    ],
  );

  const production = `/production/${id}`;
  const workOrder = async (reference, body) => {
    const { orders } = await press.get(`${production}/orders`, {
      q: reference,
    });
    const there = orders.find((entry) => entry.reference === reference);
    const ref =
      there ??
      (await press.call("POST", `${production}/orders`, {
        itemId: shaft.id,
        siteId: site.id,
        reference,
        idempotencyKey: `docs-shots-${reference.replaceAll(" ", "-")}`,
        ...body,
      }));
    let order = await press.get(`${production}/orders/${ref.id}`);
    if (order.status === "draft") {
      await post(`${production}/orders/${order.id}/release`);
      order = await press.get(`${production}/orders/${ref.id}`);
    }
    const [first] = order.operations;
    if (first.status !== "done") {
      const at = `${production}/floor/operations/${first.id}`;
      const ago = (hours) => ({
        occurredAt: new Date(Date.now() - hours * 3_600_000).toISOString(),
      });
      await go("POST", `${at}/start`, { kind: "labour", ...ago(5) }, jonas);
      await go(
        "POST",
        `${at}/finish`,
        { good: order.quantity, ...ago(2) },
        jonas,
      );
      order = await press.get(`${production}/orders/${ref.id}`);
    }
    return order;
  };
  const waiting = await workOrder("Job 4431", {
    quantity: "50",
    startDate: day(-2),
    dueDate: day(8),
    customerName: "Northline Conveyors",
  });
  const out = await workOrder("Job 4432", {
    quantity: "80",
    startDate: day(-4),
    dueDate: day(6),
    customerName: "Fenwick Tools",
  });
  const extras = await press.get(
    `${production}/operations/${out.operations[1].id}/extras`,
  );
  if (!extras.outside || extras.outside.status === "cancelled") {
    await post(`${production}/operations/${out.operations[1].id}/outside`, {
      supplierId: plating.id,
      idempotencyKey: `docs-shots-outside-${out.id}`,
    });
  }

  // ------------------------------------------------------------- planning
  // Last, so it plans with the orders above. The bought parts get a supplier
  // and a lead time first, as the guide asks.
  const harbour = await supplier("Harbour Coatings", {
    email: "sales@harbourcoatings.example.com",
    paymentTerms: "30 days net",
    leadTimeDays: 7,
    contact: { name: "Nell Garside", role: "Sales" },
  });
  const sold = list(
    await press.get(`${purchasing}/suppliers/${harbour.id}/items`),
  );
  for (const [name, number, leadTimeDays] of [
    ["Roller tube, steel 60 mm", "HC-T60", 10],
    ["Coating compound", "HC-CMP", 7],
    ["End cap, 60 mm", "HC-EC60", 7],
    ["Steel bar, 20 mm", "HC-B20", 5],
  ]) {
    const part = await item(name);
    if (sold.some((entry) => (entry.itemId ?? entry.item?.id) === part.id)) {
      continue;
    }
    await press.call("POST", `${purchasing}/suppliers/${harbour.id}/items`, {
      itemId: part.id,
      supplierPartNumber: number,
      leadTimeDays,
      preferred: true,
    });
  }
  const planning = `/planning/${id}`;
  await press.call("PATCH", `${planning}/items/${roller.id}/sites/${site.id}`, {
    policy: "lot_for_lot",
    safetyStock: "20",
  });
  const monday = (() => {
    const now = new Date();
    const back = (now.getUTCDay() + 6) % 7;
    return new Date(now.getTime() - back * 86_400_000);
  })();
  const week = (n) =>
    new Date(monday.getTime() + n * 7 * 86_400_000).toISOString().slice(0, 10);
  await press.call("PUT", `${planning}/forecast/${roller.id}/${site.id}`, {
    cells: [60, 330, 60, 80, 60, 70, 75, 65].map((quantity, n) => ({
      week: week(n),
      quantity: String(quantity),
    })),
  });
  try {
    await press.call("POST", `${planning}/runs`, {});
  } catch (error) {
    // Another run may be going; its result serves as well.
    if (!String(error.message).includes("409")) throw error;
  }

  return {
    makeOrder: makeOrder.id,
    linkedOrder: linkedOrder.id,
    mismatchBill: mismatch.id,
    panel: panel.id,
    configuredQuote: quote.id,
    outsideOperation: waiting.operations[1].id,
    outOrder: out.id,
  };
}
