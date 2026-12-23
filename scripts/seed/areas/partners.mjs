// Suppliers and customers with contacts, addresses, prices and terms, and
// the work projects the plant modules put their tasks in.

import { day } from "../lib/dates.mjs";
import { makeProject } from "../lib/work.mjs";

export const title = "Suppliers and customers";

const mail = (who, company) => `${who}@${company}.example`;

// key: { name, …, stage: approved | pending | draft | inactive, items: [item, price breaks, lead days, min] }
const SUPPLIERS = {
  foundry: {
    name: "Ironvale Foundry",
    slug: "ironvale",
    contact: ["Petra Holm", "Sales desk"],
    city: "Ironvale",
    terms: "30 days",
    leadTimeDays: 28,
    items: [
      [
        "casting",
        [
          ["1", "41.00"],
          ["50", "38.50"],
          ["200", "35.90"],
        ],
        28,
        "10",
      ],
    ],
  },
  motors: {
    name: "Brandel Motors",
    slug: "brandel",
    contact: ["Jonas Fehr", "Account manager"],
    city: "Brandel",
    terms: "30 days",
    leadTimeDays: 14,
    items: [
      [
        "motor",
        [
          ["1", "118.00"],
          ["20", "112.00"],
          ["100", "104.50"],
        ],
        14,
        "5",
      ],
    ],
  },
  seals: {
    name: "Sealwright & Co",
    slug: "sealwright",
    contact: ["Aisha Noor", "Technical sales"],
    city: "Port Merrin",
    terms: "14 days, 2 %",
    leadTimeDays: 10,
    items: [
      [
        "seal",
        [
          ["1", "15.10"],
          ["50", "14.20"],
        ],
        10,
        "10",
      ],
      [
        "oring",
        [
          ["100", "0.42"],
          ["1000", "0.31"],
        ],
        5,
        "100",
      ],
    ],
  },
  fasteners: {
    name: "Northgate Fasteners",
    slug: "northgate-fasteners",
    contact: ["Colin Reed", "Orders"],
    city: "Northgate",
    terms: "30 days",
    leadTimeDays: 3,
    items: [
      [
        "bolt",
        [
          ["500", "0.11"],
          ["5000", "0.08"],
        ],
        3,
        "500",
      ],
      [
        "bearing",
        [
          ["10", "4.10"],
          ["100", "3.90"],
        ],
        5,
        "10",
      ],
      ["wrench", [["1", "145.00"]], 7, "1"],
      [
        "cutter",
        [
          ["1", "28.00"],
          ["10", "25.00"],
        ],
        3,
        "1",
      ],
    ],
  },
  metal: {
    name: "Merrow Metals",
    slug: "merrow-metals",
    contact: ["Freya Lund", "Inside sales"],
    city: "Merrow",
    terms: "60 days",
    leadTimeDays: 7,
    items: [
      [
        "steel",
        [
          ["10", "9.80"],
          ["100", "8.90"],
        ],
        7,
        "10",
      ],
      [
        "alu",
        [
          ["50", "6.40"],
          ["500", "5.85"],
        ],
        7,
        "50",
      ],
      [
        "frame",
        [
          ["1", "99.00"],
          ["10", "96.00"],
        ],
        21,
        "2",
      ],
    ],
  },
  coatings: {
    name: "Lumen Coatings",
    slug: "lumen-coatings",
    contact: ["Bea Montrose", "Customer service"],
    city: "East Fallow",
    terms: "30 days",
    leadTimeDays: 6,
    items: [
      [
        "paint",
        [
          ["5", "18.00"],
          ["25", "16.20"],
        ],
        6,
        "5",
      ],
      ["oil", [["20", "4.10"]], 4, "20"],
      ["grease", [["1", "12.00"]], 4, "1"],
    ],
  },
  controls: {
    name: "Kestrel Controls",
    slug: "kestrel-controls",
    contact: ["Rohan Pell", "Project sales"],
    city: "Kestrel Bay",
    terms: "30 days",
    leadTimeDays: 35,
    items: [
      [
        "control",
        [
          ["1", "255.00"],
          ["10", "240.00"],
        ],
        35,
        "1",
      ],
    ],
  },
  plating: {
    name: "Quayside Plating",
    slug: "quayside-plating",
    contact: ["Milo Tarrant", "Workshop"],
    city: "Quayside",
    terms: "14 days",
    leadTimeDays: 5,
    items: [],
  },
  crates: {
    name: "Pennyroyal Crates",
    slug: "pennyroyal",
    contact: ["Ivy Pennock", "Owner"],
    city: "Pennyroyal",
    terms: "On delivery",
    leadTimeDays: 8,
    state: "pending",
    items: [
      [
        "crate",
        [
          ["10", "11.50"],
          ["100", "9.80"],
        ],
        8,
        "10",
      ],
      ["label", [["100", "0.35"]], 5, "100"],
    ],
  },
  brokers: {
    name: "Old Harbour Metals",
    slug: "old-harbour-metals",
    contact: ["Office", "Sales"],
    city: "Old Harbour",
    terms: "Prepaid",
    leadTimeDays: 30,
    state: "inactive",
    items: [],
  },
};

const CUSTOMERS = {
  water: {
    name: "Alder Valley Water",
    slug: "alder-valley-water",
    type: "Utility",
    contact: ["Clara Voss", "buyer"],
    more: [
      ["Henrik Dahl", "engineering"],
      ["Accounts", "accounts"],
    ],
    city: "Alder Valley",
    days: 30,
    status: "active",
  },
  dairy: {
    name: "Brightmoor Dairy",
    slug: "brightmoor-dairy",
    type: "Food",
    contact: ["Tilda Moor", "buyer"],
    more: [["Jon Ash", "service"]],
    city: "Brightmoor",
    days: 14,
    status: "active",
  },
  tools: {
    name: "Corrin Machine Tools",
    slug: "corrin-machine-tools",
    type: "Machine builder",
    contact: ["Edda Kroll", "buyer"],
    more: [["Goods in", "receiving"]],
    city: "Corrin",
    days: 45,
    status: "active",
  },
  brewery: {
    name: "Delwick Brewery",
    slug: "delwick-brewery",
    type: "Food",
    contact: ["Oskar Wren", "engineering"],
    more: [],
    city: "Delwick",
    days: 30,
    status: "active",
  },
  cooling: {
    name: "Eastfen Cooling",
    slug: "eastfen-cooling",
    type: "Machine builder",
    contact: ["Lena Farrow", "buyer"],
    more: [],
    city: "Eastfen",
    days: 30,
    status: "prospect",
  },
  farms: {
    name: "Farrow and Pike Farms",
    slug: "farrow-pike",
    type: "Farming",
    contact: ["Will Pike", "buyer"],
    more: [],
    city: "Pikes Hollow",
    days: 14,
    status: "on_hold",
    note: "Two invoices are more than 60 days late.",
  },
  laundry: {
    name: "Glasswing Laundries",
    slug: "glasswing",
    type: "Service",
    contact: ["Reception", "buyer"],
    more: [],
    city: "Glasswing",
    days: 30,
    status: "inactive",
    note: "Closed last year.",
  },
};

const PRICES = {
  cp200: [
    ["1", "690.00"],
    ["5", "655.00"],
    ["20", "610.00"],
  ],
  cp300: [
    ["1", "920.00"],
    ["5", "880.00"],
  ],
  bs400: [
    ["1", "2450.00"],
    ["3", "2290.00"],
  ],
  filter: [
    ["1", "64.00"],
    ["20", "56.00"],
  ],
  impeller: [["1", "78.00"]],
  sealkit: [
    ["1", "34.00"],
    ["10", "29.00"],
  ],
  overhaul: [["1", "95.00"]],
};

export async function run(ctx) {
  await workProjects(ctx);

  await ctx.scene("purchasing.settings", async (s) => {
    const buy = `/purchasing/${ctx.id}`;
    await s.patch("elena", `${buy}/settings`, {
      supplierStages: ["Prototype", "Regular", "Main supplier"],
      overReceiptTolerancePct: "5",
      requireApprovedSupplier: false,
      defaultTerms: "Please send one delivery note per order.",
    });
    await s.post("elena", `${buy}/requests/setup`);
  });
  for (const [key, spec] of Object.entries(SUPPLIERS)) {
    await ctx.scene(`supplier.${key}`, async (s) => {
      const root = `/purchasing/${ctx.id}/suppliers`;
      const supplier = await s.post("ines", root, {
        name: spec.name,
        stage:
          spec.items.length > 2
            ? "Main supplier"
            : spec.items.length
              ? "Regular"
              : "Prototype",
        currency: "EUR",
        website: `https://${spec.slug}.example`,
        phone: "+44 1632 960200",
        email: mail("orders", spec.slug),
        paymentTerms: spec.terms,
        incoterm: "DAP",
        leadTimeDays: spec.leadTimeDays,
        accountNumber: `FH-${key.length}${spec.leadTimeDays}`,
      });
      const contact = await s.post("ines", `${root}/${supplier.id}/contacts`, {
        name: spec.contact[0],
        role: spec.contact[1],
        email: mail(spec.contact[0].split(" ")[0].toLowerCase(), spec.slug),
        isDefault: true,
      });
      await s.post("ines", `${root}/${supplier.id}/locations`, {
        name: "Main site",
        addressLine1: "1 Works Lane",
        city: spec.city,
        country: "GB",
        isDefault: true,
      });
      for (const [item, prices, leadTimeDays, minOrderQuantity] of spec.items) {
        const row = await s.post("ines", `${root}/${supplier.id}/items`, {
          itemId: ctx.need(`item.${item}`).id,
          supplierPartNumber: `${spec.slug.slice(0, 3).toUpperCase()}-${item.toUpperCase()}`,
          minOrderQuantity,
          leadTimeDays,
          preferred: true,
        });
        await s.put("ines", `${root}/${supplier.id}/items/${row.id}/prices`, {
          prices: prices.map(([minQuantity, unitPrice]) => ({
            minQuantity,
            unitPrice,
            currency: "EUR",
          })),
        });
      }
      if (spec.state !== "draft") {
        await s.post("ines", `${root}/${supplier.id}/status`, {
          action: "submit",
        });
      }
      if (spec.state !== "pending") {
        await s.post("elena", `${root}/${supplier.id}/status`, {
          action: "approve",
          note: "Papers are complete.",
        });
      }
      if (spec.state === "inactive") {
        await s.post("ines", `${root}/${supplier.id}/status`, {
          action: "deactivate",
          note: "No orders for two years.",
        });
      }
      return { id: supplier.id, contactId: contact.id };
    });
  }
  await ctx.scene("supplier.plating.process", (s) =>
    s.put(
      "ines",
      `/purchasing/${ctx.id}/suppliers/${ctx.need("supplier.plating").id}/processes/${ctx.need("processes").plating}`,
      {
        unitPrice: "2.40",
        minimumPrice: "45.00",
        currency: "EUR",
        leadDays: 5,
      },
    ),
  );

  await ctx.scene("prices", async (s) => {
    const root = `/customers/${ctx.id}/price-lists`;
    const standard = await s.post("marcus", root, {
      name: "Standard",
      currency: "EUR",
      isDefault: true,
    });
    for (const [item, breaks] of Object.entries(PRICES)) {
      await s.put(
        "marcus",
        `${root}/${standard.id}/items/${ctx.need(`item.${item}`).id}`,
        {
          breaks: breaks.map(([minQuantity, unitPrice]) => ({
            minQuantity,
            unitPrice,
          })),
        },
      );
    }
    const builders = await s.post("marcus", root, {
      name: "Machine builders",
      currency: "EUR",
      customerType: "Machine builder",
      validFrom: day(-200),
    });
    await s.put(
      "marcus",
      `${root}/${builders.id}/items/${ctx.need("item.cp200").id}`,
      {
        breaks: [
          { minQuantity: "1", unitPrice: "640.00" },
          { minQuantity: "10", unitPrice: "598.00" },
        ],
      },
    );
    await s.put(
      "marcus",
      `${root}/${builders.id}/items/${ctx.need("item.filter").id}`,
      {
        breaks: [{ minQuantity: "1", unitPrice: "58.00" }],
      },
    );
    return { standard: standard.id, builders: builders.id };
  });
  for (const [key, spec] of Object.entries(CUSTOMERS)) {
    await ctx.scene(`customer.${key}`, async (s) => {
      const root = `/customers/${ctx.id}/customers`;
      const customer = await s.post("marcus", root, {
        name: spec.name,
        type: spec.type,
        ownerId: ctx.uid("marcus"),
        currency: "EUR",
        paymentTerms: `${spec.days} days`,
        paymentDays: spec.days,
        incoterm: "DAP",
        carrier: "Hollow Freight",
        email: mail("office", spec.slug),
        phone: "+44 1632 960300",
        website: `https://${spec.slug}.example`,
        taxPercent: "20",
        priceListId:
          spec.type === "Machine builder" ? ctx.need("prices").builders : null,
        status: spec.status === "prospect" ? "prospect" : "active",
        contact: {
          name: spec.contact[0],
          role: spec.contact[1],
          email: mail(spec.contact[0].split(" ")[0].toLowerCase(), spec.slug),
          isPrimary: true,
        },
        address: {
          name: "Head office",
          line1: "5 Market Street",
          city: spec.city,
          postalCode: "AV2 7QT",
          country: "GB",
          isShipTo: true,
          isBillTo: true,
        },
      });
      for (const [name, role] of spec.more) {
        await s.post("marcus", `${root}/${customer.id}/contacts`, {
          name,
          role,
          email: mail(name.split(" ")[0].toLowerCase(), spec.slug),
        });
      }
      if (spec.status === "on_hold" || spec.status === "inactive") {
        await s.post("marcus", `${root}/${customer.id}/status`, {
          status: spec.status,
          note: spec.note,
        });
      }
      return { id: customer.id };
    });
  }
  await ctx.scene("customer.details", async (s) => {
    const root = `/customers/${ctx.id}/customers`;
    const water = ctx.need("customer.water").id;
    await s.post("marcus", `${root}/${water}/addresses`, {
      name: "Pump station north",
      line1: "Reservoir Road",
      city: "Alder Valley",
      postalCode: "AV4 1RR",
      country: "GB",
      isShipTo: true,
    });
    await s.put(
      "marcus",
      `${root}/${water}/part-numbers/${ctx.need("item.cp200").id}`,
      {
        partNumber: "AVW-77120",
        description: "Coolant pump, small",
      },
    );
    await s.post(
      "marcus",
      `/workspace/${ctx.id}/records/customer/${water}/comments`,
      {
        content: "Clara prefers a call before 10:00.",
      },
    );
  });
}

/** The projects behind the plant modules: every order there is also a task. */
async function workProjects(ctx) {
  const on = {
    viewsEnabled: true,
    pagesEnabled: true,
    timeTrackingEnabled: true,
    intakeEnabled: true,
    inspectionsEnabled: true,
  };
  await makeProject(ctx, "plant", {
    name: "Plant floor",
    slug: "PLT",
    icon: "Factory",
    description: "Work orders and everything around them.",
    lead: "maya",
    features: { ...on, cyclesEnabled: false, updatesEnabled: true },
  });
  await makeProject(ctx, "mnt", {
    name: "Maintenance",
    slug: "MNT",
    icon: "Wrench",
    description: "Repairs, planned service and machine checks.",
    lead: "viktor",
    features: on,
  });
  await makeProject(ctx, "qms", {
    name: "Quality",
    slug: "QA",
    icon: "ShieldCheck",
    description: "Problems, their causes and what we do about them.",
    lead: "hana",
    features: on,
  });
  await makeProject(ctx, "svc", {
    name: "Customer service",
    slug: "SVC",
    icon: "Headphones",
    description: "Visits, repairs and returns.",
    lead: "viktor",
    features: on,
  });
  await ctx.scene("plant.settings", async (s) => {
    await s.patch("elena", `/production/${ctx.id}/settings`, {
      defaultProjectId: ctx.need("project.plant").id,
      defaultSiteId: ctx.need("sites").plant,
      requireStopReason: true,
      finishShort: "warn",
      startEarly: "warn",
    });
    for (const [kind, name] of [
      ["scrap", "Out of tolerance"],
      ["scrap", "Casting flaw"],
      ["scrap", "Scratch in the coating"],
      ["rework", "Coat again"],
      ["rework", "Leak at the seal"],
      ["stop", "Tool change"],
      ["stop", "Waiting for material"],
      ["stop", "Machine fault"],
    ]) {
      await s.try(`the reason ${name}`, () =>
        s.post("elena", `/production/${ctx.id}/reasons`, { kind, name }),
      );
    }
    await s.put("elena", `/maintenance/workspace/${ctx.id}/settings`, {
      requestProjectId: ctx.need("project.mnt").id,
    });
    await s.patch("elena", `/quality/workspace/${ctx.id}/settings`, {
      dueSoonDays: 30,
      calibrationProjectId: ctx.need("project.qms").id,
    });
  });
}
