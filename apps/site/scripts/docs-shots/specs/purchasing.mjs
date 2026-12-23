/**
 * Screenshots for the Purchasing guides: the order list, an order, a
 * supplier's price list, comparing quotes, the page a supplier opens and the
 * dashboard (apps/docs/core/manufacturing/purchasing.mdx and
 * supplier-quotes.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The suppliers, items and orders are fictional; the
 * first run creates them in the demo workspace and later runs reuse them. No
 * email is sent: the request goes out with links only. A link's address is
 * shown once, so every run makes a new one that ends after a day.
 */

import {
  API_URL,
  CLIENT_URL,
  DEMO_USERS,
  DEMO_WORKSPACE,
  signIn,
} from "../../press/seed-demo.mjs";
import { shareLink } from "../lib.mjs";

const SUPPLIERS = [
  {
    name: "Brightwell Industrial Supply",
    email: "orders@brightwell.example.com",
    phone: "+1 555 0142",
    website: "https://brightwell.example.com",
    paymentTerms: "30 days net",
    leadTimeDays: 5,
    accountNumber: "C-20418",
    contact: { name: "Nadia Brook", role: "Sales" },
  },
  {
    name: "Calder Workshop Goods",
    email: "sales@calder.example.com",
    paymentTerms: "14 days net",
    leadTimeDays: 10,
    contact: { name: "Tom Ellery", role: "Account manager" },
  },
  {
    name: "Moorfield Trade Tools",
    email: "hello@moorfield.example.com",
    paymentTerms: "30 days net",
    leadTimeDays: 7,
    contact: { name: "Ines Novak", role: "Customer service" },
  },
];
const REQUEST_TITLE = "Workshop supplies for the next quarter";
const REFERENCE = "BW-7731";

const inDays = (days) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const demo = await ensurePurchasing();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}/purchasing`;
const VIEWPORT = { width: 1440, height: 900 };

export default [
  {
    name: "purchasing/orders",
    url: (seed) => `${ws(seed)}?tab=orders`,
    ready: "Brightwell Industrial Supply",
    viewport: VIEWPORT,
  },
  {
    name: "purchasing/order-page",
    url: (seed) => `${ws(seed)}/orders/${demo.order}`,
    ready: "Cutting oil, 20 l drum",
    viewport: VIEWPORT,
  },
  {
    name: "purchasing/supplier-prices",
    url: (seed) => `${ws(seed)}/suppliers/${demo.supplier}?view=items`,
    ready: "BW-OIL-20",
    viewport: VIEWPORT,
  },
  {
    name: "purchasing/compare-quotes",
    url: (seed) => `${ws(seed)}/rfqs/${demo.rfq}?view=compare`,
    ready: "Lowest",
    viewport: VIEWPORT,
  },
  {
    name: "purchasing/supplier-page",
    url: () => demo.supplierPage,
    ready: "Confirm order",
    viewport: { width: 1100, height: 1080 },
  },
  {
    name: "purchasing/supplier-quote-page",
    url: () => demo.quotePage,
    ready: "What we need",
    // This supplier answered already; the form shows again, filled in.
    prepare: (page) =>
      page.getByRole("button", { name: "Change prices" }).click(),
    viewport: { width: 1100, height: 1080 },
  },
  {
    name: "purchasing/dashboard",
    url: (seed) => `${ws(seed)}?tab=dashboard`,
    ready: "Open orders",
    viewport: VIEWPORT,
  },
];

async function ensurePurchasing() {
  const press = await signIn(DEMO_USERS.press);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of ["items", "purchasing"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const root = `/purchasing/${id}`;
  // Printed on orders and quotes.
  await press.call("PATCH", `/workspace/${id}/company-profile`, {
    legalName: "Studio North Ltd",
    addressLine1: "14 Foundry Lane",
    postalCode: "LS1 1AA",
    city: "Leeds",
    country: "United Kingdom",
    email: "office@studio-north.example.com",
  });

  const ids =
    (await findPurchasing(press, root)) ??
    (await createPurchasing(press, id, root));
  const link = await shareLink(press, id, {
    recordType: "purchase_order",
    recordId: ids.order,
    recipientName: "Nadia Brook",
  });
  // The page a supplier types prices on.
  const { quotes } = await press.get(`${root}/quotes`);
  const quote = quotes.find(
    (entry) =>
      (entry.supplier?.name ?? entry.supplierName) === SUPPLIERS[1].name,
  );
  const ask = await shareLink(press, id, {
    recordType: "supplier_quote",
    recordId: quote.id,
    recipientName: "Marcus Hale",
  });
  return {
    ...ids,
    supplierPage: new URL(link.url).pathname,
    quotePage: new URL(ask.url).pathname,
  };
}

/** What an earlier run made, or null when something is missing. */
async function findPurchasing(press, root) {
  const { suppliers } = await press.get(`${root}/suppliers`, {
    q: SUPPLIERS[0].name,
  });
  const supplier = suppliers.find((entry) => entry.name === SUPPLIERS[0].name);
  if (!supplier) return null;
  const { orders } = await press.get(`${root}/orders`, {
    supplierId: supplier.id,
    limit: 50,
  });
  let order = null;
  for (const entry of orders) {
    const full = await press.get(`${root}/orders/${entry.id}`);
    if (full.supplierReference === REFERENCE) order = full;
  }
  const { rfqs } = await press.get(`${root}/rfqs`, { q: REQUEST_TITLE });
  if (!order || rfqs.length === 0) {
    throw new Error(
      "The purchasing demo data is only half there. Delete the demo suppliers, orders and requests in Studio North, then run this again.",
    );
  }
  return { supplier: supplier.id, order: order.id, rfq: rfqs[0].id };
}

async function createPurchasing(press, id, root) {
  const sites = await press.get(`/workspace/${id}/sites`);
  const site =
    sites[0] ??
    (await press.call("POST", `/workspace/${id}/sites`, {
      code: "LDS",
      name: "Leeds plant",
    }));

  const item = (name, kind) =>
    press.call("POST", `/items/workspace/${id}`, { name, kind, supply: "buy" });
  const oil = await item("Cutting oil, 20 l drum", "consumable");
  const gloves = await item("Safety gloves, size 9", "consumable");
  const inserts = await item("Carbide insert CNMG 12", "tool");

  const suppliers = [];
  for (const { contact, ...fields } of SUPPLIERS) {
    const supplier = await press.call("POST", `${root}/suppliers`, {
      ...fields,
      currency: "USD",
    });
    await press.call("POST", `${root}/suppliers/${supplier.id}/contacts`, {
      ...contact,
      email: fields.email,
      isDefault: true,
    });
    suppliers.push(supplier);
  }
  const [brightwell, calder, moorfield] = suppliers;

  const sells = async (supplier, part, number, extra, breaks) => {
    const base = `${root}/suppliers/${supplier.id}/items`;
    const sold = await press.call("POST", base, {
      itemId: part.id,
      supplierPartNumber: number,
      ...extra,
    });
    await press.call("PUT", `${base}/${sold.id}/prices`, {
      prices: breaks.map(([minQuantity, unitPrice]) => ({
        minQuantity,
        unitPrice,
        currency: "USD",
      })),
    });
  };
  await sells(brightwell, oil, "BW-OIL-20", { preferred: true }, [
    ["1", "86.00"],
    ["10", "79.50"],
    ["25", "74.00"],
  ]);
  await sells(
    brightwell,
    gloves,
    "BW-GLV-9",
    { preferred: true, minOrderQuantity: "10", orderMultiple: "10" },
    [
      ["10", "4.20"],
      ["100", "3.65"],
    ],
  );
  await sells(calder, inserts, "CW-1204", { preferred: true }, [
    ["10", "7.90"],
    ["50", "7.10"],
  ]);

  /** Warnings, such as items still in draft, are accepted. */
  const release = async (order) => {
    const url = `${root}/orders/${order.id}/release`;
    const { problems } = await press.get(url);
    await press.call("POST", url, {
      acknowledgedWarnings: problems
        .filter((problem) => problem.severity !== "block")
        .map((problem) => problem.code),
    });
  };
  const order = async (supplier, fields, lines) => {
    const created = await press.call("POST", `${root}/orders`, {
      supplierId: supplier.id,
      shipToSiteId: site.id,
      ...fields,
      lines: lines.map(([part, quantity, unitPrice]) => ({
        itemId: part.id,
        quantity,
        unitPrice,
      })),
    });
    return created;
  };
  /** Everything on an order, or only its first line. */
  const receive = async ({ id: orderId }, all) => {
    const { lines } = await press.get(`${root}/orders/${orderId}`);
    await press.call("POST", `${root}/orders/${orderId}/receive`, {
      siteId: site.id,
      lines: (all ? lines : lines.slice(0, 1)).map((line) => ({
        lineId: line.id,
        quantity: line.quantity,
      })),
    });
  };

  // Earlier months, so the dashboard has spend to show.
  for (const [supplier, days, lines] of [
    [moorfield, 96, [[inserts, "80", "7.40"]]],
    [brightwell, 64, [[oil, "12", "79.50"]]],
    [calder, 35, [[inserts, "120", "7.10"]]],
  ]) {
    const past = await order(
      supplier,
      { orderDate: inDays(-days), requiredDate: inDays(7 - days) },
      lines,
    );
    await release(past);
    await receive(past, true);
  }

  const late = await order(
    calder,
    { orderDate: inDays(-18), requiredDate: inDays(-4) },
    [[inserts, "50", "7.10"]],
  );
  await release(late);

  const partly = await order(
    moorfield,
    { orderDate: inDays(-9), requiredDate: inDays(3) },
    [
      [gloves, "60", "4.05"],
      [oil, "4", "84.00"],
    ],
  );
  await release(partly);
  await receive(partly, false);

  await order(calder, { requiredDate: inDays(21) }, [[gloves, "40", "4.30"]]);

  const main = await order(
    brightwell,
    {
      requiredDate: inDays(10),
      supplierReference: REFERENCE,
      supplierNotes: "Please deliver to gate 2 between 7:00 and 15:00.",
      shippingCost: "35.00",
    },
    [
      [oil, "10", "79.50"],
      [gloves, "100", "3.65"],
    ],
  );
  await release(main);

  const rfq = await press.call("POST", `${root}/rfqs`, {
    title: REQUEST_TITLE,
    dueDate: inDays(7),
    requiredDate: inDays(28),
    supplierNotes: "Please quote for delivery to our Leeds plant.",
    lines: [
      { itemId: oil.id, quantities: ["10", "25"] },
      { itemId: gloves.id, quantities: ["100", "500"] },
      { itemId: inserts.id, quantities: ["50"] },
    ],
    supplierIds: suppliers.map((supplier) => supplier.id),
  });
  const { sent } = await press.call("POST", `${root}/rfqs/${rfq.id}/send`, {
    email: false,
  });
  // Prices per line, in the order of the quantities. null: not offered.
  const answers = {
    [SUPPLIERS[0].name]: [["78.00", "72.50"], ["3.70", "3.20"], null],
    [SUPPLIERS[1].name]: [["82.00", "75.00"], ["3.55", "3.35"], ["7.10"]],
    [SUPPLIERS[2].name]: [["79.00", "71.00"], ["3.90", "3.40"], ["6.85"]],
  };
  for (const { supplierName, url } of sent) {
    if (url) await answer(url, supplierName, answers[supplierName]);
  }
  return { supplier: brightwell.id, order: main.id, rfq: rfq.id };
}

/** Answers a request as the supplier does: with its link, not signed in. */
async function answer(url, supplierName, prices) {
  const contact = SUPPLIERS.find(({ name }) => name === supplierName).contact;
  const call = async (method, body) => {
    const response = await fetch(`${API_URL}/api/public-supplier/quote`, {
      method,
      headers: {
        Origin: CLIENT_URL,
        "Content-Type": "application/json",
        "X-Share-Token": new URL(url).pathname.split("/").pop(),
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`The quote of ${supplierName} -> ${response.status}`);
    }
    return response.json();
  };
  const quote = await call("GET");
  await call("POST", {
    name: contact.name,
    currency: quote.currency,
    validUntil: inDays(45),
    shippingCost: "25.00",
    lines: quote.lines.map((line, index) => ({
      lineId: line.id,
      noBid: prices[index] === null,
      prices: line.prices.map(({ quantity }, at) => ({
        quantity,
        unitPrice: prices[index]?.[at] ?? null,
        leadTimeDays: prices[index] ? 10 : null,
      })),
    })),
  });
}
