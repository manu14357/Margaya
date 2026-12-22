/**
 * Screenshots for the manufacturing role guides
 * (apps/docs/core/manufacturing/roles/*.mdx): the page each role starts its
 * day on, from the planner's queue to the admin's Modules list.
 *
 * LOCAL DEVELOPMENT ONLY. It builds on the production, inventory, purchasing
 * and sales demo data (imported below, which seeds it) and adds its own
 * fictional records: an inspection lot with readings, work centers with
 * maintenance orders for the scoreboard, a sales order with a short line and
 * one being made, and invoices that are open and overdue. Each is looked up
 * by its name first, so the file can run again.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";
import "./production.mjs";
import "./inventory.mjs";
import "./purchasing.mjs";
import "./sales.mjs";

const demo = await ensureRoles();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/**
 * Waits for the text itself instead of `ready`: on a busy dev server the
 * first load of a page can take longer than capture.mjs waits for `ready`.
 */
const until = (text) => async (page) => {
  await page
    .getByText(text)
    .first()
    .waitFor({ state: "visible", timeout: 300_000 });
};

export default [
  {
    name: "roles/planner-queue",
    url: (seed) => `${ws(seed)}/production?tab=queue`,
    prepare: until("Coating line 1"),
    viewport: VIEWPORT,
  },
  {
    name: "roles/buyer-dashboard",
    url: (seed) => `${ws(seed)}/purchasing?tab=dashboard`,
    prepare: until("Open orders"),
    viewport: VIEWPORT,
  },
  {
    name: "roles/operator-my-work",
    url: (seed) => `${ws(seed)}/production/floor?view=mine`,
    prepare: until("Coat the roller"),
    viewport: PHONE,
  },
  {
    name: "roles/warehouse-scan",
    url: (seed) => `${ws(seed)}/inventory/scan?view=count`,
    prepare: until("Still to count"),
    viewport: PHONE,
  },
  {
    name: "roles/quality-lot-grid",
    url: (seed) => `${ws(seed)}/quality/lots/${demo.inspectionLot}`,
    prepare: until("Outside diameter"),
    viewport: VIEWPORT,
  },
  {
    name: "roles/technician-scoreboard",
    url: (seed) => `${ws(seed)}/maintenance/scoreboard`,
    prepare: until("Press brake 2"),
    viewport: VIEWPORT,
  },
  {
    name: "roles/sales-outbound",
    url: (seed) => `${ws(seed)}/planning?tab=outbound`,
    prepare: until("Ostara Bakery"),
    viewport: VIEWPORT,
  },
  {
    name: "roles/finance-owed",
    url: (seed) => `${ws(seed)}/sales?tab=invoices`,
    prepare: until("Lindqvist Packaging"),
    viewport: VIEWPORT,
  },
  {
    name: "roles/admin-modules",
    url: "/dashboard/settings/account/preferences",
    prepare: async (page) => {
      await until("Customize sidebar")(page);
      await page
        .getByRole("button", { name: "Customize sidebar" })
        .first()
        .click();
      const modules = page.locator("[aria-labelledby=customize-modules]");
      await modules.waitFor({ state: "visible", timeout: 30_000 });
      await modules.getByText("Quality").first().waitFor({ timeout: 30_000 });
      // Only scrolled into view: nothing in the dialog is changed or saved.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await page.waitForTimeout(1_000);
        await modules.evaluate((section) => {
          let box = section.parentElement;
          while (box && box.scrollHeight <= box.clientHeight) {
            box = box.parentElement;
          }
          if (!box) return;
          box.scrollTop +=
            section.getBoundingClientRect().top -
            box.getBoundingClientRect().top -
            8;
        });
      }
    },
    clip: { selector: "[role=dialog]", pad: 0 },
    viewport: VIEWPORT,
  },
];

async function ensureRoles() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of ["quality", "planning", "maintenance"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const inDays = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString();
  /** Sends it, and once more with the warnings it answers with. */
  const go = async (path, body = {}, method = "POST") => {
    try {
      return await press.call(method, path, body);
    } catch (error) {
      const codes = [...String(error.message).matchAll(/"code":"([a-z_]+)"/g)]
        .map((match) => match[1])
        .filter((code) => code !== "warnings");
      if (codes.length === 0) throw error;
      return press.call(method, path, {
        ...body,
        acknowledgedWarnings: [...new Set(codes)],
      });
    }
  };
  const itemNamed = async (name) => {
    const { items } = await press.get(`/items/workspace/${id}`, {
      q: name,
      limit: 50,
    });
    const found = items.find((entry) => entry.name === name);
    if (!found) throw new Error(`The demo item "${name}" is missing`);
    return found;
  };
  const sites = await press.get(`/workspace/${id}/sites`);
  const site = sites[0];

  // ------------------------------------------------ quality: lot readings
  const tube = await itemNamed("Roller tube, steel 60 mm");
  const PLAN = "Incoming check, roller tube";
  const plans = await press.get(`/quality/workspace/${id}/inspection-plans`, {
    q: PLAN,
  });
  let plan = (plans.plans ?? plans.items ?? plans).find(
    (entry) => entry.name === PLAN,
  );
  if (!plan) {
    plan = await press.call(
      "POST",
      `/quality/workspace/${id}/inspection-plans`,
      {
        name: PLAN,
        usage: "receipt",
        itemId: tube.id,
        samplingRule: "first_n",
        sampleCount: 5,
        characteristics: [
          {
            name: "Outside diameter",
            kind: "number",
            nominal: 60,
            lowerLimit: 59.9,
            upperLimit: 60.1,
            unit: "mm",
            gaugeKind: "Caliper",
          },
          {
            name: "Wall thickness",
            kind: "number",
            nominal: 2,
            lowerLimit: 1.9,
            upperLimit: 2.1,
            unit: "mm",
            gaugeKind: "Micrometer",
          },
          {
            name: "Length",
            kind: "number",
            nominal: 400,
            lowerLimit: 399.5,
            upperLimit: 400.5,
            unit: "mm",
          },
          { name: "Free of rust and dents", kind: "pass_fail" },
        ],
      },
    );
  }
  const planId = plan.id ?? plan.plan?.id;
  let full = await press.get(`/quality/inspection-plan/${planId}`);
  if ((full.plan ?? full).status === "draft") {
    await press.call("POST", `/quality/inspection-plan/${planId}/activate`, {});
  }
  const REFERENCE = "Delivery note 90533";
  const lots = await press.get(`/quality/workspace/${id}/inspection-lots`, {
    q: REFERENCE,
    status: "all",
  });
  let lot = (lots.lots ?? lots.items ?? lots).find(
    (entry) => entry.reference === REFERENCE,
  );
  lot ??= await press.call("POST", `/quality/workspace/${id}/inspection-lots`, {
    planId,
    lotSize: "180",
    reference: REFERENCE,
  });
  const inspectionLot = lot.id ?? lot.lot?.id;
  full = await press.get(`/quality/inspection-lot/${inspectionLot}`);
  // Half the samples measured, one diameter over its limit.
  if (["pending", "in_progress"].includes((full.lot ?? full).status)) {
    const characteristics =
      (full.lot ?? full).characteristics ?? full.characteristics;
    const byName = (name) =>
      characteristics.find((entry) => entry.name === name).id;
    const readings = [];
    const values = {
      "Outside diameter": [60.02, 59.98, 60.04, 60.13],
      "Wall thickness": [2.01, 1.98, 2.03, 2.0],
      Length: [400.1, 399.8, 400.2],
    };
    for (const [name, list] of Object.entries(values)) {
      for (const [index, numberValue] of list.entries()) {
        readings.push({
          characteristicId: byName(name),
          sampleIndex: index + 1,
          numberValue,
        });
      }
    }
    for (const sampleIndex of [1, 2, 3]) {
      readings.push({
        characteristicId: byName("Free of rust and dents"),
        sampleIndex,
        result: "pass",
      });
    }
    await go(
      `/quality/inspection-lot/${inspectionLot}/readings`,
      { readings },
      "PUT",
    );
  }

  // -------------------------------------------- maintenance: scoreboard
  const projects = await press.get("/project", {
    workspaceId: id,
    includeArchived: "true",
  });
  const upkeep =
    projects.find((entry) => entry.slug.toLowerCase() === "upk") ??
    (await press.call("POST", "/project", {
      name: "Plant upkeep",
      workspaceId: id,
      icon: "Wrench",
      slug: "UPK",
    }));
  const answer = await press.get(`/maintenance/workspace/${id}/work-centers`);
  const workCenters = Object.values(answer).find(Array.isArray) ?? answer;
  const center = async (name) =>
    workCenters.find((entry) => entry.name === name) ??
    (await press.call("POST", `/maintenance/workspace/${id}/work-centers`, {
      name,
      siteId: site.id,
    }));
  const brake = await center("Press brake 2");
  const booth = await center("Paint booth");
  const compressor = await center("Air compressor");
  const listed = await press.get(`/maintenance/workspace/${id}/orders`, {
    status: "all",
    limit: 500,
  });
  const known = listed.orders ?? listed.items ?? listed;
  const SCOREBOARD = [
    [
      "Hydraulic leak on press brake 2",
      {
        source: "reactive",
        severity: "support_required",
        impact: "down",
        workCenterId: brake.id,
        priority: "urgent",
        assigneeIds: [priya.id],
        dueDate: inDays(0),
      },
    ],
    [
      "Change the booth filters",
      { source: "scheduled", workCenterId: booth.id, dueDate: inDays(-3) },
    ],
    [
      "Check the booth fans",
      { source: "scheduled", workCenterId: booth.id, dueDate: inDays(0.2) },
    ],
    [
      "Drain the compressor tank",
      { source: "scheduled", workCenterId: compressor.id, dueDate: inDays(3) },
    ],
    [
      "Replace the brake's back gauge belt",
      { source: "scheduled", workCenterId: brake.id, dueDate: inDays(5) },
    ],
  ];
  const titles = new Set(
    known.map((entry) => entry.title ?? entry.task?.title),
  );
  for (const [title, body] of SCOREBOARD) {
    if (titles.has(title)) continue;
    await press.call("POST", "/maintenance/orders", {
      projectId: upkeep.id,
      title,
      ...body,
    });
  }

  // ------------------------------------------ sales: short and being made
  const sales = `/sales/${id}`;
  const { customers } = await press.get(`/customers/${id}/customers`, {
    limit: 100,
  });
  const customer = (name) => customers.find((entry) => entry.name === name);
  const ORDER_PO = "OB-1188";
  const { orders } = await press.get(`${sales}/orders`, { q: ORDER_PO });
  if (!orders.some((entry) => entry.customerPo === ORDER_PO)) {
    const roller = await itemNamed("Guide roller, coated");
    const gearbox = await itemNamed("Gearbox, small");
    const conveyor = await itemNamed("Conveyor roller, 50 mm");
    const order = await go(`${sales}/orders`, {
      customerId: customer("Ostara Bakery").id,
      customerPo: ORDER_PO,
      promisedDate: day(6),
      siteId: site.id,
      lines: [
        { kind: "item", itemId: roller.id, quantity: "150" },
        { kind: "item", itemId: gearbox.id, quantity: "30" },
        { kind: "item", itemId: conveyor.id, quantity: "30" },
      ],
      idempotencyKey: `docs-shots-${ORDER_PO}`,
    });
    const confirm = `${sales}/orders/${order.id}/confirm`;
    const { problems } = await press.get(confirm);
    await press.call("POST", confirm, {
      acknowledgedWarnings: problems
        .filter((problem) => problem.severity !== "block")
        .map((problem) => problem.code),
    });
    const { lines } = await press.get(`${sales}/orders/${order.id}`);
    const made = lines.find(
      (line) => line.itemId === roller.id || line.item?.id === roller.id,
    );
    await go(`${sales}/orders/${order.id}/lines/${made.id}/make`, {
      as: "work_order",
    });
  }

  // ------------------------------------------- finance: what is owed
  const INVOICES = [
    {
      po: "LP-7730",
      customer: "Lindqvist Packaging",
      item: "Drive belt, 1200 mm",
      quantity: "60",
      unitPrice: "18.50",
      invoiceDate: day(-45),
      dueDate: day(-15),
    },
    {
      po: "HVF-2290",
      customer: "Harrow Valley Foods",
      item: "Conveyor roller, 50 mm",
      quantity: "120",
      unitPrice: "24.00",
      invoiceDate: day(-6),
      dueDate: day(24),
    },
  ];
  const { invoices } = await press.get(`${sales}/invoices`, { limit: 100 });
  for (const entry of INVOICES) {
    if (invoices.some((invoice) => invoice.customerPo === entry.po)) continue;
    const item = await itemNamed(entry.item);
    const invoice = await go(`${sales}/invoices`, {
      customerId: customer(entry.customer).id,
      lines: [
        {
          itemId: item.id,
          quantity: entry.quantity,
          unitPrice: entry.unitPrice,
        },
      ],
      idempotencyKey: `docs-shots-invoice-${entry.po}`,
    });
    await press.call("PATCH", `${sales}/invoices/${invoice.id}`, {
      customerPo: entry.po,
      invoiceDate: entry.invoiceDate,
      dueDate: entry.dueDate,
    });
    await go(`${sales}/invoices/${invoice.id}/send`, {});
  }

  return { inspectionLot };
}
