/**
 * Screenshots of tools the other manufacturing sections don't show: picking a
 * list on a phone, a saved view with several rows chosen, a gauge R&R study,
 * a tool's life, the step order read from a 3D model, and an order import
 * that finds a customer who isn't there yet
 * (apps/docs/core/manufacturing/inventory-counts-and-scanning.mdx,
 * app-records.mdx, quality.mdx, maintenance.mdx, work-instructions.mdx and
 * set-up-a-new-plant.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. Everything is fictional and looked up before it is
 * created, so the file can run again. It builds on the Production, Inventory
 * and Sales demo data, which their spec files seed when imported. The import
 * only checks its file; nothing in it is saved.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";
import { acknowledged, workProject } from "../lib.mjs";
import "./production.mjs";
import "./inventory.mjs";
import "./sales.mjs";

const day = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const demo = await ensureExtras();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The pump drive's instruction: step title, then the parts it is about. */
const STEP_PARTS = [
  ["Fit the guard", ["Guard"]],
  ["Set the motor unit on the base", ["Motor unit"]],
  ["Bolt the motor to its bracket", ["Motor", "Bracket"]],
  ["Clamp the base plate to the bench", ["Base plate"]],
];
const MODEL_DIALOG = '[data-slot="instruction-model-dialog"]';

async function openStepModel(page, title) {
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "3D view" }).click();
  const dialog = page.locator(MODEL_DIALOG);
  await dialog.waitFor();
  return dialog;
}

/** Two orders from another system; one names a customer nobody has added. */
const [ROLLER, BELT, GEARBOX] = demo.orderItems;
const OPEN_ORDERS = [
  "order,customer,customer_po,item,quantity,unit_price,promised_date",
  `SO-20817,Harrow Valley Foods,HVF-2304,${ROLLER},80,19.80,${day(14)}`,
  `SO-20817,,,${BELT},12,43.50,${day(14)}`,
  `SO-20822,Redfern Orchards,RO-0457,${GEARBOX},3,389.00,${day(21)}`,
  "",
].join("\n");

export default [
  {
    name: "inventory/pick-phone",
    url: (seed) => `${ws(seed)}/inventory/scan?view=pick`,
    ready: demo.pickingNumber,
    prepare: async (page) => {
      await page.getByText(demo.pickingNumber).first().click();
      await page.getByText("Shipping carton 400 x 300").first().waitFor();
    },
    viewport: PHONE,
  },
  {
    name: "sales/orders-bulk",
    url: (seed) => `${ws(seed)}/sales?tab=orders`,
    ready: "Lindqvist Packaging",
    prepare: async (page) => {
      await page.getByRole("button", { name: /^Views/ }).click();
      await page.getByRole("menuitem", { name: demo.view }).first().click();
      await page.waitForTimeout(1_000);
      const rows = page.getByRole("checkbox", { name: /^Select SO-/ });
      await rows.first().waitFor();
      const count = Math.min(await rows.count(), 3);
      for (let index = 0; index < count; index += 1) {
        await rows.nth(index).click();
      }
      await page.getByRole("button", { name: "Change a field" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Field").click();
      await page
        .getByRole("option", { name: /^Promised/ })
        .first()
        .click();
      await dialog.locator('input[type="date"]').fill(day(28));
    },
    viewport: VIEWPORT,
  },
  {
    name: "quality/gauge-study",
    url: (seed) =>
      `${ws(seed)}/quality/gauges/${demo.gauge}/studies/${demo.study}`,
    ready: "distinct categories",
    prepare: async (page) => {
      await page
        .getByRole("heading", { name: "Results", exact: true })
        .first()
        .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
    },
    viewport: VIEWPORT,
  },
  {
    name: "maintenance/tool-life",
    url: (seed) => `${ws(seed)}/maintenance/tools/${demo.tool}`,
    ready: "Tool life",
    viewport: VIEWPORT,
  },
  {
    name: "production/step-order",
    url: (seed) =>
      `${ws(seed)}/production/instructions/${demo.modelInstruction}`,
    ready: STEP_PARTS[0][0],
    prepare: async (page) => {
      // The first run gives each step its view of the model, as a person does.
      for (const [index, [title, parts]] of STEP_PARTS.entries()) {
        if (demo.modelled) break;
        const dialog = await openStepModel(page, title);
        if (index === 0) {
          await dialog.locator('input[type="file"]').setInputFiles({
            name: "pump-drive.glb",
            mimeType: "model/gltf-binary",
            buffer: pumpDrive(),
          });
        }
        const part = (name) =>
          dialog.getByRole("checkbox", { name, exact: true });
        await part(parts[0]).waitFor({ timeout: 90_000 });
        for (const name of parts) await part(name).click();
        await dialog
          .getByRole("button", { name: "This step", exact: true })
          .click();
        await dialog.getByRole("button", { name: "Save view" }).click();
        await dialog.waitFor({ state: "detached", timeout: 60_000 });
      }
      const dialog = await openStepModel(page, STEP_PARTS[0][0]);
      await dialog
        .getByRole("checkbox", { name: "Guard", exact: true })
        .waitFor({ timeout: 90_000 });
      await dialog.getByRole("tab", { name: "Order" }).click();
      await dialog.getByRole("button", { name: "Suggest order" }).click();
      await dialog.getByRole("button", { name: "Use this order" }).waitFor();
      await page
        .getByText("3D view saved")
        .first()
        .waitFor({ state: "hidden" });
      await page.waitForTimeout(1_500);
    },
    viewport: VIEWPORT,
  },
  {
    name: "sales/import-open-orders",
    url: (seed) => `${ws(seed)}/sales?tab=orders`,
    ready: "Lindqvist Packaging",
    prepare: async (page) => {
      await page
        .getByRole("button", { name: "Import open orders" })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.locator('input[type="file"]').setInputFiles({
        name: "open-sales-orders.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(OPEN_ORDERS),
      });
      await dialog.getByRole("button", { name: "Check file" }).click();
      await dialog.getByText("Redfern Orchards").first().waitFor();
      const create = dialog.getByRole("checkbox").first();
      if (!(await create.isChecked())) await create.click();
      // Ticking checks the file again; then it could be imported. It isn't.
      await dialog
        .getByRole("button", { name: "Import", exact: true })
        .waitFor();
      await page.waitForTimeout(1_500);
    },
    clip: { selector: "[role=dialog]", pad: 0 },
    viewport: VIEWPORT,
  },
];

async function ensureExtras() {
  const press = await signIn(DEMO_USERS.press);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of ["quality", "maintenance"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const itemNamed = async (name) => {
    const { items } = await press.get(`/items/workspace/${id}`, {
      q: name,
      limit: 50,
    });
    const found = items.find((entry) => entry.name === name);
    if (!found) throw new Error(`The demo item "${name}" is missing`);
    return found;
  };

  // -------------------------------------------------------- picking list
  // Two shelves, brought to the packing bench for one job.
  const PICK_TASK = "Pack the Kestrel Marine order";
  const picking = `/inventory/${id}/picking-lists`;
  let list = (await press.get(picking)).lists.find(
    (entry) => entry.task?.title === PICK_TASK,
  );
  if (!list) {
    const project = await workProject(press, id, "production");
    const task = await press.call("POST", `/task/${project.id}`, {
      title: PICK_TASK,
      description: "",
      priority: "medium",
      status: "to-do",
    });
    const items = [];
    for (const [name, quantity] of [
      ["Shipping carton 400 x 300", 24],
      ["Pallet wrap, clear", 2],
      ["Packing tape, 50 mm", 6],
      ["Corner protectors", 48],
    ]) {
      items.push({ itemId: (await itemNamed(name)).id, quantity });
    }
    await acknowledged(press, "PUT", `/items/task/${task.id}`, { items });
    const { locations } = await press.get(`/inventory/${id}/locations`, {
      q: "PK-B-01",
      view: "all",
    });
    await press.call("POST", picking, {
      taskId: task.id,
      toBinId: locations.find((entry) => entry.code === "PK-B-01").id,
      assigneeId: press.id,
      idempotencyKey: "docs-shots-picking-1",
    });
    list = (await press.get(picking)).lists.find(
      (entry) => entry.task?.title === PICK_TASK,
    );
  }

  // ---------------------------------------------- items of the import file
  const orderItems = [];
  for (const name of [
    "Conveyor roller, 50 mm",
    "Drive belt, 1200 mm",
    "Gearbox, small",
  ]) {
    orderItems.push((await itemNamed(name)).number);
  }

  // ---------------------------------------------------------- saved view
  const view = "To ship, soonest first";
  const { views } = await press.get(`/list-view/${id}`, {
    list: "sales-orders",
  });
  if (!views.some((entry) => entry.name === view)) {
    await press.call("POST", `/list-view/${id}`, {
      list: "sales-orders",
      name: view,
      filters: { status: "to_ship", sort: "due" },
      shared: true,
    });
  }

  // --------------------------------------------------------- gauge study
  const register = await press.get(`/asset-register/workspace/${id}`, {
    limit: 200,
  });
  const assets = register.items ?? register;
  const asset =
    assets.find((entry) => entry.code === "MIC-14") ??
    (await press.call("POST", "/asset-register", {
      workspaceId: id,
      kind: "asset",
      name: "Outside micrometer, 50 to 75 mm",
      code: "MIC-14",
    }));
  await press.call("PUT", `/quality/gauge/${asset.id}`, {
    calibrationIntervalDays: 365,
  });
  const studies = `/quality/gauge/${asset.id}/studies`;
  const STUDY = "Roller diameter, yearly study";
  const known = await press.get(studies);
  const study =
    (known.studies ?? known).find((entry) => entry.name === STUDY) ??
    (await press.call("POST", studies, {
      name: STUDY,
      method: "anova",
      studiedOn: day(-6),
      operators: ["Jonas Weber", "Sofia Duarte", "Theo Okafor"],
      partCount: 10,
      trialCount: 3,
      unit: "mm",
      tolerance: 0.2,
      readings: studyReadings(),
      note: "Ten rollers from two orders, measured in a mixed order.",
    }));

  // ----------------------------------------------------------- tool life
  const tools = `/maintenance/workspace/${id}/tools`;
  const TOOL = "End mill, 12 mm, four flutes";
  const crib = await press.get(tools, { q: TOOL });
  let tool = (crib.tools ?? crib.items ?? crib).find(
    (entry) => entry.name === TOOL,
  );
  if (!tool) {
    tool = await press.call("POST", tools, {
      name: TOOL,
      serialNumber: "EM12-07",
      lifeLimit: 500,
    });
    for (const use of [
      { quantity: 180, note: "First week on the housing job" },
      { quantity: 210, note: "Second week" },
      { quantity: -4, note: "Counted twice on the late shift" },
      { quantity: 76 },
    ]) {
      await press.call("POST", `/maintenance/tools/${tool.id}/uses`, use);
    }
  }

  // ------------------------------------------- instruction with a model
  const instructions = `/work-instructions/${id}/instructions`;
  const NAME = "Assemble the pump drive";
  const found = await press.get(instructions, { q: NAME });
  let instruction = (found.instructions ?? found).find(
    (entry) => entry.name === NAME,
  );
  if (!instruction) {
    instruction = await press.call("POST", instructions, {
      name: NAME,
      description: "From the base plate to the guard.",
    });
    const made = await press.get(`${instructions}/${instruction.id}`);
    const draft = made.draft?.id ?? made.draftVersionId ?? made.version?.id;
    for (const [title, content] of [
      ["Fit the guard", "Lower the guard over the motor and fit four screws."],
      [
        "Set the motor unit on the base",
        "Line the bracket up with the slots in the base plate.",
      ],
      [
        "Bolt the motor to its bracket",
        "Tighten the four bolts crosswise to 25 Nm.",
      ],
      [
        "Clamp the base plate to the bench",
        "Check with a level before you go on.",
      ],
    ]) {
      await press.call(
        "POST",
        `${instructions}/${instruction.id}/versions/${draft}/steps`,
        { title, content },
      );
    }
  }
  const full = await press.get(`${instructions}/${instruction.id}`);

  return {
    pickingNumber: list.number,
    view,
    orderItems,
    gauge: asset.id,
    study: study.id,
    tool: tool.id,
    modelInstruction: instruction.id,
    modelled: JSON.stringify(full).includes('"partIds"'),
  };
}

/**
 * Three people measure ten rollers three times each, in millimetres. The same
 * numbers every run: a small offset per person and a fixed scatter.
 */
function studyReadings() {
  const rollers = [
    60.031, 59.952, 60.074, 60.012, 59.935, 60.048, 59.981, 60.092, 59.963,
    60.022,
  ];
  const offsets = [0, 0.002, -0.003];
  const scatter = [0.003, -0.002, 0.001, -0.004, 0.002, 0, 0.004, -0.001];
  return offsets.map((offset, person) =>
    rollers.map((size, roller) =>
      [0, 1, 2].map((trial) =>
        Number(
          (
            size +
            offset +
            scatter[(person * 5 + roller * 3 + trial * 7) % scatter.length]
          ).toFixed(3),
        ),
      ),
    ),
  );
}

/**
 * A small assembly as binary glTF, in millimetres as metres: a base plate, a
 * motor unit (a motor on a bracket) and a cover (a guard with a handle).
 */
function pumpDrive() {
  const box = [
    [
      -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5,
      -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
    ],
    [
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1,
      2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3,
    ],
  ];
  // A cylinder along x, for the motor.
  const round = [[], []];
  const STEPS = 48;
  for (let step = 0; step < STEPS; step += 1) {
    const angle = (2 * Math.PI * step) / STEPS;
    const [y, z] = [Math.cos(angle) / 2, Math.sin(angle) / 2];
    round[0].push(-0.5, y, z, 0.5, y, z);
    const [a, b] = [step * 2, ((step + 1) % STEPS) * 2];
    round[1].push(a, b, a + 1, b, b + 1, a + 1);
    round[1].push(STEPS * 2, b, a, STEPS * 2 + 1, a + 1, b + 1);
  }
  round[0].push(-0.5, 0, 0, 0.5, 0, 0);

  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  let length = 0;
  const add = (buffer, accessor) => {
    bufferViews.push({
      buffer: 0,
      byteOffset: length,
      byteLength: buffer.length,
    });
    accessors.push({ bufferView: bufferViews.length - 1, ...accessor });
    const padded = Buffer.concat([
      buffer,
      Buffer.alloc((4 - (buffer.length % 4)) % 4),
    ]);
    chunks.push(padded);
    length += padded.length;
    return accessors.length - 1;
  };
  const COLORS = [
    [0.42, 0.47, 0.52, 1],
    [0.16, 0.45, 0.38, 1],
    [0.78, 0.6, 0.2, 1],
    [0.66, 0.7, 0.74, 1],
    [0.25, 0.28, 0.31, 1],
  ];
  const meshes = [box, round, box, box, box].map(([points, faces], index) => ({
    primitives: [
      {
        attributes: {
          POSITION: add(Buffer.from(new Float32Array(points).buffer), {
            componentType: 5126,
            count: points.length / 3,
            type: "VEC3",
            min: [-0.5, -0.5, -0.5],
            max: [0.5, 0.5, 0.5],
          }),
        },
        indices: add(Buffer.from(new Uint16Array(faces).buffer), {
          componentType: 5123,
          count: faces.length,
          type: "SCALAR",
        }),
        material: index,
      },
    ],
  }));
  const node = (name, mesh, translation, scale) => ({
    name,
    mesh,
    translation,
    scale,
  });
  const bin = Buffer.concat(chunks);
  let json = Buffer.from(
    JSON.stringify({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [
        { name: "Pump drive", children: [1, 2, 5] },
        node("Base plate", 0, [0, 0, 0], [0.26, 0.014, 0.16]),
        { name: "Motor unit", children: [3, 4], translation: [0, 0.055, 0] },
        node("Motor", 1, [0, 0.025, 0], [0.15, 0.09, 0.09]),
        node("Bracket", 2, [0, -0.034, 0], [0.12, 0.028, 0.1]),
        { name: "Cover", children: [6, 7], translation: [0, 0.138, 0] },
        node("Guard", 3, [0, 0, 0], [0.22, 0.006, 0.14]),
        node("Handle", 4, [0, 0.012, 0], [0.07, 0.018, 0.014]),
      ],
      meshes,
      materials: COLORS.map((baseColorFactor) => ({
        pbrMetallicRoughness: {
          baseColorFactor,
          metallicFactor: 0.1,
          roughnessFactor: 0.7,
        },
        doubleSided: true,
      })),
      accessors,
      bufferViews,
      buffers: [{ byteLength: bin.length }],
    }),
  );
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const words = (...values) => {
    const buffer = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => {
      buffer.writeUInt32LE(value, index * 4);
    });
    return buffer;
  };
  return Buffer.concat([
    words(0x46546c67, 2, 12 + 8 + json.length + 8 + bin.length),
    words(json.length, 0x4e4f534a),
    json,
    words(bin.length, 0x004e4942),
    bin,
  ]);
}
