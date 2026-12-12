/**
 * Screenshots for the Customers, Sales and Service guides: customers and a
 * price list, the pipeline, a quote and the page the customer opens, orders,
 * an invoice, the dashboard, the customer portal, service jobs, an estimate
 * the customer opens, dispatch, a unit, a return and My jobs
 * (apps/docs/core/manufacturing/customers.mdx, sales.mdx and service.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The customers, items, orders and jobs are
 * fictional; the first run creates them in the demo workspace and later runs
 * reuse them. No email is sent: quotes and estimates go out as links only. A
 * link's address is shown once, so every run makes new ones that end after a
 * day.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";

const CUSTOMERS = [
  {
    name: "Harrow Valley Foods",
    type: "Distributor",
    email: "orders@harrowvalley.example.com",
    phone: "+1 555 0175",
    paymentTerms: "30 days net",
    contact: {
      name: "Maren Holt",
      email: "maren.holt@harrowvalley.example.com",
      role: "buyer",
    },
    address: {
      name: "Main plant",
      line1: "220 Orchard Road",
      city: "Springfield",
      postalCode: "62704",
      country: "United States",
    },
  },
  {
    name: "Kestrel Marine",
    type: "Manufacturer",
    email: "purchasing@kestrelmarine.example.com",
    contact: {
      name: "Owen Pryce",
      email: "owen.pryce@kestrelmarine.example.com",
      role: "buyer",
    },
  },
  {
    name: "Lindqvist Packaging",
    type: "Distributor",
    email: "service@lindqvist.example.com",
    contact: {
      name: "Ada Lindqvist",
      email: "ada@lindqvist.example.com",
      role: "engineering",
    },
  },
  {
    name: "Ostara Bakery",
    status: "prospect",
    email: "hello@ostarabakery.example.com",
    contact: { name: "Rosa Ibarra", email: "rosa@ostarabakery.example.com" },
  },
];
const QUOTE_REFERENCE = "HVF-RFQ-2209";
const WON_REFERENCE = "KM-4471";
const ORDER_PO = "PO-55810";
const LATE_PO = "LP-9031";
const RETURN_REFERENCE = "HVF-RMA-118";
const JOB_TITLES = {
  main: "Sealer jams on the packing line",
  estimate: "Label printer smears ink",
  yearly: "Yearly check of the packing machine",
  done: "Replace the conveyor belt",
};

const inDays = (days) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const demo = await ensureSales();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const PUBLIC = { width: 1100, height: 860 };
const TABLET = { width: 1024, height: 1180 };

export default [
  {
    name: "customers/list",
    url: (seed) => `${ws(seed)}/sales?tab=customers`,
    ready: "Lindqvist Packaging",
    viewport: VIEWPORT,
  },
  {
    name: "customers/customer",
    url: (seed) => `${ws(seed)}/sales/customers/${demo.customer}`,
    ready: "Maren Holt",
    viewport: VIEWPORT,
  },
  {
    name: "customers/price-list",
    url: (seed) => `${ws(seed)}/sales/price-lists/${demo.priceList}`,
    ready: "Conveyor roller, 50 mm",
    viewport: VIEWPORT,
  },
  {
    name: "customers/pipeline",
    url: (seed) => `${ws(seed)}/sales?tab=pipeline`,
    ready: "Second packing line",
    viewport: VIEWPORT,
  },
  {
    name: "sales/quote",
    url: (seed) => `${ws(seed)}/sales/quotes/${demo.quote}`,
    ready: "Tooling for custom flanges",
    viewport: VIEWPORT,
  },
  {
    name: "sales/public-quote",
    url: () => demo.quotePage,
    ready: "Accept quote",
    viewport: PUBLIC,
  },
  {
    name: "sales/orders",
    url: (seed) => `${ws(seed)}/sales?tab=orders`,
    ready: "Lindqvist Packaging",
    viewport: VIEWPORT,
  },
  {
    name: "sales/order",
    url: (seed) => `${ws(seed)}/sales/orders/${demo.order}`,
    ready: ORDER_PO,
    viewport: VIEWPORT,
  },
  {
    name: "sales/invoice",
    url: (seed) => `${ws(seed)}/sales/invoices/${demo.invoice}`,
    ready: "Kestrel Marine",
    viewport: VIEWPORT,
  },
  {
    name: "sales/dashboard",
    url: (seed) => `${ws(seed)}/sales?tab=dashboard`,
    ready: "Orders to ship",
    viewport: VIEWPORT,
  },
  {
    name: "sales/portal",
    url: () => demo.portalPage,
    ready: "Customer portal",
    viewport: PUBLIC,
  },
  {
    name: "service/jobs",
    url: (seed) => `${ws(seed)}/service?tab=jobs`,
    ready: JOB_TITLES.main,
    viewport: VIEWPORT,
  },
  {
    name: "service/job",
    url: (seed) => `${ws(seed)}/service/jobs/${demo.job}`,
    ready: "Heater cartridge, 230 V",
    viewport: VIEWPORT,
  },
  {
    name: "service/estimate",
    url: () => demo.estimatePage,
    ready: "Print head",
    viewport: PUBLIC,
  },
  {
    name: "service/dispatch",
    url: (seed) => `${ws(seed)}/service?tab=dispatch`,
    ready: JOB_TITLES.main,
    viewport: VIEWPORT,
  },
  {
    name: "service/unit",
    url: (seed) => `${ws(seed)}/service/units/${demo.unit}`,
    ready: "PM200-0418",
    viewport: VIEWPORT,
  },
  {
    name: "service/return",
    url: (seed) => `${ws(seed)}/service/returns/${demo.return}`,
    ready: "Spare sealing jaws",
    viewport: VIEWPORT,
  },
  {
    name: "service/floor",
    url: (seed) => `${ws(seed)}/service/floor`,
    ready: JOB_TITLES.main,
    viewport: TABLET,
  },
];

async function ensureSales() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of ["items", "inventory", "sales", "service"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }

  const ids =
    (await findSales(press, id)) ?? (await createSales(press, priya, id));

  // A link's address is shown once: new ones every run, ending after a day.
  const link = (body) =>
    press.call("POST", `/workspace/${id}/share-links`, {
      expiresInDays: 1,
      ...body,
    });
  const quote = await link({
    recordType: "sales_quote",
    recordId: ids.quote,
    kind: "sales_quote",
    recipientName: "Maren Holt",
  });
  const portal = await link({
    recordType: "customer",
    recordId: ids.customer,
    kind: "portal",
    showPrices: true,
    recipientName: "Maren Holt",
  });
  // An estimate's link comes only from sending it; sending again replaces it.
  const estimate = await press.call(
    "POST",
    `/service/${id}/jobs/${ids.estimateJob}/estimate/send`,
    { expiresInDays: 1, acknowledgedWarnings: ["recently_sent"] },
  );
  const page = (answer) => new URL(answer.url).pathname;
  return {
    ...ids,
    quotePage: page(quote),
    portalPage: page(portal),
    estimatePage: page(estimate),
  };
}

/** What an earlier run made, or null when nothing is there yet. */
async function findSales(press, id) {
  const { customers } = await press.get(`/customers/${id}/customers`, {
    q: CUSTOMERS[0].name,
  });
  const customer = customers.find((entry) => entry.name === CUSTOMERS[0].name);
  if (!customer) return null;

  const sales = `/sales/${id}`;
  const service = `/service/${id}`;
  const half = () => {
    throw new Error(
      "The sales demo data is only half there. Delete the demo customers, quotes, orders, jobs and returns in Studio North, then run this again.",
    );
  };
  const { priceLists } = await press.get(`/customers/${id}/price-lists`);
  const priceList = priceLists.find((entry) => entry.customerType);
  const { quotes } = await press.get(`${sales}/quotes`, {
    q: QUOTE_REFERENCE,
  });
  const quote = quotes.find((entry) => entry.reference === QUOTE_REFERENCE);
  const { orders } = await press.get(`${sales}/orders`, { q: ORDER_PO });
  const order = orders.find((entry) => entry.customerPo === ORDER_PO);
  const { orders: won } = await press.get(`${sales}/orders`, {
    q: WON_REFERENCE,
  });
  const wonOrder = won.find((entry) => entry.customerPo === WON_REFERENCE);
  const invoices = wonOrder
    ? (await press.get(`${sales}/invoices`, { orderId: wonOrder.id })).invoices
    : [];
  const job = async (title) => {
    const { jobs } = await press.get(`${service}/jobs`, { q: title });
    return jobs.find((entry) => entry.title === title);
  };
  const main = await job(JOB_TITLES.main);
  const estimateJob = await job(JOB_TITLES.estimate);
  const { units } = await press.get(`${service}/units`, { q: "PM200-0418" });
  const { returns } = await press.get(`${service}/returns`, {
    q: RETURN_REFERENCE,
  });
  if (
    !priceList ||
    !quote ||
    !order ||
    invoices.length === 0 ||
    !main ||
    !estimateJob ||
    units.length === 0 ||
    returns.length === 0
  ) {
    half();
  }
  return {
    customer: customer.id,
    priceList: priceList.id,
    quote: quote.id,
    order: order.id,
    invoice: invoices[0].id,
    job: main.id,
    estimateJob: estimateJob.id,
    unit: units[0].id,
    return: returns[0].id,
  };
}

async function createSales(press, priya, id) {
  const sales = `/sales/${id}`;
  const service = `/service/${id}`;

  /** Sends it, and once more with the warnings it answers with. */
  const go = async (path, body = {}) => {
    try {
      return await press.call("POST", path, body);
    } catch (error) {
      const codes = [...String(error.message).matchAll(/"code":"([a-z_]+)"/g)]
        .map((match) => match[1])
        .filter((code) => code !== "warnings");
      if (codes.length === 0) throw error;
      return press.call("POST", path, {
        ...body,
        acknowledgedWarnings: [...new Set(codes)],
      });
    }
  };

  const sites = await press.get(`/workspace/${id}/sites`);
  const site =
    sites[0] ??
    (await press.call("POST", `/workspace/${id}/sites`, {
      code: "LDS",
      name: "Leeds plant",
    }));
  const projects = await press.get("/project", { workspaceId: id });

  // ------------------------------------------------------------- customers
  const customers = [];
  for (const fields of CUSTOMERS) {
    customers.push(
      await go(`/customers/${id}/customers`, { currency: "USD", ...fields }),
    );
  }
  const [harrow, kestrel, lindqvist] = customers;

  // ----------------------------------------------------------------- items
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
  const roller = await item("Conveyor roller, 50 mm");
  const belt = await item("Drive belt, 1200 mm");
  const gearbox = await item("Gearbox, small");
  const machine = await item("Packing machine PM-200", {
    supply: "make",
    tracking: "none",
  });
  const printer = await item("Label printer LP-40", { tracking: "none" });

  await press.call(
    "PUT",
    `/customers/${id}/customers/${harrow.id}/part-numbers/${roller.id}`,
    { partNumber: "HV-10233", description: "Roller for line 2" },
  );

  // ---------------------------------------------------------------- prices
  for (const [part, breaks] of [
    [
      roller,
      [
        ["1", "21.50"],
        ["50", "19.80"],
        ["200", "18.20"],
      ],
    ],
    [
      belt,
      [
        ["1", "46.00"],
        ["20", "43.50"],
      ],
    ],
    [gearbox, [["1", "389.00"]]],
  ]) {
    await press.call("PUT", `/customers/${id}/item-prices/${part.id}`, {
      currency: "USD",
      breaks: breaks.map(([minQuantity, unitPrice]) => ({
        minQuantity,
        unitPrice,
      })),
    });
  }
  const priceList = await press.call("POST", `/customers/${id}/price-lists`, {
    name: "Distributor prices",
    currency: "USD",
    customerType: "Distributor",
    validFrom: inDays(-30),
  });
  for (const [part, breaks] of [
    [
      roller,
      [
        ["1", "19.90"],
        ["50", "18.40"],
        ["200", "16.90"],
      ],
    ],
    [
      belt,
      [
        ["1", "43.00"],
        ["20", "41.00"],
        ["100", "38.50"],
      ],
    ],
  ]) {
    await press.call(
      "PUT",
      `/customers/${id}/price-lists/${priceList.id}/items/${part.id}`,
      {
        breaks: breaks.map(([minQuantity, unitPrice]) => ({
          minQuantity,
          unitPrice,
        })),
      },
    );
  }

  // -------------------------------------------------------------- pipeline
  await press.call("POST", `${sales}/pipeline/setup`, {});
  for (const [title, customer, value, days] of [
    ["Second packing line", harrow, "48000", 45],
    ["Spare parts contract", lindqvist, "12500", 20],
    ["Bakery conveyor", customers[3], "8600", 60],
  ]) {
    await press.call("POST", `${sales}/pipeline`, {
      title,
      customerId: customer.id,
      value,
      currency: "USD",
      expectedCloseOn: inDays(days),
      idempotencyKey: `docs-shots-deal-${title.replaceAll(" ", "-")}`,
    });
  }
  await press.call("PATCH", `${sales}/settings`, {
    workProjectId: projects[0].id,
  });

  // ----------------------------------------------------------------- stock
  const stock = `/inventory/${id}`;
  const receipt = await press.call("POST", `${stock}/documents`, {
    kind: "receipt",
    purpose: "supplier",
    partnerName: "Fenwick Components",
    siteId: site.id,
    reference: "Delivery note 31877",
    lines: [
      { itemId: roller.id, quantity: "500" },
      { itemId: belt.id, quantity: "300" },
      { itemId: gearbox.id, quantity: "20" },
    ],
  });
  if (receipt.status === "draft") {
    await press.call("POST", `${stock}/documents/${receipt.id}/post`, {});
  }

  // ---------------------------------------------------------------- quotes
  const quote = await go(`${sales}/quotes`, {
    customerId: harrow.id,
    reference: QUOTE_REFERENCE,
    customerNotes: "Prices include packing. Delivery to your main plant.",
    lines: [
      {
        kind: "item",
        itemId: roller.id,
        breaks: [
          { quantity: "50", leadTimeDays: 10 },
          { quantity: "200", leadTimeDays: 14 },
        ],
      },
      {
        kind: "item",
        itemId: belt.id,
        breaks: [
          { quantity: "20", leadTimeDays: 5 },
          { quantity: "100", leadTimeDays: 7 },
        ],
      },
      {
        kind: "charge",
        description: "Tooling for custom flanges",
        breaks: [{ quantity: "1", unitPrice: "350.00" }],
      },
    ],
  });
  await go(`${sales}/quotes/${quote.id}/send`, {
    link: true,
    idempotencyKey: `docs-shots-${QUOTE_REFERENCE}`,
  });

  // A quote Kestrel Marine took: its order shipped and was invoiced.
  const wonQuote = await go(`${sales}/quotes`, {
    customerId: kestrel.id,
    reference: WON_REFERENCE,
    lines: [
      {
        kind: "item",
        itemId: gearbox.id,
        breaks: [{ quantity: "6", unitPrice: "372.00", leadTimeDays: 7 }],
      },
      {
        kind: "item",
        itemId: belt.id,
        breaks: [{ quantity: "30", leadTimeDays: 5 }],
      },
    ],
  });
  await go(`${sales}/quotes/${wonQuote.id}/send`, {
    idempotencyKey: `docs-shots-${WON_REFERENCE}`,
  });
  const offered = await press.get(`${sales}/quotes/${wonQuote.id}`);
  await press.call("POST", `${sales}/quotes/${wonQuote.id}/accept`, {
    lines: offered.lines.map((line) => ({
      lineId: line.id,
      breakId: line.breaks[0].id,
    })),
    name: "Owen Pryce",
    customerPo: WON_REFERENCE,
  });
  const wonOrder = await press.call(
    "POST",
    `${sales}/quotes/${wonQuote.id}/convert`,
    { idempotencyKey: `docs-shots-convert-${WON_REFERENCE}` },
  );
  await press.call("PATCH", `${sales}/orders/${wonOrder.id}`, {
    siteId: site.id,
    customerPo: WON_REFERENCE,
    orderDate: inDays(-40),
    promisedDate: inDays(-30),
  });

  // ---------------------------------------------------------------- orders
  /** Warnings, such as a promised date in the past, are accepted. */
  const confirm = async (orderId) => {
    const url = `${sales}/orders/${orderId}/confirm`;
    const { problems } = await press.get(url);
    await press.call("POST", url, {
      acknowledgedWarnings: problems
        .filter((problem) => problem.severity !== "block")
        .map((problem) => problem.code),
    });
  };
  /** Everything on an order, or the first line in part. */
  const ship = async (orderId, all) => {
    const { lines } = await press.get(`${sales}/orders/${orderId}`);
    const goods = lines.filter((line) => line.kind === "item");
    await go(`${sales}/orders/${orderId}/ship`, {
      siteId: site.id,
      carrier: "Northline Freight",
      trackingNumber: all ? "NF-204417" : "NF-204982",
      lines: (all ? goods : goods.slice(0, 1)).map((line) => ({
        lineId: line.id,
        quantity: all ? line.quantity : "80",
      })),
      idempotencyKey: `docs-shots-ship-${orderId}`,
    });
  };

  await confirm(wonOrder.id);
  await ship(wonOrder.id, true);
  const invoice = await go(`${sales}/invoices`, { orderId: wonOrder.id });
  await go(`${sales}/invoices/${invoice.id}/send`, {});

  const order = await go(`${sales}/orders`, {
    customerId: harrow.id,
    customerPo: ORDER_PO,
    promisedDate: inDays(12),
    siteId: site.id,
    lines: [
      { kind: "item", itemId: roller.id, quantity: "120", fulfilment: "stock" },
      { kind: "item", itemId: belt.id, quantity: "40", fulfilment: "stock" },
      { kind: "item", itemId: gearbox.id, quantity: "2", fulfilment: "buy" },
    ],
    idempotencyKey: `docs-shots-${ORDER_PO}`,
  });
  await confirm(order.id);
  await ship(order.id, false);

  const late = await go(`${sales}/orders`, {
    customerId: lindqvist.id,
    customerPo: LATE_PO,
    orderDate: inDays(-20),
    promisedDate: inDays(-3),
    siteId: site.id,
    lines: [{ kind: "item", itemId: belt.id, quantity: "60" }],
    idempotencyKey: `docs-shots-${LATE_PO}`,
  });
  await confirm(late.id);

  await go(`${sales}/orders`, {
    customerId: kestrel.id,
    customerPo: "KM-4519",
    promisedDate: inDays(25),
    siteId: site.id,
    lines: [{ kind: "item", itemId: roller.id, quantity: "40" }],
    idempotencyKey: "docs-shots-KM-4519",
  });

  // --------------------------------------------------------------- service
  await press.call("PATCH", `${service}/settings`, {
    jobProjectId: projects[0].id,
    defaultBillRate: "85",
  });
  const unit = (customer, part, serialNumber, days) =>
    press.call("POST", `${service}/units`, {
      customerId: customer.id,
      itemId: part.id,
      serialNumber,
      shippedOn: inDays(-days),
    });
  const sealer = await unit(harrow, machine, "PM200-0418", 200);
  const oldPrinter = await unit(harrow, printer, "LP40-1187", 500);
  const yearly = await unit(lindqvist, machine, "PM200-0391", 300);
  const returned = await unit(harrow, printer, "LP40-1204", 90);

  const job = (fields) =>
    go(`${service}/jobs`, {
      projectId: projects[0].id,
      customerId: harrow.id,
      ...fields,
    });
  const main = await job({
    title: JOB_TITLES.main,
    unitId: sealer.id,
    problem: "The sealer stops every few minutes and the film tears.",
    workSite: "customer_site",
    priority: "high",
    dueDate: inDays(2),
    assigneeIds: [press.id, priya.id],
  });
  await press.call("POST", `${service}/jobs/${main.id}/start`, {});
  await press.call("PUT", `${service}/jobs/${main.id}/work`, {
    findings:
      "One heater cartridge of the sealing jaw is burnt out; the other runs too hot.",
  });
  await go(`${service}/jobs/${main.id}/parts`, {
    kind: "part",
    description: "Heater cartridge, 230 V",
    quantity: "2",
    unitPrice: "48.00",
    fromStock: false,
  });

  const estimateJob = await job({
    title: JOB_TITLES.estimate,
    unitId: oldPrinter.id,
    problem: "Labels come out smeared on the left side.",
    workSite: "depot",
    billing: "time_materials",
    dueDate: inDays(6),
    assigneeIds: [priya.id],
  });
  await press.call("PUT", `${service}/jobs/${estimateJob.id}/estimate`, {
    lines: [
      {
        kind: "labour",
        description: "Strip, clean and test",
        quantity: "2.5",
        unitPrice: "85.00",
      },
      {
        kind: "part",
        description: "Print head",
        quantity: "1",
        unitPrice: "210.00",
      },
      {
        kind: "charge",
        description: "Cleaning kit",
        quantity: "1",
        unitPrice: "25.00",
      },
    ],
  });
  await go(`${service}/jobs/${estimateJob.id}/estimate/send`, {
    expiresInDays: 1,
  });

  const yearlyJob = await job({
    title: JOB_TITLES.yearly,
    customerId: lindqvist.id,
    unitId: yearly.id,
    coverage: "contract",
    workSite: "customer_site",
    dueDate: inDays(-2),
    assigneeIds: [press.id],
  });

  const done = await job({
    title: JOB_TITLES.done,
    unitId: sealer.id,
    workSite: "customer_site",
    dueDate: inDays(-6),
    assigneeIds: [priya.id],
  });
  await press.call("POST", `${service}/jobs/${done.id}/start`, {});
  await go(`${service}/jobs/${done.id}/complete`, {
    resolution: "Fitted a new belt and set its tension.",
    signedByName: "Maren Holt",
  });

  for (const [jobId, userId, day, hours] of [
    [main.id, press.id, inDays(0), "3"],
    [estimateJob.id, priya.id, inDays(1), "2"],
    [yearlyJob.id, press.id, inDays(2), "4"],
  ]) {
    await press.call("POST", `${service}/dispatch/visits`, {
      jobId,
      userId,
      day,
      hours,
    });
  }

  // --------------------------------------------------------------- returns
  const rma = await go(`${service}/returns`, {
    customerId: harrow.id,
    reference: RETURN_REFERENCE,
    siteId: site.id,
    lines: [
      { unitId: returned.id, reason: "Prints nothing after a power cut." },
      {
        description: "Spare sealing jaws",
        quantity: "2",
        reason: "Wrong size sent.",
      },
    ],
  });
  await go(`${service}/returns/${rma.id}/authorize`, {});
  const { lines: returnLines } = await press.get(
    `${service}/returns/${rma.id}`,
  );
  await go(`${service}/returns/${rma.id}/receive`, {
    siteId: site.id,
    jobProjectId: projects[0].id,
    lines: returnLines.map((line, index) => ({
      lineId: line.id,
      quantity: line.quantity,
      to: index === 0 ? "repair" : "hold",
    })),
    idempotencyKey: `docs-shots-receive-${RETURN_REFERENCE}`,
  });
  await go(`${service}/returns/${rma.id}/lines/${returnLines[1].id}/decide`, {
    disposition: "credit",
    note: "Credit note to follow with the next invoice.",
    idempotencyKey: `docs-shots-decide-${RETURN_REFERENCE}`,
  });

  return {
    customer: harrow.id,
    priceList: priceList.id,
    quote: quote.id,
    order: order.id,
    invoice: invoice.id,
    job: main.id,
    estimateJob: estimateJob.id,
    unit: sealer.id,
    return: rma.id,
  };
}
