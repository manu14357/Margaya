/**
 * More fictional plant records for the docs screenshots: budgets, expenses
 * and exports, risks, failure analyses, a ballooned drawing, controlled
 * documents, NCRs, a formula and compliance declarations, label designs and
 * printers, handling units, a batch and material requests, contractors and
 * ideas, record fields, tags and files.
 *
 * LOCAL DEVELOPMENT ONLY. Import the spec files that make the items, orders
 * and suppliers first. Each record is looked up before it is made, so a run
 * that stopped half way can simply be repeated.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../press/seed-demo.mjs";
import { acknowledged } from "./lib.mjs";

/** `YYYY-MM-DD`, days from today. */
export const day = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** The first list in an answer, whatever its name. */
const listOf = (answer) =>
  Array.isArray(answer)
    ? answer
    : (Object.values(answer ?? {}).find(Array.isArray) ?? []);

/** Every task of a project, by its title. */
async function tasksByTitle(session, projectId) {
  const board = await session.get(`/task/tasks/${projectId}`);
  const columns = board.data?.columns ?? board.columns ?? [];
  const found = new Map();
  for (const column of columns) {
    for (const task of column.tasks ?? []) found.set(task.title, task.id);
  }
  return found;
}

let ready;
/** Makes the records once per run, however many spec files ask. */
export function ensurePlantDetails() {
  ready ??= make();
  return ready;
}

async function make() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const people = {
    press,
    priya,
    jonas: await signIn(DEMO_USERS.jonas),
    theo: await signIn(DEMO_USERS.theo),
    sofia: await signIn(DEMO_USERS.sofia),
  };
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  // The intro cards would push the records out of the picture; the shots that
  // show one put it back in the browser.
  await press.call("PATCH", "/user/preferences", {
    dismissedModuleIntros: INTROS,
  });

  const itemNamed = async (name) => {
    const { items } = await press.get(`/items/workspace/${id}`, {
      q: name,
      limit: 50,
    });
    const found = items.find((entry) => entry.name === name);
    if (!found) throw new Error(`The demo item "${name}" is missing`);
    return found;
  };
  const projects = await press.get("/project", {
    workspaceId: id,
    includeArchived: "true",
  });
  const project = (name) => {
    const found = projects.find((entry) => entry.name === name);
    if (!found) throw new Error(`The demo project "${name}" is missing`);
    return found;
  };
  const [site] = await press.get(`/workspace/${id}/sites`);
  const base = { press, people, id, itemNamed, project, site };

  const demo = { workspace, site };
  for (const [name, step] of Object.entries(STEPS)) {
    try {
      Object.assign(demo, await step(base, demo));
    } catch (error) {
      // One area must not keep the others from their pictures; its own shots
      // then fail and say so.
      console.warn(`  plant details, ${name}: ${error.message.slice(0, 400)}`);
    }
  }
  return demo;
}

const INTROS = [
  "quality",
  "maintenance",
  "costing",
  "items",
  "inventory",
  "purchasing",
  "lots",
  "production",
  "scheduling",
  "sales",
  "service",
  "people",
  "planning",
  "training",
  "configurator",
];

const STEPS = {
  items: ensureItems,
  costing: ensureCosting,
  buying: ensureBuying,
  risks: ensureRisks,
  fmea: ensureFmea,
  documents: ensureDocuments,
  issues: ensureIssues,
  gauges: ensureGauges,
  measurements: ensureMeasurements,
  drawing: ensureDrawing,
  configurator: ensureConfigurator,
  formula: ensureFormula,
  training: ensureTraining,
  printing: ensurePrinting,
  floor: ensureFloor,
  records: ensureRecords,
  people: ensurePeopleExtras,
};

/** Categories, and most items released, as in a plant that is running. */
async function ensureItems({ press, id }) {
  const path = `/items/workspace/${id}`;
  const known = listOf(await press.get(`${path}/categories`));
  const CATEGORIES = [
    ["Bought parts", { defaultKind: "part", defaultSupply: "buy" }],
    ["Finished goods", { defaultKind: "part", defaultSupply: "make" }],
    ["Packaging", { defaultKind: "consumable", defaultSupply: "buy" }],
    ["Raw material", { defaultKind: "material", defaultSupply: "buy" }],
  ];
  const category = {};
  for (const [name, extra] of CATEGORIES) {
    const found =
      known.find((entry) => entry.name === name) ??
      (await press.call("POST", `${path}/categories`, { name, ...extra }));
    category[name] = found.id ?? found.category?.id;
  }
  const { items } = await press.get(path, { limit: 100 });
  const belongs = (item) => {
    if (item.kind === "material") return "Raw material";
    if (item.kind === "consumable") return "Packaging";
    return item.supply === "make" ? "Finished goods" : "Bought parts";
  };
  for (const [name, categoryId] of Object.entries(category)) {
    const itemIds = items
      .filter(
        (item) =>
          !(item.categoryId ?? item.category?.id) && belongs(item) === name,
      )
      .map((item) => item.id);
    if (itemIds.length === 0) continue;
    await acknowledged(press, "POST", `${path}/bulk-update`, {
      itemIds,
      categoryId,
    });
  }
  // The newest stay drafts, so both states show in the list.
  for (const item of items.filter((entry) => entry.supply === "buy")) {
    if ((item.revisionStatus ?? item.status) !== "draft") continue;
    await acknowledged(press, "POST", `/items/item/${item.id}/release`, {});
  }
  // What one of each bought item costs, so stock and roll-ups have a value.
  const COSTS = {
    "Shipping carton 400 x 300": "0.62",
    "Pallet wrap, clear": "8.40",
    "Packing tape, 50 mm": "1.15",
    "Thermal labels, 100 x 50": "6.80",
    "Corner protectors": "0.18",
    "Conveyor roller, 50 mm": "11.20",
    "Drive belt, 1200 mm": "9.75",
    "Gearbox, small": "148.00",
    "Shaft seal kit, 32 mm": "6.30",
    "Pump housing casting": "38.50",
    "Hydraulic oil HLP 46, 5 l": "21.90",
    "Seal set, press cylinder": "44.00",
    "Steel bar, 20 mm": "4.10",
  };
  for (const [name, unitCost] of Object.entries(COSTS)) {
    const item = items.find((entry) => entry.name === name);
    if (!item) continue;
    const { cost } = await press.get(`/items/item/${item.id}/cost`);
    if (cost?.unitCost) continue;
    await press.call("PUT", `/items/item/${item.id}/cost`, { unitCost });
  }
  const rolledUp = (answer) =>
    listOf(answer).some((entry) => entry.materialMinor > 0);
  for (const name of ["Pump housing, sealed", "Guide roller, coated"]) {
    const item = items.find((entry) => entry.name === name);
    const rollups = `/items/item/${item.id}/cost-rollups`;
    if (rolledUp(await press.get(rollups))) continue;
    // What one of each bought part costs is typed in before the roll-up.
    const parts = [
      ["Roller tube, steel 60 mm", 1420],
      ["Coating compound", 960],
      ["End cap, 60 mm", 115],
      ["Pump housing casting", 3850],
      ["Shaft seal kit, 32 mm", 630],
    ];
    await press.call("POST", rollups, {
      lotSize: 24,
      assumedCosts: parts.map(([part, unitCostMinor]) => ({
        itemId: items.find((entry) => entry.name === part).id,
        unitCostMinor,
      })),
    });
  }
  return {};
}

// ------------------------------------------------------------------ costing

async function ensureCosting({ press, people, id, project }) {
  const costing = `/costing/workspace/${id}`;
  const known = listOf(await press.get(`${costing}/rates`));
  const RATES = [
    ["bill", "default", null, 7500, "Standard hourly price"],
    ["labour", "member", people.priya.id, 3900, "Senior engineer"],
    ["labour", "member", people.jonas.id, 3300, null],
    ["bill", "member", people.priya.id, 9800, "Senior engineer"],
  ];
  for (const [kind, subjectType, subjectId, rateMinor, note] of RATES) {
    if (
      known.some(
        (rate) =>
          rate.kind === kind &&
          rate.subjectType === subjectType &&
          (rate.subjectId ?? null) === subjectId,
      )
    )
      continue;
    await press.call("POST", `${costing}/rates`, {
      kind,
      subjectType,
      subjectId,
      rateMinor,
      validFrom: day(-120),
      note,
    });
  }

  const BUDGETS = {
    "Website relaunch": [2_400_000, 1_800_000, 600_000, 480],
    "Mobile app": [3_600_000, 3_000_000, 600_000, 760],
    Production: [1_250_000, 400_000, 100_000, 120],
    "Field service": [180_000, 120_000, 60_000, 40],
    Hiring: [60_000, 40_000, 20_000, 24],
    "Plant maintenance": [900_000, 500_000, 400_000, 200],
  };
  for (const [name, [total, labour, expense, hours]] of Object.entries(
    BUDGETS,
  )) {
    await press.call("PUT", `/costing/project/${project(name).id}/budget`, {
      budgets: [
        { kind: "total", amountMinor: total, minutes: hours * 60 },
        { kind: "labour", amountMinor: labour },
        { kind: "expense", amountMinor: expense },
      ],
    });
  }

  // Three weeks of work on two projects, so their pages show real costs.
  const WORK = {
    "Website relaunch": [
      ["Build the customer stories section", people.priya, "Layout and copy"],
      ["Lazy-load images below the fold", people.jonas, "Image loading"],
      ["Set up cookie-less analytics", people.jonas, "Analytics events"],
    ],
    "Mobile app": [
      ["Offline mode for task lists", people.priya, "Offline sync"],
      ["Push notification preferences", people.jonas, "Settings screen"],
    ],
  };
  for (const [name, jobs] of Object.entries(WORK)) {
    const tasks = await tasksByTitle(press, project(name).id);
    for (const [index, [title, person, description]] of jobs.entries()) {
      const taskId = tasks.get(title);
      if (!taskId) continue;
      const logged = await press.get(`/time-entry/task/${taskId}`);
      if (listOf(logged).some((entry) => entry.description === description)) {
        continue;
      }
      for (let week = 0; week < 3; week += 1) {
        for (let weekday = 0; weekday < 3; weekday += 1) {
          const start = Date.parse(
            `${day(-20 + week * 7 + weekday + index)}T07:30:00.000Z`,
          );
          if (start > Date.now()) continue;
          const hours = 5 + ((week + weekday + index) % 3);
          await person.call("POST", "/time-entry", {
            taskId,
            startTime: new Date(start).toISOString(),
            endTime: new Date(start + hours * 3_600_000).toISOString(),
            description,
            billable: name === "Mobile app",
          });
        }
      }
    }
  }

  // Priya claims, Elena decides: nobody approves their own claim.
  const EXPENSES = [
    ["Website relaunch", "Usability test vouchers", 32_000, -12, "approve"],
    ["Website relaunch", "Photo day, plant and team", 118_000, -9, "approve"],
    [
      "Field service",
      "Train to the Brannock Dairy visit",
      8_640,
      -6,
      "approve",
    ],
    ["Plant maintenance", "Hydraulic hose set", 21_450, -4, "approve"],
    ["Production", "Plug gauge, 25 H7", 14_800, -3, null],
    ["Field service", "Hotel, two nights in Leeds", 23_800, -2, null],
    ["Mobile app", "Second test phone", 64_900, -8, "reject"],
  ];
  const claimed = listOf(await press.get(`${costing}/expenses`));
  for (const [name, description, amountMinor, offset, decision] of EXPENSES) {
    if (claimed.some((entry) => entry.description === description)) continue;
    const expense = await acknowledged(
      people.priya,
      "POST",
      `/costing/project/${project(name).id}/expenses`,
      {
        kind: name === "Plant maintenance" ? "material" : "expense",
        description,
        amountMinor,
        entryDate: day(offset),
        billable: name === "Field service",
      },
    );
    if (decision) {
      await acknowledged(
        press,
        "POST",
        `/costing/expense/${expense.id}/${decision}`,
        {
          ...(decision === "reject"
            ? { note: "One test phone is enough for this release." }
            : {}),
        },
      );
    }
  }
  if (listOf(await press.get(`${costing}/exports`)).length === 0) {
    await acknowledged(press, "POST", `${costing}/exports`, {
      from: day(-60),
      to: day(-30),
      format: "summary",
    });
    await acknowledged(press, "POST", `${costing}/exports`, {
      from: day(-30),
      to: day(0),
      format: "detail",
    });
  }
  await acknowledged(press, "PUT", `${costing}/settings`, {
    accountCodes: {
      labour: "5100",
      machine: "5120",
      overhead: "5190",
      expense: "6400",
      material: "5000",
    },
  });
  return { costedProject: project("Website relaunch").id };
}

// ------------------------------------------------------------------- buying

async function ensureBuying({ press, people, id, itemNamed, site }) {
  const purchasing = `/purchasing/${id}`;
  // What people asked for; an admin turns it into orders.
  const asked = await press.get(`${purchasing}/requests`);
  if (!asked.project) {
    await press.call("POST", `${purchasing}/requests/setup`, {});
  }
  const REQUESTS = [
    ["jonas", "Cutting oil for the tube saw", "Cutting oil, 20 l drum", "2", 6],
    ["theo", "Gloves for the late shift", "Safety gloves, size 9", "40", 12],
    ["sofia", "New label rolls", "Thermal labels, 100 x 50", "12", 3],
  ];
  for (const [who, title, name, quantity, due] of REQUESTS) {
    if ((asked.requests ?? []).some((entry) => entry.title === title)) continue;
    const item = await itemNamed(name);
    await acknowledged(people[who], "POST", `${purchasing}/requests`, {
      title,
      neededBy: day(due),
      items: [{ itemId: item.id, quantity }],
    });
  }

  // Two bills that cost a little more than the goods were received at, one
  // of them paid.
  const { orders } = await press.get(`${purchasing}/orders`, { limit: 50 });
  const bills = `/finance/workspace/${id}/bills`;
  const { bills: known } = await press.get(bills);
  const BILLS = [
    ["Brightwell Industrial Supply", "BIS-20771", 1.06, true],
    ["Calder Workshop Goods", "CW-INV-70988", 0.97, false],
  ];
  for (const [supplier, reference, factor, paid] of BILLS) {
    let bill = known.find((entry) => entry.supplierReference === reference);
    if (!bill) {
      const order = orders.find(
        (entry) =>
          entry.supplier.name === supplier && entry.status === "received",
      );
      if (!order) continue;
      const made = await press.call("POST", bills, {
        supplierId: order.supplier.id,
        supplierReference: reference,
        billDate: day(-9),
        dueDate: day(21),
        orderIds: [order.id],
      });
      bill = await press.get(`${bills}/${(made.bill ?? made).id}`);
      const [first] = bill.lines;
      await press.call("PATCH", `${bills}/${bill.id}/lines/${first.id}`, {
        unitPrice: (Number(first.unitPrice) * factor).toFixed(2),
      });
    }
    if (!["draft", "matched"].includes(bill.status)) continue;
    await press.call("POST", `${bills}/${bill.id}/match`, {});
    // Nobody approves a bill they entered.
    await people.priya.call("POST", `${bills}/${bill.id}/approve`, {
      overrideReason: "New price list, agreed by phone",
    });
    if (paid) {
      await press.call("POST", `${bills}/${bill.id}/paid`, { paidOn: day(-1) });
    }
  }

  // Goods that go back to the supplier.
  const { returns } = await press.get(`${purchasing}/returns`);
  if (returns.length === 0) {
    const tape = await itemNamed("Packing tape, 50 mm");
    const order = orders.find(
      (entry) =>
        entry.supplier.name === "Brightwell Industrial Supply" &&
        entry.status === "received",
    );
    const stock = await press.get(`/inventory/${id}/stock/items/${tape.id}`);
    await press.call("POST", `${purchasing}/returns`, {
      supplierId: order.supplier.id,
      siteId: site.id,
      reason: "The glue does not hold on cold cartons",
      supplierRma: "RMA-5512",
      lines: [
        {
          itemId: tape.id,
          quantity: "24",
          binId: stock.sites[0]?.bins[0]?.bin.id,
          reason: "Glue fails below 10 °C",
        },
      ],
    });
  }
  return {};
}

// ------------------------------------------------------------------ quality

async function ensureRisks({ press, people, id, itemNamed }) {
  const path = `/quality/workspace/${id}/risks`;
  const known = listOf(await press.get(path));
  const seal = await itemNamed("Shaft seal kit, 32 mm");
  const centers = listOf(
    await press.get(`/maintenance/workspace/${id}/work-centers`),
  );
  const booth = centers.find((entry) => entry.name === "Coating line 1");
  const RISKS = [
    {
      title: "Only one supplier for shaft seals",
      description:
        "Northgate Seals is the only approved source. A strike there stops the pump line within two weeks.",
      likelihood: 3,
      severity: 5,
      status: "mitigating",
      ownerId: people.priya.id,
      reviewDate: day(21),
      targetType: "item",
      itemId: seal.id,
    },
    {
      title: "Coating line stops in cold weather",
      description: "Below 12 °C the coating cures too slowly.",
      likelihood: 4,
      severity: 3,
      status: "open",
      ownerId: people.jonas.id,
      reviewDate: day(-3),
      ...(booth ? { targetType: "work_center", workCenterId: booth.id } : {}),
    },
    {
      title: "New press operators mix up seal kits",
      likelihood: 3,
      severity: 4,
      status: "open",
      ownerId: people.theo.id,
      reviewDate: day(14),
    },
    {
      title: "Paper travelers get lost between halls",
      likelihood: 2,
      severity: 2,
      status: "accepted",
      ownerId: people.press.id,
      reviewDate: day(60),
    },
    {
      title: "Offer pump rebuilds as a service",
      kind: "opportunity",
      likelihood: 4,
      severity: 4,
      status: "open",
      ownerId: people.sofia.id,
      reviewDate: day(30),
    },
  ];
  let risk;
  for (const body of RISKS) {
    const found =
      known.find((entry) => entry.title === body.title) ??
      (await press.call("POST", path, body));
    risk ??= found.id ?? found.risk?.id;
  }
  return { risk };
}

async function ensureFmea({ press, people, id, itemNamed }) {
  const path = `/quality/workspace/${id}/fmeas`;
  const TITLE = "Pressing in the shaft seal";
  const known = listOf(await press.get(path));
  const found = known.find((entry) => entry.title === TITLE);
  if (found) return { fmea: found.id };
  const pump = await itemNamed("Pump housing, sealed");
  const created = await press.call("POST", path, {
    title: TITLE,
    kind: "process",
    itemId: pump.id,
    ownerId: people.priya.id,
  });
  const fmea = created.id ?? created.fmea.id;
  const ROWS = [
    {
      failureMode: "Sealing lip torn",
      effect: "Pump leaks at the customer",
      cause: "Seal pressed in without the mounting sleeve",
      currentControls: "Leak test on every pump",
      severity: 8,
      occurrence: 4,
      detection: 3,
      recommendedAction: "Fix the sleeve to the press ram",
      revisedSeverity: 8,
      revisedOccurrence: 2,
      revisedDetection: 3,
    },
    {
      failureMode: "Seal sits too deep",
      effect: "Lip runs beside the shaft's hardened area",
      cause: "Press stop worn",
      currentControls: "Depth gauge, first piece",
      severity: 6,
      occurrence: 3,
      detection: 5,
      recommendedAction: "Check the stop every shift",
    },
    {
      failureMode: "Wrong seal kit",
      effect: "Seal hardens within weeks",
      cause: "Kits look alike",
      currentControls: "Scan of the kit's batch",
      severity: 7,
      occurrence: 2,
      detection: 2,
    },
  ];
  for (const [position, row] of ROWS.entries()) {
    await press.call("POST", `/quality/fmea/${fmea}/rows`, {
      ...row,
      position,
    });
  }
  return { fmea };
}

async function ensureDocuments({ press, people, id }) {
  const path = `/quality/workspace/${id}/controlled-documents`;
  const known = listOf(await press.get(path));
  const DOCUMENTS = [
    ["Handling nonconforming material", "procedure", people.priya.id],
    ["Incoming goods check sheet", "form", people.theo.id],
    ["Coating thickness for guide rollers", "specification", people.jonas.id],
    ["Quality policy", "policy", people.press.id],
  ];
  for (const [title, kind, ownerId] of DOCUMENTS) {
    if (known.some((entry) => entry.title === title)) continue;
    await press.call("POST", path, {
      title,
      kind,
      ownerId,
      changeSummary: "First issue",
    });
  }
  return {};
}

async function ensureIssues({ press, people, id, itemNamed, project }) {
  const path = `/quality/workspace/${id}`;
  const types = listOf(await press.get(`${path}/issue-types`));
  const type = async (name) => {
    let found = types.find((entry) => entry.name === name);
    if (!found) {
      found = await press.call("POST", `${path}/issue-types`, { name });
      types.push(found);
    }
    return found.id;
  };
  const known = listOf(await press.get(`${path}/issues`, { limit: 100 }));
  const titles = new Set(
    known.map((entry) => entry.title ?? entry.task?.title),
  );
  const roller = await itemNamed("Guide roller, coated");
  const sheet = await itemNamed("Steel sheet, 1.5 mm");
  const gearbox = await itemNamed("Gearbox, small");
  const ISSUES = [
    {
      title: "Coating too thin on 14 rollers",
      issueTypeId: await type("Surface finish"),
      severity: "major",
      source: "internal",
      quantity: 14,
      assigneeIds: [people.jonas.id],
      dueDate: `${day(2)}T12:00:00.000Z`,
      lines: [
        {
          itemId: roller.id,
          description: "Guide roller, coated",
          quantity: 14,
        },
      ],
      actions: [
        { kind: "containment", title: "Set the 14 rollers aside" },
        { kind: "root_cause", title: "Find out why the layer is too thin" },
        { kind: "corrective", title: "Add a wet-film check every hour" },
      ],
    },
    {
      title: "Rust spots on steel sheets",
      issueTypeId: await type("Material"),
      severity: "minor",
      source: "supplier",
      quantity: 6,
      assigneeIds: [people.theo.id],
      dueDate: `${day(8)}T12:00:00.000Z`,
      lines: [
        { itemId: sheet.id, description: "Steel sheet, 1.5 mm", quantity: 6 },
      ],
      actions: [
        { kind: "containment", title: "Sort the delivery" },
        { kind: "corrective", title: "Agree on oiled sheets" },
      ],
    },
    {
      title: "Gearbox runs loud at the customer",
      issueTypeId: await type("Function"),
      severity: "critical",
      source: "customer",
      quantity: 1,
      assigneeIds: [people.priya.id],
      dueDate: `${day(-1)}T12:00:00.000Z`,
      lines: [
        { itemId: gearbox.id, description: "Gearbox, small", quantity: 1 },
      ],
      actions: [
        { kind: "communication", title: "Tell the customer when we visit" },
        { kind: "verification", title: "Measure the noise after the change" },
      ],
    },
  ];
  for (const body of ISSUES) {
    if (titles.has(body.title)) continue;
    await press.call("POST", `${path}/issues`, {
      projectId: project("Production").id,
      ...body,
    });
  }
  const templates = listOf(await press.get(`${path}/issue-templates`));
  if (!templates.some((entry) => entry.name === "Damaged delivery")) {
    await press.call("POST", `${path}/issue-templates`, {
      name: "Damaged delivery",
      title: "Damaged delivery from ",
      source: "supplier",
      severity: "minor",
      issueTypeId: await type("Material"),
      lineDescription: "What arrived damaged",
      actions: [
        { kind: "containment", title: "Take photos and set it aside" },
        { kind: "communication", title: "Tell the supplier", dueInDays: 1 },
      ],
    });
  }
  return {};
}

async function ensureGauges({ press, id }) {
  const register = listOf(
    await press.get(`/asset-register/workspace/${id}`, { limit: 200 }),
  );
  const GAUGES = [
    ["CAL-03", "Digital caliper, 150 mm", 180, -200, "pass"],
    ["PLG-25", "Plug gauge, 25 H7", 365, -350, "pass"],
    ["THK-02", "Coating thickness gauge", 180, -20, "pass"],
    ["TRQ-07", "Torque wrench, 10 to 60 Nm", 365, -90, "fail"],
  ];
  let gauge;
  for (const [code, name, interval, last, result] of GAUGES) {
    let asset = register.find((entry) => entry.code === code);
    if (!asset) {
      asset = await press.call("POST", "/asset-register", {
        workspaceId: id,
        kind: "asset",
        name,
        code,
      });
    }
    await press.call("PUT", `/quality/gauge/${asset.id}`, {
      calibrationIntervalDays: interval,
    });
    const done = listOf(
      await press.get(`/quality/gauge/${asset.id}/calibrations`),
    );
    if (done.length === 0) {
      await press.call("POST", `/quality/gauge/${asset.id}/calibrations`, {
        calibratedAt: `${day(last)}T09:00:00.000Z`,
        result,
        performedByText: "Aire Valley Calibration",
        standardUsed: "Gauge block set GB-2",
        temperature: 20.4,
        humidity: 45,
        asFound: [
          { label: "Low", nominal: 10, reading: 10.004, unit: "mm" },
          { label: "High", nominal: 60, reading: 60.007, unit: "mm" },
        ],
        asLeft: [
          { label: "Low", nominal: 10, reading: 10.001, unit: "mm" },
          { label: "High", nominal: 60, reading: 60.002, unit: "mm" },
        ],
      });
    }
    if (code === "THK-02") gauge = asset.id;
  }
  return { calibratedGauge: gauge };
}

/** Eight measured deliveries, so the control chart has something to say. */
async function ensureMeasurements({ press, id }) {
  const plans = listOf(
    await press.get(`/quality/workspace/${id}/inspection-plans`, {
      q: "Incoming check, roller tube",
    }),
  );
  const planId = plans[0].id;
  const path = `/quality/workspace/${id}/inspection-lots`;
  const known = listOf(await press.get(path, { status: "all", limit: 100 }));
  let decided;
  for (let index = 0; index < 8; index += 1) {
    const reference = `Delivery note 90${510 + index * 2}`;
    const found = known.find((entry) => entry.reference === reference);
    if (found) {
      decided ??= found.id;
      continue;
    }
    const created = await press.call("POST", path, {
      planId,
      lotSize: "180",
      reference,
    });
    const lotId = created.id ?? created.lot?.id;
    const full = await press.get(`/quality/inspection-lot/${lotId}`);
    const characteristics =
      (full.lot ?? full).characteristics ?? full.characteristics;
    const readings = [];
    for (const entry of characteristics) {
      for (let sample = 1; sample <= 5; sample += 1) {
        const wave = Math.sin(index * 5 + sample * 2.3);
        readings.push({
          characteristicId: entry.id,
          sampleIndex: sample,
          ...(entry.kind === "number"
            ? {
                numberValue: Number(
                  (
                    entry.nominal +
                    (wave * (entry.upperLimit - entry.lowerLimit)) / 6 +
                    ((index - 3) * (entry.upperLimit - entry.lowerLimit)) / 60
                  ).toFixed(3),
                ),
              }
            : { result: "pass" }),
        });
      }
    }
    await acknowledged(
      press,
      "PUT",
      `/quality/inspection-lot/${lotId}/readings`,
      {
        readings,
      },
    );
    await acknowledged(
      press,
      "POST",
      `/quality/inspection-lot/${lotId}/decide`,
      {
        result: "accepted",
      },
    );
    decided ??= lotId;
  }
  return { decidedLot: decided, inspectionPlan: planId };
}

/** A flange drawing with its dimensions as text, so Margaya can read it. */
async function ensureDrawing({ press, id, itemNamed }) {
  const path = `/drawings/workspace/${id}`;
  const TITLE = "Pump housing flange";
  const known = listOf(await press.get(path));
  const found = known.find((entry) => entry.title === TITLE);
  if (found) return { drawing: await checkBalloons(press, found.id) };
  const pump = await itemNamed("Pump housing, sealed");
  const created = await press.call("POST", path, {
    title: TITLE,
    itemId: pump.id,
    revisionLabel: "B",
    unit: "mm",
    toleranceClass: "m",
  });
  const drawing = created.id ?? created.drawing.id;
  const file = await uploadFile(press, id, "drawing", drawing, {
    fileName: "pump-housing-flange-rev-b.pdf",
    contentType: "application/pdf",
    bytes: flangeDrawing(),
  });
  await press.call("PUT", `/drawings/${drawing}/file`, { fileId: file.id });
  await press.call("POST", `/drawings/${drawing}/read`, {});
  return { drawing: await checkBalloons(press, drawing) };
}

/** Accepts the sizes Margaya read, but for two that still wait. */
async function checkBalloons(session, drawing) {
  const full = await session.get(`/drawings/${drawing}`);
  const proposed = full.balloons.filter((entry) => entry.state === "proposed");
  if (proposed.length > 2) {
    await session.call("POST", `/drawings/${drawing}/balloons/decide`, {
      accept: proposed.slice(0, -2).map((entry) => entry.id),
    });
  }
  return drawing;
}

/** Uploads a file to a record and answers with the record's file. */
async function uploadFile(session, workspaceId, type, recordId, file) {
  const files = `/workspace/${workspaceId}/records/${type}/${recordId}/files`;
  const known = (await session.get(files)).files.find(
    (entry) => (entry.fileName ?? entry.name) === file.fileName,
  );
  if (known) return known;
  const meta = {
    fileName: file.fileName,
    contentType: file.contentType,
    size: file.bytes.length,
    kind: "file",
  };
  const upload = await session.call("POST", `${files}/upload`, meta);
  const sent = await fetch(upload.uploadUrl, {
    method: "PUT",
    headers: upload.headers,
    body: file.bytes,
  });
  if (!sent.ok) throw new Error(`Upload failed: ${sent.status}`);
  const saved = await session.call("POST", files, { ...meta, key: upload.key });
  const created = saved.file ?? saved;
  return (await session.get(files)).files.find(
    (entry) =>
      entry.id === created.id ||
      (entry.fileName ?? entry.name) === file.fileName,
  );
}

// ------------------------------------------- configurator and engineering

async function ensureConfigurator({ press, id, itemNamed }) {
  const path = `/configurator/${id}`;
  let properties = listOf(await press.get(`${path}/materials`));
  const has = (kind, code) =>
    properties.find((entry) => entry.kind === kind && entry.code === code);
  const add = async (kind, code, name, parent) => {
    const found = has(kind, code);
    if (found) return found;
    await press.call("PUT", `${path}/materials`, {
      kind,
      code,
      name,
      ...(parent ? { parentId: parent.id } : {}),
    });
    properties = listOf(await press.get(`${path}/materials`));
    return has(kind, code);
  };
  const steel = await add("substance", "ST", "Steel");
  const alu = await add("substance", "AL", "Aluminium");
  const bar = await add("form", "RB", "Round bar");
  const sheet = await add("form", "SH", "Sheet");
  const s355 = await add("grade", "S355", "S355J2", steel);
  await add("grade", "6082", "EN AW-6082", alu);
  const plain = await add("finish", "OIL", "Oiled", steel);
  await add("finish", "ZN", "Zinc plated", steel);
  const d20 = await add("dimension", "20", "20 mm", bar);
  await add("dimension", "15", "1.5 mm", sheet);
  await press.call("PATCH", `${path}/settings`, {
    materialNumberPattern: "{substance}-{form}-{dimension}",
  });
  const steelBar = await itemNamed("Steel bar, 20 mm");
  await press.call("PUT", `/configurator/item/${steelBar.id}/material`, {
    substanceId: steel.id,
    formId: bar.id,
    gradeId: s355.id,
    finishId: plain.id,
    dimensionId: d20.id,
  });

  const substances = listOf(await press.get(`${path}/substances`));
  const SUBSTANCES = [
    ["rohs", "Lead", "7439-92-1"],
    ["rohs", "Cadmium", "7440-43-9"],
    ["rohs", "Hexavalent chromium", "18540-29-9"],
    ["reach", "Bis(2-ethylhexyl) phthalate (DEHP)", "117-81-7"],
    ["conflict_minerals", "Tin", "7440-31-5"],
  ];
  for (const [regulation, name, casNumber] of SUBSTANCES) {
    if (substances.some((entry) => entry.name === name)) continue;
    await press.call("PUT", `${path}/substances`, {
      regulation,
      name,
      casNumber,
    });
  }

  // The coated roller: a parts list of its own and a compliance roll-up.
  const roller = await itemNamed("Guide roller, coated");
  const declare = async (name, regulation, status, extra = {}) => {
    const item = await itemNamed(name);
    await press.call("PUT", `${path}/declarations`, {
      itemId: item.id,
      regulation,
      status,
      ...extra,
    });
  };
  await declare("Roller tube, steel 60 mm", "rohs", "compliant", {
    validUntil: day(400),
  });
  await declare("End cap, 60 mm", "rohs", "compliant");
  await declare("Coating compound", "rohs", "exempt", {
    exemption: "Exemption 6(c)",
    validUntil: day(180),
  });
  await declare("Roller tube, steel 60 mm", "reach", "compliant");
  await press
    .call("POST", `/configurator/item/${roller.id}/ebom/from-method`, {})
    .catch((error) => {
      if (!error.message.includes("already has lines")) throw error;
    });
  return { roller: roller.id };
}

async function ensureFormula({ press, id }) {
  const NAME = "Release agent, water based";
  const { items } = await press.get(`/items/workspace/${id}`, {
    q: NAME,
    limit: 10,
  });
  const found = items.find((entry) => entry.name === NAME);
  if (found) return { formula: found.id };
  const units = listOf(await press.get(`/workspace/${id}/units`));
  const litre = units.find((entry) => entry.code === "L");
  const make = (name, extra) =>
    press.call("POST", `/items/workspace/${id}`, {
      name,
      ...extra,
      ...(litre ? { unitId: litre.id } : {}),
    });
  const agent = await make(NAME, { kind: "material", supply: "make" });
  const wax = await make("Wax emulsion", { kind: "material", supply: "buy" });
  const water = await make("Treated water", {
    kind: "material",
    supply: "stock",
  });
  const rest = await make("Wash water for treatment", {
    kind: "material",
    supply: "stock",
  });
  const created = await press.call(
    "POST",
    `/items/item/${agent.id}/methods`,
    {},
  );
  const method = created.id ?? created.method.id;
  for (const [component, quantity] of [
    [wax, "0.25"],
    [water, "0.75"],
  ]) {
    await press.call("POST", `/items/method/${method}/lines`, {
      componentItemId: component.id,
      quantity,
    });
  }
  await press.call("POST", `/items/method/${method}/operations`, {
    name: "Mix and filter",
    setupMinutes: "20",
    runMinutes: "0.4",
  });
  await press.call("POST", `/items/method/${method}/activate`, {});
  await press.call("PUT", `/configurator/item/${agent.id}/formula`, {
    batchSize: "200",
  });
  await press.call("PUT", `/configurator/item/${agent.id}/formula/outputs`, {
    outputItemId: rest.id,
    kind: "by_product",
    quantity: "12",
  });
  return { formula: agent.id };
}

// ----------------------------------------------------------------- training

const LOCKOUT_PAGE = `Only people with this training may lock out a machine.

## The steps

1. Tell everyone who works at the machine.
2. Stop the machine the normal way.
3. Switch off the power, the air and the hydraulics.
4. Hang your own lock on every switch, with your name on it.
5. Let stored pressure out.
6. Try to start the machine. It must not move.
7. Do the repair.

## Give the machine back

Take your tools out, close the guards, take off your own lock and tell the operator.`;

async function ensureTraining({ press, people, id, project }) {
  const path = `/training/${id}/courses`;
  const courses = [
    ...listOf(await press.get(path, { status: "active" })),
    ...listOf(await press.get(path, { status: "draft" })),
  ];
  const COURSES = [
    {
      title: "Lock out a machine before you repair it",
      description:
        "Who may lock out, the seven steps, and how to give the machine back.",
      passMark: 80,
      maxAttempts: 3,
      estimatedMinutes: 25,
      questions: [
        [
          "single",
          "What do you do first?",
          [
            "Tell everyone who works at the machine",
            "Switch off the light",
            "Open the guard",
          ],
          [0],
        ],
        [
          "multiple",
          "Which energies do you check?",
          ["Electric", "Compressed air", "Stored pressure", "Room light"],
          [0, 1, 2],
        ],
        ["true_false", "Two people may share one lock.", [], ["false"]],
      ],
    },
    {
      title: "Drive the forklift in hall 2",
      description: "Speed, right of way and where people walk.",
      passMark: 90,
      estimatedMinutes: 40,
      questions: [["true_false", "People on foot go first.", [], ["true"]]],
    },
  ];
  // The page people read before the quiz.
  const upkeep = project("Plant upkeep").id;
  await press.call("PATCH", `/project/${upkeep}/features`, {
    pagesEnabled: true,
  });
  const PAGE = "Lock out, step by step";
  const pages = listOf(await press.get(`/page/project/${upkeep}`));
  const page =
    pages.find((entry) => entry.title === PAGE) ??
    (await press.call("POST", `/page/project/${upkeep}`, {
      title: PAGE,
      logoKind: "emoji",
      logoValue: "🔒",
      content: LOCKOUT_PAGE,
    }));
  COURSES[0].pageIds = [page.id];
  const demo = {};
  for (const { questions, ...body } of COURSES) {
    let course = courses.find((entry) => entry.title === body.title);
    if (!course) {
      const created = await press.call("POST", path, {
        ...body,
        ownerId: people.priya.id,
      });
      course = { ...(created.course ?? created), status: "draft" };
    }
    // A course an earlier run made before its page was there.
    if (body.pageIds && course.pages === 0) {
      await press.call("PATCH", `${path}/${course.id}`, {
        pageIds: body.pageIds,
      });
    }
    if (course.status === "draft") {
      await press.call("PUT", `${path}/${course.id}/questions`, {
        questions: questions.map(([kind, prompt, options, correct]) => ({
          kind,
          prompt,
          options: options.map((text, index) => ({
            id: `o${index + 1}`,
            text,
          })),
          correct: correct.map((answer) =>
            typeof answer === "number" ? `o${answer + 1}` : answer,
          ),
        })),
      });
      await press.call("POST", `${path}/${course.id}/status`, {
        status: "active",
      });
      await press.call("POST", `${path}/${course.id}/assignments`, {
        targets: [people.press, people.jonas, people.theo].map((person) => ({
          kind: "person",
          id: person.id,
        })),
        dueOn: day(body.passMark === 90 ? 21 : 9),
        note: "Before you work in hall 2.",
      });
    }
    demo.lockoutCourse ??= course.id;
  }
  const mine = await press.get(`/training/${id}/my`).catch(() => null);
  demo.training = listOf(mine).find(
    (entry) => entry.courseId === demo.lockoutCourse,
  )?.assignmentId;
  return demo;
}

// ----------------------------------------------------------------- printing

async function ensurePrinting({ press, id, site }) {
  const path = `/printing/workspace/${id}`;
  await press.call("PUT", `${path}/settings`, {
    allowedHosts: [
      "labels-goods-in.example",
      "labels-coating.example",
      "labels-dock.example",
    ],
  });
  const printers = listOf(await press.get(`${path}/printers`));
  const centers = listOf(
    await press.get(`/maintenance/workspace/${id}/work-centers`),
  );
  const line = centers.find((entry) => entry.name === "Coating line 1");
  const PRINTERS = [
    {
      name: "Goods in, label printer",
      host: "labels-goods-in.example",
      dpi: 203,
      siteId: site.id,
      labelKinds: ["item", "lot", "serial", "bin"],
      printOn: ["receipt_posted"],
    },
    {
      name: "Coating line",
      host: "labels-coating.example",
      dpi: 300,
      siteId: site.id,
      workCenterId: line?.id ?? null,
      labelKinds: ["work_order", "operation", "serial"],
      printOn: ["work_order_released"],
    },
    {
      name: "Shipping dock",
      host: "labels-dock.example",
      dpi: 203,
      siteId: site.id,
      labelKinds: ["shipping", "handling_unit"],
      printOn: ["shipment_posted", "handling_unit_created"],
    },
  ];
  for (const body of PRINTERS) {
    if (printers.some((entry) => entry.name === body.name)) continue;
    await press.call("POST", `${path}/printers`, body);
  }
  const designs = listOf(await press.get(`${path}/label-templates`));
  let label = designs.find((entry) => entry.name === "Shelf label, 60 x 40");
  label ??= await press.call("POST", `${path}/label-templates`, {
    name: "Shelf label, 60 x 40",
    kind: "item",
    widthMm: 60,
    heightMm: 40,
    elements: [
      { id: "qr", type: "qr", x: 3, y: 3, w: 18, h: 18, field: "number" },
      {
        id: "number",
        type: "field",
        x: 24,
        y: 4,
        w: 33,
        h: 7,
        field: "number",
        size: 14,
        bold: true,
      },
      {
        id: "name",
        type: "field",
        x: 24,
        y: 12,
        w: 33,
        h: 9,
        field: "name",
        size: 9,
      },
      { id: "rule", type: "line", x: 3, y: 24, w: 54, h: 0.5, thickness: 0.3 },
      {
        id: "bars",
        type: "barcode",
        x: 3,
        y: 26,
        w: 54,
        h: 11,
        field: "number",
      },
    ],
  });
  if (!designs.some((entry) => entry.name === "Batch label, 80 x 50")) {
    await press.call("POST", `${path}/label-templates`, {
      name: "Batch label, 80 x 50",
      kind: "lot",
      widthMm: 80,
      heightMm: 50,
    });
  }
  return { labelDesign: label.id ?? label.template?.id };
}

// ---------------------------------------------------- the floor and the store

const PALLET = "Kestrel Marine, order KM-4471";

async function ensureFloor({ press, people, id, itemNamed, site }) {
  // Floor operators, as the settings page lists them.
  const operators = listOf(await press.get(`/floor-operator/workspace/${id}`));
  for (const name of ["Marek Nowak", "Leila Haddad", "Tom Barlow"]) {
    if (operators.some((entry) => entry.name === name)) continue;
    await press.call("POST", `/floor-operator/workspace/${id}`, {
      name,
      role: "member",
    });
  }

  // A pallet with two cartons, numbered from a sample company prefix.
  await press.call("PUT", `/inventory/${id}/units/settings`, {
    companyPrefix: "5012345",
  });
  const units = listOf(await press.get(`/inventory/${id}/units`));
  if (!units.some((entry) => entry.note === PALLET)) {
    const belt = await itemNamed("Drive belt, 1200 mm");
    const roller = await itemNamed("Conveyor roller, 50 mm");
    // Only stock that is in the unit's own place can be packed into it.
    const stock = await press.get(`/inventory/${id}/stock/items/${belt.id}`);
    const place = stock.sites[0]?.bins[0]?.bin.id;
    const pallet = await press.call("POST", `/inventory/${id}/units`, {
      kind: "pallet",
      siteId: site.id,
      binId: place,
      note: PALLET,
    });
    for (const [item, quantity] of [
      [belt, "4"],
      [roller, "12"],
    ]) {
      const box = await press.call("POST", `/inventory/${id}/units`, {
        kind: "box",
        siteId: site.id,
        binId: place,
        parentId: pallet.id ?? pallet.unit?.id,
      });
      await press
        .call(
          "POST",
          `/inventory/${id}/units/${box.id ?? box.unit?.id}/contents`,
          {
            itemId: item.id,
            quantity,
          },
        )
        .catch((error) =>
          console.warn(`  packing: ${error.message.slice(0, 160)}`),
        );
    }
  }

  // What the floor asked the warehouse for.
  const requests = listOf(
    await press.get(`/production/${id}/material-requests`),
  );
  const queue = await press.get(`/production/${id}/orders`, { limit: 50 });
  const demo = {};
  const open = listOf(queue).filter((entry) =>
    ["released", "in_progress"].includes(entry.status),
  );
  const operations = [];
  for (const order of open) {
    const full = await press.get(`/production/${id}/orders/${order.id}`);
    for (const operation of full.operations ?? full.order?.operations ?? []) {
      if (
        ["pending", "ready", "todo", "open", "waiting"].includes(
          operation.status,
        )
      )
        operations.push({ ...operation, order });
    }
  }
  if (requests.length === 0 && operations.length > 0) {
    for (const [index, [name, quantity, note]] of [
      ["Coating compound", "6", "The drum at the line is nearly empty."],
      ["End cap, 60 mm", "24", null],
      ["Roller tube, steel 60 mm", "20", "For the late shift."],
    ].entries()) {
      const item = await itemNamed(name);
      const from = [people.jonas, people.theo, press][index];
      await from.call(
        "POST",
        `/production/${id}/operations/${operations[index % operations.length].id}/material-requests`,
        { itemId: item.id, quantity, note },
      );
    }
  }
  demo.materialOperation = operations[0]?.id;

  // Two orders for the same step, run together.
  const batches = listOf(await press.get(`/production/${id}/batches`));
  if (batches.length === 0) {
    const byStep = Map.groupBy(
      // Steps without a work center here are done by a supplier.
      operations.filter(
        (entry) => entry.status === "ready" && entry.workCenter,
      ),
      (entry) => `${entry.name} ${entry.workCenter.id}`,
    );
    const pair = [...byStep.values()].find((list) => list.length > 1);
    if (pair) {
      await press
        .call("POST", `/production/${id}/batches`, {
          operationIds: pair.slice(0, 3).map((entry) => entry.id),
          note: "Same oven, same colour",
        })
        .catch((error) =>
          console.warn(`  batch: ${error.message.slice(0, 200)}`),
        );
    } else {
      console.warn("  batch: no two operations share a step");
    }
  }
  return demo;
}

// ------------------------------------------------------------------ records

async function ensureRecords({ press, people, id, itemNamed }) {
  const pump = await itemNamed("Pump housing, sealed");
  const path = `/workspace/${id}/records/item/${pump.id}`;
  const file = await uploadFile(press, id, "item", pump.id, {
    fileName: "pump-housing-flange-rev-b.pdf",
    contentType: "application/pdf",
    bytes: flangeDrawing(),
  });
  if (!(file.released ?? file.releasedAt)) {
    await press.call("PATCH", `${path}/files/${file.id}`, {
      role: "drawing",
      revisionLabel: "B",
      released: true,
    });
  }
  const cert = await uploadFile(press, id, "item", pump.id, {
    fileName: "casting-certificate-3.1.pdf",
    contentType: "application/pdf",
    bytes: certificate(),
  });
  await press.call("PATCH", `${path}/files/${cert.id}`, {
    role: "certificate",
  });

  const fields = listOf(await press.get(`/workspace/${id}/record-fields/item`));
  for (const body of [
    { name: "Drawing number", type: "text" },
    {
      name: "Hazard class",
      type: "dropdown",
      options: ["None", "Irritant", "Flammable"],
    },
    { name: "Shelf life ends", type: "date" },
  ]) {
    if (fields.some((entry) => entry.name === body.name)) continue;
    await press.call("POST", `/workspace/${id}/record-fields/item`, body);
  }
  const saved = listOf(await press.get(`/workspace/${id}/record-fields/item`));
  const number = saved.find((entry) => entry.name === "Drawing number");
  await press
    .call("PUT", `${path}/fields`, { values: { [number.id]: "PH-4410-B" } })
    .catch((error) => console.warn(`  fields: ${error.message.slice(0, 160)}`));
  await press.call("PUT", `${path}/tags`, { tags: ["Pumps", "Safety part"] });
  const comments = listOf(await press.get(`${path}/comments`));
  if (comments.length === 0) {
    await people.jonas.call("POST", `${path}/comments`, {
      content:
        "The casting supplier asks if revision B also covers the old pattern. Can we use up the last 40?",
    });
    await people.priya.call("POST", `${path}/comments`, {
      content: "Yes, the flange did not change. Use them first.",
    });
  }
  return { pump: pump.id };
}

async function ensurePeopleExtras({ press, people, id, site }) {
  const path = `/people/${id}`;
  const contractors = listOf(await press.get(`${path}/contractors`));
  const CONTRACTORS = [
    {
      name: "Ines Carvalho",
      company: "Aire Electrical",
      email: "ines@aire-electrical.example",
      phone: "+44 113 496 0118",
      siteId: site.id,
      accessFrom: day(-10),
      accessUntil: day(20),
      notes: "Rewires the coating line cabinet.",
    },
    {
      name: "Ruben Sørli",
      company: "Sørli Crane Service",
      siteId: site.id,
      accessFrom: day(-1),
      accessUntil: day(1),
    },
    { name: "Hana Petrova", company: "Calder Cleaning", kind: "partner" },
  ];
  let contractor;
  for (const body of CONTRACTORS) {
    const found =
      contractors.find((entry) => entry.name === body.name) ??
      (await press.call("POST", `${path}/contractors`, body));
    contractor ??= found.id ?? found.contractor?.id;
  }
  const ideas = listOf(
    await press.get(`${path}/suggestions`, { scope: "all" }),
  );
  if (ideas.length === 0) {
    await people.jonas.call("POST", `${path}/suggestions`, {
      title: "Put a second scanner at the packing bench",
      body: "We wait for the only one every afternoon.",
    });
    await people.theo.call("POST", `${path}/suggestions`, {
      title: "Paint the walkway behind the coating line",
      body: "The old line is worn off and forklifts cut the corner.",
      anonymous: true,
    });
    const third = await people.sofia.call("POST", `${path}/suggestions`, {
      title: "Move the glove box next to the press",
    });
    await press.call(
      "POST",
      `${path}/suggestions/${third.id ?? third.suggestion?.id}/answer`,
      { answer: "Good idea. It hangs there from Monday.", close: true },
    );
  }
  return { contractor };
}

// ----------------------------------------------------------- the PDF files

/** Lines of a page as PDF drawing commands: `["Text", x, y, size]`. */
function pdf(width, height, commands) {
  const stream = commands.join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const start = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const text = (value, x, y, size = 11) =>
  `BT /F1 ${size} Tf ${x} ${y} Td (${value.replace(/[()\\]/g, "\\$&")}) Tj ET`;
const line = (x1, y1, x2, y2, width = 0.6) =>
  `${width} w ${x1} ${y1} m ${x2} ${y2} l S`;
const box = (x, y, w, h, width = 1.2) => `${width} w ${x} ${y} ${w} ${h} re S`;
function circle(x, y, r, width = 1.2) {
  const k = 0.5523 * r;
  return `${width} w ${x + r} ${y} m ${x + r} ${y + k} ${x + k} ${y + r} ${x} ${y + r} c ${x - k} ${y + r} ${x - r} ${y + k} ${x - r} ${y} c ${x - r} ${y - k} ${x - k} ${y - r} ${x} ${y - r} c ${x + k} ${y - r} ${x + r} ${y - k} ${x + r} ${y} c S`;
}

function flangeDrawing() {
  const holes = [0, 1, 2, 3].map((index) => {
    const angle = Math.PI / 4 + (index * Math.PI) / 2;
    return circle(250 + 105 * Math.cos(angle), 330 + 105 * Math.sin(angle), 9);
  });
  return pdf(842, 595, [
    box(24, 24, 794, 547, 0.8),
    circle(250, 330, 140),
    circle(250, 330, 105, 0.3),
    circle(250, 330, 62),
    circle(250, 330, 50),
    ...holes,
    line(90, 330, 410, 330, 0.3),
    line(250, 170, 250, 490, 0.3),
    // The side view.
    box(560, 190, 40, 280),
    box(600, 268, 70, 124),
    line(560, 280, 670, 280, 0.4),
    line(560, 380, 670, 380, 0.4),
    // Dimensions, each with its line.
    line(300, 380, 372, 470),
    text("\xd8100 H7", 376, 472),
    line(349, 429, 418, 520),
    text("\xd8280 \xb10.5", 422, 520),
    line(324, 404, 430, 420),
    text("4x \xd818 \xb10.2", 434, 418),
    line(176, 256, 120, 150),
    text("\xd8210 \xb10.1", 92, 136),
    line(560, 176, 600, 176),
    text("20 \xb10.1", 562, 160),
    line(560, 150, 670, 150),
    text("55 \xb10.2", 640, 134),
    line(690, 268, 690, 392),
    text("\xd8124 -0.05", 698, 326),
    line(600, 470, 640, 500),
    text("Ra 1.6", 644, 500),
    text("R3", 676, 250),
    // The title block.
    box(520, 24, 298, 76, 0.8),
    line(520, 62, 818, 62),
    text("Pump housing flange", 530, 74, 14),
    text("Studio North, Leeds", 530, 44, 9),
    text("Drawing PH-4410   Rev B   Scale 1:2   mm", 640, 44, 8),
    text("General tolerances ISO 2768-m", 40, 44, 9),
  ]);
}

function certificate() {
  return pdf(595, 842, [
    text("Inspection certificate 3.1", 60, 760, 20),
    text("Pump housing casting, batch C-2291", 60, 728, 12),
    line(60, 716, 535, 716),
    text("Material: EN-GJL-250", 60, 690),
    text("Tensile strength: 262 MPa   (at least 250)", 60, 670),
    text("Hardness: 198 HBW   (180 to 220)", 60, 650),
    text("Pressure test: 10 bar, 5 minutes, no leaks", 60, 630),
  ]);
}
