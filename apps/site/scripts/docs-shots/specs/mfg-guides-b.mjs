/**
 * Screenshots for five manufacturing guides: a nonconformance with its held
 * lot, decision and actions, and the supplier's answer to a corrective action
 * request; a recall's "Who received it" tab and a lot's genealogy graph; the
 * Machine down form at a station and a preventive maintenance order with its
 * parts; a service contract's use and a job under it; and a controlled
 * document with its readers, a course's assignments and an operation offered
 * a newer work instruction
 * (apps/docs/core/manufacturing/guides/nonconformance-to-corrective-action.mdx,
 * recall-by-lot.mdx, maintenance-planned-and-unplanned.mdx,
 * service-job-under-contract.mdx and change-a-procedure-and-train.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. Everything here is fictional: a sealed pump
 * housing made from batch-tracked shaft seal kits, its supplier, two work
 * orders, a recall, an NCR, a seal press with its preventive plan, a dairy
 * with a service contract, a procedure and a course. ensureGuides() looks
 * each thing up before it creates it, so a run that stopped half way can
 * simply be repeated. It never changes the records other specs show.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";
import { shareLink, workProject } from "../lib.mjs";
import "./production.mjs";

// The press accounts' password is public (seed-demo.mjs); approving a
// controlled document asks for it again as a signature.
const PASSWORD = "Margaya-Press-Demo-2026!";

const demo = await ensureGuides();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 1180 };

export default [
  {
    name: "guides/ncr-held-lot",
    url: (seed) => `${ws(seed)}/quality/issues/${demo.issue}`,
    ready: "Torn sealing lips on seal kits",
    viewport: VIEWPORT,
  },
  {
    name: "guides/scar-answer",
    url: (seed) => `${ws(seed)}/quality/scars/${demo.scar}`,
    ready: "Accept answer",
    viewport: VIEWPORT,
  },
  {
    name: "guides/recall-who-received",
    url: (seed) => `${ws(seed)}/lots/recalls/${demo.recall}?view=received`,
    ready: "Brannock Dairy",
    viewport: VIEWPORT,
  },
  {
    name: "guides/recall-trace-graph",
    url: (seed) => `${ws(seed)}/lots/lot/${demo.sealLot}?view=trace`,
    ready: "SK-5120",
    prepare: async (page) => {
      await page.getByText("Graph", { exact: true }).first().click();
      await page
        .getByText("Material flows from left to right")
        .first()
        .waitFor();
    },
    viewport: VIEWPORT,
  },
  {
    name: "guides/station-machine-down",
    url: (seed) => `${ws(seed)}/production/floor?view=station`,
    ready: "Seal press",
    prepare: async (page) => {
      const change = page.getByRole("button", { name: "Change station" });
      if (await change.isVisible().catch(() => false)) await change.click();
      await page.getByText("Seal press", { exact: true }).first().click();
      await page.getByRole("button", { name: "Machine down" }).click();
      await page
        .getByLabel("What is wrong?")
        .fill("Oil leaks from the main cylinder; the press loses pressure.");
    },
    viewport: TABLET,
  },
  {
    name: "guides/preventive-order",
    url: (seed) => `${ws(seed)}/maintenance/orders/${demo.preventiveOrder}`,
    ready: "Hydraulic oil HLP 46, 5 l",
    prepare: async (page) => {
      await page
        .getByText("Seal set, press cylinder")
        .first()
        .evaluate((element) => element.scrollIntoView({ block: "end" }));
      await page.mouse.wheel(0, 80);
    },
    viewport: VIEWPORT,
  },
  {
    name: "guides/contract-used",
    url: (seed) => `${ws(seed)}/service/contracts/${demo.contract}`,
    ready: "Care plan, PM-200 line",
    viewport: VIEWPORT,
  },
  {
    name: "guides/job-contract-coverage",
    url: (seed) => `${ws(seed)}/service/jobs/${demo.contractJob}`,
    ready: "Film jams at the sealing jaw",
    viewport: VIEWPORT,
  },
  {
    name: "guides/document-readers",
    url: (seed) => `${ws(seed)}/quality/documents/${demo.document}`,
    ready: "Fitting shaft seals",
    viewport: VIEWPORT,
  },
  {
    name: "guides/course-assignments",
    url: (seed) => `${ws(seed)}/training/courses/${demo.course}`,
    ready: "Fitting shaft seals, revision 2",
    prepare: async (page) => {
      await page
        .getByRole("tab", { name: /^Assignments/ })
        .first()
        .click();
    },
    viewport: VIEWPORT,
  },
  {
    name: "guides/operation-use-version",
    url: (seed) => `${ws(seed)}/production/floor/operations/${demo.operation}`,
    ready: "Press in the seal",
    viewport: TABLET,
  },
];

async function ensureGuides() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const others = {
    jonas: await signIn(DEMO_USERS.jonas),
    theo: await signIn(DEMO_USERS.theo),
    sofia: await signIn(DEMO_USERS.sofia),
  };
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of [
    "items",
    "inventory",
    "lots",
    "production",
    "quality",
    "maintenance",
    "purchasing",
    "sales",
    "service",
    "people",
    "training",
  ]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const ago = (hours) => ({
    occurredAt: new Date(Date.now() - hours * 3_600_000).toISOString(),
  });
  const list = (answer, key) =>
    Array.isArray(answer)
      ? answer
      : (answer?.[key] ??
        Object.values(answer ?? {}).find(Array.isArray) ??
        []);
  /** Sends it, and once more with the warnings it answers with. */
  const go = async (client, path, body = {}, method = "POST") => {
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

  const sites = await press.get(`/workspace/${id}/sites`);
  const site = sites[0];
  const projects = await press.get("/project", { workspaceId: id });
  const project = (await workProject(press, id, "production")).id;
  const serviceProject = (await workProject(press, id, "service")).id;

  // ------------------------------------------------------- work centers
  const centers = list(
    await press.get(`/maintenance/workspace/${id}/work-centers`),
    "workCenters",
  );
  const center = async (name) =>
    centers.find((entry) => entry.name === name) ??
    (await press.call("POST", `/maintenance/workspace/${id}/work-centers`, {
      name,
      siteId: site.id,
    }));
  const sealPress = await center("Seal press");
  const leakBench = await center("Leak test bench");

  // -------------------------------------------------------------- items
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
        ...body,
      }))
    );
  };
  const housing = await item("Pump housing, sealed", {
    supply: "make",
    tracking: "batch",
  });
  const sealKit = await item("Shaft seal kit, 32 mm", {
    supply: "buy",
    tracking: "batch",
  });
  const casting = await item("Pump housing casting", {
    supply: "buy",
    tracking: "quantity",
  });
  const oil = await item("Hydraulic oil HLP 46, 5 l", {
    kind: "consumable",
    supply: "buy",
    tracking: "quantity",
  });
  const cylinderSeals = await item("Seal set, press cylinder", {
    supply: "buy",
    tracking: "quantity",
  });

  // ------------------------------------------------------------ supplier
  const purchasing = `/purchasing/${id}`;
  const SUPPLIER = "Northgate Seals";
  const { suppliers } = await press.get(`${purchasing}/suppliers`, {
    q: SUPPLIER,
  });
  const supplier =
    suppliers.find((entry) => entry.name === SUPPLIER) ??
    (await go(press, `${purchasing}/suppliers`, {
      name: SUPPLIER,
      currency: "USD",
      email: "quality@northgateseals.example.com",
    }));

  // --------------------------------------------------------------- stock
  const stock = `/inventory/${id}`;
  const document = async (reference, body) => {
    const { documents } = await press.get(`${stock}/documents`, {
      q: reference,
    });
    const made =
      documents.find((entry) => entry.reference === reference) ??
      (await press.call("POST", `${stock}/documents`, {
        siteId: site.id,
        reference,
        ...body,
      }));
    if (made.status === "draft") {
      await go(press, `${stock}/documents/${made.id}/post`);
    }
    return made;
  };
  await document("Northgate delivery 7731", {
    kind: "receipt",
    purpose: "supplier",
    partnerName: SUPPLIER,
    lines: [
      { itemId: casting.id, quantity: "60" },
      { itemId: oil.id, quantity: "12" },
      { itemId: cylinderSeals.id, quantity: "4" },
      {
        itemId: sealKit.id,
        quantity: "80",
        lots: [
          {
            number: "SK-5120",
            quantity: "40",
            supplierLot: "NG-24-1187",
            expiresOn: day(300),
          },
          {
            number: "SK-5133",
            quantity: "40",
            supplierLot: "NG-24-1203",
            expiresOn: day(320),
          },
        ],
      },
    ],
  });
  const lotsOf = async (itemId) =>
    (await press.get(`/lots/${id}/lots`, { itemId, limit: 50 })).lots;
  const sealLots = await lotsOf(sealKit.id);
  const sk5120 = sealLots.find((entry) => entry.number === "SK-5120");
  const sk5133 = sealLots.find((entry) => entry.number === "SK-5133");

  // ---------------------------------------------- work instruction (v1)
  const instructions = `/work-instructions/${id}/instructions`;
  const INSTRUCTION = "Fit a shaft seal";
  const findInstruction = async () =>
    list(
      await press.get(instructions, { q: INSTRUCTION }),
      "instructions",
    ).find((entry) => entry.name === INSTRUCTION && !entry.archivedAt);
  let instruction = await findInstruction();
  if (!instruction) {
    instruction = await press.call("POST", instructions, {
      name: INSTRUCTION,
      description: "From a clean bore to a seal pressed in square.",
      itemId: housing.id,
    });
    const full = await press.get(`${instructions}/${instruction.id}`);
    const draft = full.draft?.id ?? full.draftVersionId ?? full.version?.id;
    const at = `${instructions}/${instruction.id}/versions/${draft}`;
    for (const step of [
      {
        title: "Clean the bore",
        content: "Wipe the bore with a lint-free cloth. No grease yet.",
        required: true,
      },
      {
        title: "Oil the seal lip",
        content: "Put a thin film of clean oil on the sealing lip.",
      },
      {
        title: "Press in the seal",
        content: "Press the seal in square until it sits on the shoulder.",
        checkKind: "pass_fail",
        checkLabel: "The seal sits square",
        required: true,
      },
    ]) {
      await press.call("POST", `${at}/steps`, step);
    }
    await press.call("POST", `${at}/publish`, { note: "First version" });
  }

  // --------------------------------------------------------- make method
  const methods = list(
    await press.get(`/items/item/${housing.id}/methods`),
    "methods",
  );
  if (methods.length === 0) {
    const created = await press.call(
      "POST",
      `/items/item/${housing.id}/methods`,
      {},
    );
    const method = created.id ?? created.method.id;
    for (const [component, quantity] of [
      [casting, "1"],
      [sealKit, "1"],
    ]) {
      await press.call("POST", `/items/method/${method}/lines`, {
        componentItemId: component.id,
        quantity,
      });
    }
    for (const operation of [
      {
        name: "Press in the seal",
        workCenterId: sealPress.id,
        setupMinutes: "10",
        runMinutes: "3",
        workInstructionId: instruction.id,
      },
      {
        name: "Leak test",
        type: "inspection",
        workCenterId: leakBench.id,
        runMinutes: "2",
      },
    ]) {
      await press.call("POST", `/items/method/${method}/operations`, operation);
    }
    await press.call("POST", `/items/method/${method}/activate`, {});
  }

  // --------------------------------------------------------- work orders
  const root = `/production/${id}`;
  const orderFor = async (reference, body) => {
    const { orders } = await press.get(`${root}/orders`, { q: reference });
    const there = orders.find(
      (entry) => entry.reference === reference && entry.item?.id === housing.id,
    );
    const ref =
      there ??
      (await press.call("POST", `${root}/orders`, {
        itemId: housing.id,
        siteId: site.id,
        reference,
        idempotencyKey: `docs-shots-${reference.replaceAll(" ", "-")}`,
        ...body,
      }));
    return press.get(`${root}/orders/${ref.id}`);
  };
  const issueAll = async (target, lot) => {
    const { materials } = await press.get(
      `${root}/orders/${target.id}/materials`,
    );
    const open = materials.filter(({ remaining }) => Number(remaining) > 0);
    if (open.length === 0) return;
    await go(press, `${root}/orders/${target.id}/materials/issue`, {
      lines: open.map(
        ({ id: materialId, item: { id: itemId }, remaining }) => ({
          materialId,
          quantity: remaining,
          ...(itemId === sealKit.id
            ? { lots: [{ lotId: lot.id, quantity: remaining }] }
            : {}),
        }),
      ),
    });
  };
  const floor = `${root}/floor/operations`;
  // Theo works these orders: the press account has a timer running on
  // Job 4412, which the production shots show, and Priya's week is handed
  // in (people.mjs).
  const worker = others.theo;

  const made = await orderFor("Job 4430", {
    quantity: "24",
    startDate: day(-12),
    dueDate: day(-6),
    customerName: "Brannock Dairy",
  });
  if (["draft", "released", "in_progress"].includes(made.status)) {
    if (made.status === "draft")
      await go(press, `${root}/orders/${made.id}/release`);
    await issueAll(made, sk5120);
    for (const [index, operation] of made.operations.entries()) {
      if (operation.status === "done") continue;
      const [from, till] = [
        [20, 17],
        [16.5, 15],
      ][index];
      await go(worker, `${floor}/${operation.id}/start`, {
        kind: "labour",
        ...ago(from),
      });
      await go(worker, `${floor}/${operation.id}/finish`, {
        good: "24",
        ...ago(till),
      });
    }
  }
  const housingLots = await lotsOf(housing.id);
  const finished = housingLots[0];

  const running = await orderFor("Job 8831", {
    quantity: "30",
    startDate: day(0),
    dueDate: day(4),
    customerName: "Harrow Valley Foods",
  });
  if (running.status === "draft") {
    await go(press, `${root}/orders/${running.id}/release`);
  }
  await issueAll(running, sk5133);
  const [pressIn] = running.operations;
  if (pressIn.status !== "running" && pressIn.status !== "in_progress") {
    if (Number(pressIn.goodQuantity) === 0) {
      await go(worker, `${floor}/${pressIn.id}/start`, {
        kind: "labour",
        ...ago(0.5),
      });
      await go(worker, `${floor}/${pressIn.id}/reports`, {
        kind: "good",
        quantity: "8",
      });
    }
  }

  // ---------------------------------------- work instruction, version 2
  // The running operation keeps version 1, so its page offers version 2.
  if (pressIn.workInstruction?.id !== instruction.id) {
    await press.call("PATCH", `${root}/operations/${pressIn.id}`, {
      workInstructionId: instruction.id,
    });
  }
  const current = await findInstruction();
  if ((current.published?.version ?? 0) < 2) {
    const draft =
      current.draft ??
      (await press.call(
        "POST",
        `${instructions}/${instruction.id}/versions`,
        {},
      ));
    const draftId = draft.id ?? draft.version?.id;
    await press.call(
      "POST",
      `${instructions}/${instruction.id}/versions/${draftId}/steps`,
      {
        title: "Check the seal depth",
        content: "Measure the depth from the face: 4.0 to 4.3 mm.",
        checkKind: "number",
        checkLabel: "Seal depth",
        min: "4.0",
        max: "4.3",
        unit: "mm",
        required: true,
      },
    );
    await press.call(
      "POST",
      `${instructions}/${instruction.id}/versions/${draftId}/publish`,
      { note: "Check the seal depth after pressing." },
    );
  }

  // --------------------------------------------------------- shipments
  for (const [reference, partner, quantity] of [
    ["Shipment BD-2207", "Brannock Dairy", "14"],
    ["Shipment HV-2219", "Harrow Valley Foods", "10"],
  ]) {
    await document(reference, {
      kind: "shipment",
      purpose: "customer",
      partnerName: partner,
      lines: [
        {
          itemId: housing.id,
          quantity,
          lots: [{ lotId: finished.id, quantity }],
        },
      ],
    });
  }

  // -------------------------------------------------------------- recall
  const RECALL = "Seal kits may leak under pressure";
  const { recalls } = await press.get(`/lots/${id}/recalls`, { q: RECALL });
  const recall =
    recalls.find((entry) => entry.title === RECALL) ??
    (await press.call("POST", `/lots/${id}/recalls`, {
      lotIds: [sk5120.id],
      title: RECALL,
      reason:
        "Northgate Seals reported a soft rubber compound in batch NG-24-1187.",
      hold: true,
      projectId: project,
      idempotencyKey: "docs-shots-recall-seal-kits",
    }));

  // ----------------------------------------------------------------- NCR
  const NCR = "Torn sealing lips on seal kits";
  const { issues } = await press.get(`/quality/workspace/${id}/issues`, {
    q: NCR,
  });
  let issue = issues.find((entry) => entry.task?.title === NCR);
  if (!issue) {
    issue = await press.call("POST", `/quality/workspace/${id}/issues`, {
      projectId: project,
      title: NCR,
      description:
        "Six of the first twenty kits from batch SK-5133 had a torn lip when unpacked at the seal press.",
      severity: "major",
      quantity: 6,
      assigneeIds: [priya.id],
      dueDate: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
  }
  let ncr = await press.get(`/quality/issue/${issue.id}`);
  if (ncr.lineItems.length === 0) {
    await press.call("POST", `/quality/issue/${issue.id}/lines`, {
      itemId: sealKit.id,
      lotId: sk5133.id,
      description: "Shaft seal kit, 32 mm",
      quantity: 10,
    });
    ncr = await press.get(`/quality/issue/${issue.id}`);
  }
  const [line] = ncr.lineItems;
  if (line.holdSuggested) {
    await go(press, `/quality/issue/${issue.id}/hold-lots`);
  }
  if (line.disposition === "pending") {
    await press.call(
      "PUT",
      `/quality/issue/${issue.id}/lines/${line.id}/disposition`,
      {
        disposition: "return_to_supplier",
        note: "Northgate Seals takes the rest of the batch back.",
      },
    );
  }
  if (ncr.actions.length === 0) {
    const due = (days) =>
      new Date(Date.now() + days * 86_400_000).toISOString();
    for (const [kind, title, days] of [
      ["containment", "Pull SK-5133 from the seal press", 0],
      ["root_cause", "Find out why the lips tear", 5],
      ["corrective", "Ask Northgate for a sturdier packing", 10],
      ["verification", "Check the next three deliveries", 30],
    ]) {
      await press.call("POST", `/quality/issue/${issue.id}/actions`, {
        kind,
        title,
        assigneeIds: [priya.id],
        dueDate: due(days),
      });
    }
  }
  if (!ncr.supplierId) {
    await press.call("PUT", `/quality/issue/${issue.id}/supplier`, {
      supplierId: supplier.id,
    });
  }

  // ---------------------------------------------------------------- SCAR
  const { scars } = await press.get(`/quality/workspace/${id}/scars`, {
    issueId: issue.id,
  });
  let scar = scars[0];
  if (!scar) {
    scar = await press.call("POST", `/quality/issue/${issue.id}/scars`, {
      sections: ["containment", "root_cause", "corrective_action"],
      request:
        "Six of twenty seal kits from your batch NG-24-1203 arrived with a torn sealing lip. Tell us how you protect the stock you still have, why the lips tore and what you change.",
      dueDate: day(10),
    });
  }
  const scarNow = await press.get(`/quality/scar/${scar.id}`);
  const status = scarNow.status ?? scarNow.scar?.status;
  if (status === "draft" || status === "sent") {
    const link = await shareLink(press, id, {
      recordType: "supplier_car",
      recordId: scar.id,
      kind: "scar",
      recipientName: "Hana Ostrowski",
    });
    const token = new URL(link.url).pathname.split("/").pop();
    const headers = {
      "x-share-token": token,
      Origin: process.env.PRESS_CLIENT_URL,
    };
    const base = process.env.PRESS_API_URL;
    const page = await (
      await fetch(`${base}/api/public-supplier/scar`, { headers })
    ).json();
    const revision = page.revision ?? page.scar?.revision;
    const answered = await fetch(`${base}/api/public-supplier/scar/answer`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Hana Ostrowski, quality manager",
        revision,
        responses: {
          containment:
            "We sorted the 1,200 kits still in our warehouse and found 31 more with a torn lip. They are scrapped.",
          root_cause:
            "The kits were packed loose in one box, so the metal cases cut the lips of the kits beside them in transport.",
          corrective_action:
            "From order 4410 every kit ships in its own tray. Our packers were trained on 12 December.",
        },
      }),
    });
    if (!answered.ok) {
      throw new Error(
        `SCAR answer -> ${answered.status}: ${(await answered.text()).slice(0, 300)}`,
      );
    }
  }

  // ------------------------------------------ preventive maintenance plan
  const PLAN = "Monthly check of the seal press";
  const plans = list(
    await press.get(`/maintenance/workspace/${id}/plans`, {
      workCenterId: sealPress.id,
    }),
    "plans",
  );
  let plan = plans.find((entry) => entry.name === PLAN);
  if (!plan) {
    plan = await press.call("POST", `/maintenance/workspace/${id}/plans`, {
      name: PLAN,
      description:
        "Check the hydraulics, change the oil every third month and test the guard.",
      projectId: project,
      workCenterId: sealPress.id,
      assigneeId: priya.id,
      frequency: "monthly",
      interval: 1,
      priority: "medium",
      estimatedMinutes: 90,
      takesOffline: true,
      leadDays: 7,
      startDate: day(4),
    });
    for (const [part, quantity, note] of [
      [oil, "2", "For the oil change"],
      [cylinderSeals, "1", "Only when the cylinder weeps"],
    ]) {
      await press.call("POST", `/maintenance/plans/${plan.id}/parts`, {
        itemId: part.id,
        quantity,
        siteId: site.id,
        note,
      });
    }
  }
  let orders = list(
    await press.get(`/maintenance/workspace/${id}/orders`, { planId: plan.id }),
    "orders",
  );
  if (orders.length === 0) {
    await press.call("POST", `/maintenance/plans/${plan.id}/generate-now`, {});
    orders = list(
      await press.get(`/maintenance/workspace/${id}/orders`, {
        planId: plan.id,
      }),
      "orders",
    );
  }
  // A plan due within its lead days makes its order as soon as it is saved,
  // before its parts are added: give that order the plan's parts.
  const orderParts = `/maintenance/orders/${orders[0].id}/parts`;
  if (list(await press.get(orderParts), "parts").length === 0) {
    for (const part of list(
      await press.get(`/maintenance/plans/${plan.id}/parts`),
      "parts",
    )) {
      await press.call("POST", orderParts, {
        itemId: part.itemId ?? part.item?.id,
        quantity: part.quantity,
        siteId: part.siteId ?? part.site?.id ?? site.id,
        note: part.note,
      });
    }
  }

  // -------------------------------------------------- service contract
  const service = `/service/${id}`;
  const CUSTOMER = "Brannock Dairy";
  const { customers } = await press.get(`/customers/${id}/customers`, {
    q: CUSTOMER,
  });
  const dairy =
    customers.find((entry) => entry.name === CUSTOMER) ??
    (await go(press, `/customers/${id}/customers`, {
      name: CUSTOMER,
      type: "Manufacturer",
      currency: "USD",
      email: "engineering@brannockdairy.example.com",
      contact: {
        name: "Tomas Reyes",
        email: "tomas.reyes@brannockdairy.example.com",
        role: "service",
      },
    }));
  const machine = await item("Packing machine PM-200", {
    supply: "make",
    tracking: "none",
  });
  const { units } = await press.get(`${service}/units`, { q: "PM200-0457" });
  const unit =
    units[0] ??
    (await press.call("POST", `${service}/units`, {
      customerId: dairy.id,
      itemId: machine.id,
      serialNumber: "PM200-0457",
      shippedOn: day(-700),
      labourWarrantyEnds: null,
      partsWarrantyEnds: null,
    }));
  const CONTRACT = "Care plan, PM-200 line";
  const { contracts } = await press.get(`${service}/contracts`, {
    q: CONTRACT,
  });
  const contract =
    contracts.find((entry) => entry.name === CONTRACT) ??
    (await press.call("POST", `${service}/contracts`, {
      customerId: dairy.id,
      name: CONTRACT,
      startsOn: day(-120),
      endsOn: day(245),
      responseHours: 8,
      includedVisits: 4,
      includedHours: "16",
      billing: "included",
      renewalNoticeDays: 30,
      unitIds: [unit.id],
      idempotencyKey: "docs-shots-contract-brannock",
    }));
  const job = async (title, fields) => {
    const { jobs } = await press.get(`${service}/jobs`, { q: title });
    return (
      jobs.find((entry) => entry.title === title) ??
      (await go(press, `${service}/jobs`, {
        projectId: serviceProject,
        customerId: dairy.id,
        unitId: unit.id,
        title,
        workSite: "customer_site",
        idempotencyKey: `docs-shots-${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`,
        ...fields,
      }))
    );
  };
  const spring = await job("Spring service of the PM-200", {
    dueDate: day(-40),
    assigneeIds: [priya.id],
  });
  if (spring.status !== "completed" && spring.status !== "done") {
    await go(press, `${service}/jobs/${spring.id}/start`);
    await press.call("POST", `${service}/jobs/${spring.id}/time`, {
      minutes: 330,
      endedAt: new Date(Date.now() - 39 * 86_400_000).toISOString(),
      note: "Service, belts and a test run",
    });
    await go(press, `${service}/jobs/${spring.id}/complete`, {
      resolution: "Changed the belts, cleaned the jaws and ran a test batch.",
      signedByName: "Tomas Reyes",
      idempotencyKey: "docs-shots-complete-spring-pm200",
    });
  }
  const contractJob = await job("Film jams at the sealing jaw", {
    problem: "The film jams at the sealing jaw two or three times a shift.",
    priority: "high",
    dueDate: day(1),
    assigneeIds: [press.id],
  });

  // -------------------------------------------------- controlled document
  const DOCUMENT = "Fitting shaft seals";
  const docs = list(
    await press.get(`/quality/workspace/${id}/controlled-documents`, {
      q: DOCUMENT,
    }),
    "documents",
  );
  let controlled = docs.find((entry) => entry.title === DOCUMENT);
  const readers = [press, priya, others.jonas, others.theo, others.sofia];
  // The procedure's text is a page; the pages live in a project that has them.
  const pagesProject =
    projects.find(
      (entry) => entry.pagesEnabled && entry.name === "Mobile app",
    ) ?? projects.find((entry) => entry.pagesEnabled);
  const PAGE = "Procedure: fitting shaft seals";
  const pages = list(
    await press.get(`/page/project/${pagesProject.id}`),
    "pages",
  );
  const page =
    pages.find((entry) => entry.title === PAGE) ??
    (await press.call("POST", `/page/project/${pagesProject.id}`, {
      title: PAGE,
      logoKind: "emoji",
      logoValue: "🔧",
      content: [
        "How to fit a 32 mm shaft seal in a pump housing on the seal press.",
        "",
        "1. Clean the bore with a lint-free cloth. No grease yet.",
        "2. Put a thin film of clean oil on the sealing lip.",
        "3. Press the seal in square until it sits on the shoulder.",
        "4. Measure the depth from the face: 4.0 to 4.3 mm.",
      ].join("\n"),
    }));
  if (!controlled) {
    controlled = await press.call(
      "POST",
      `/quality/workspace/${id}/controlled-documents`,
      {
        title: DOCUMENT,
        kind: "procedure",
        changeSummary: "First issue",
        bodyPageId: page.id,
      },
    );
  }
  const docPath = `/quality/controlled-document/${controlled.id}`;
  const revisionsOf = async () => (await press.get(docPath)).revisions;
  /** Takes a draft revision through review and approval. */
  const release = async (revision, effectiveFrom, changeSummary) => {
    const at = `${docPath}/revisions/${revision.id}`;
    if (revision.status === "draft") {
      if (!revision.body || changeSummary) {
        await press.call("PATCH", at, {
          bodyPageId: page.id,
          ...(changeSummary ? { changeSummary } : {}),
        });
      }
      await press.call("POST", `${at}/submit`, {});
    }
    if (revision.status === "draft" || revision.status === "in_review") {
      await priya.call("POST", `${at}/approve`, {
        effectiveFrom,
        signature: { password: PASSWORD, meaning: "approved" },
      });
    }
  };
  let revisions = await revisionsOf();
  const rev1 = revisions.find((entry) => entry.revision === 1);
  await release(rev1, day(0));
  const doc = await press.get(docPath);
  if (doc.readers.assigned === 0) {
    await press.call("PUT", `${docPath}/readers`, {
      userIds: readers.map((session) => session.id),
    });
    for (const reader of [press, priya, others.jonas]) {
      await reader.call("POST", `${docPath}/acknowledge`, {
        revisionId: rev1.id,
      });
    }
  }
  if (!doc.links.some((link) => link.targetId === instruction.id)) {
    for (const link of doc.links) {
      await press.call("DELETE", `${docPath}/links/${link.id}`);
    }
    await press.call("POST", `${docPath}/links`, {
      targetType: "work_instruction",
      targetId: instruction.id,
    });
  }
  revisions = await revisionsOf();
  if (!revisions.some((entry) => entry.revision === 2)) {
    await press.call("POST", `${docPath}/revisions`, {});
    revisions = await revisionsOf();
  }
  const rev2 = revisions.find((entry) => entry.revision === 2);
  await release(
    rev2,
    day(7),
    rev2.changeSummary ? undefined : "Measure the seal depth after pressing.",
  );

  // --------------------------------------------------------------- course
  const COURSE = "Fitting shaft seals, revision 2";
  const courses = list(
    await press.get(`/training/${id}/courses`, { q: COURSE }),
    "courses",
  );
  let course = courses.find((entry) => entry.title === COURSE);
  if (!course) {
    course = await press.call("POST", `/training/${id}/courses`, {
      title: COURSE,
      description: "What changes on the seal press: the depth check.",
      pageIds: [page.id],
      passMark: 80,
      estimatedMinutes: 10,
    });
  }
  const coursePath = `/training/${id}/courses/${course.id}`;
  const detail = await press.get(coursePath);
  const known = detail.course ?? detail;
  if ((known.questions ?? detail.questions ?? []).length === 0) {
    await press.call("PUT", `${coursePath}/questions`, {
      questions: [
        {
          kind: "single",
          prompt: "How deep must the seal sit?",
          options: [
            { id: "a", text: "3.5 to 3.8 mm" },
            { id: "b", text: "4.0 to 4.3 mm" },
            { id: "c", text: "As deep as it goes" },
          ],
          correct: ["b"],
        },
        {
          kind: "true_false",
          prompt: "You measure the depth before you press the seal in.",
          options: [],
          correct: ["false"],
        },
      ],
    });
  }
  if ((known.pageIds ?? known.pages ?? detail.pages ?? []).length === 0) {
    await press.call("PATCH", coursePath, { pageIds: [page.id] });
  }
  if (known.status !== "active") {
    await press.call("POST", `${coursePath}/status`, { status: "active" });
  }
  let assignments = list(
    await press.get(`${coursePath}/assignments`),
    "assignments",
  );
  if (assignments.length === 0) {
    await press.call("POST", `${coursePath}/assignments`, {
      targets: [priya, others.jonas, others.theo, others.sofia].map(
        (session) => ({ kind: "person", id: session.id }),
      ),
      dueOn: day(6),
      note: "Before the new revision is in force.",
    });
    assignments = list(
      await press.get(`${coursePath}/assignments`),
      "assignments",
    );
  }
  // Priya and Jonas were trained at the press already.
  for (const assignment of assignments) {
    const trained = [priya, others.jonas].some(
      (session) => session.id === assignment.targetId,
    );
    if (!trained || assignment.done > 0) continue;
    await press.call(
      "POST",
      `/training/${id}/assignments/${assignment.id}/completions`,
      {
        userId: assignment.targetId,
        completedOn: day(-1),
        note: "Trained at the press",
      },
    );
  }

  return {
    issue: issue.id,
    scar: scar.id,
    recall: recall.id ?? recall.recall?.id,
    sealLot: sk5120.id,
    preventiveOrder: orders[0].id,
    contract: contract.id ?? contract.contract?.id,
    contractJob: contractJob.id,
    document: controlled.id ?? controlled.document?.id,
    course: course.id ?? course.course?.id,
    operation: pressIn.id,
  };
}
