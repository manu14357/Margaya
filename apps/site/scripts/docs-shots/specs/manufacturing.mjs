/**
 * Screenshots for the manufacturing modules: an item's page with its 3D
 * model, its structure, an engineering change, an NCR and the maintenance
 * orders (apps/docs/core/manufacturing/items.mdx, item-methods.mdx,
 * engineering-changes.mdx, quality.mdx and maintenance.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. The modules, items and records are fictional; the
 * first run creates them in the demo workspace and later runs reuse them.
 * The 3D model is a flanged bearing block this file draws itself. The API
 * needs file storage and 3D conversion on for its picture.
 */

import { DEMO_USERS, DEMO_WORKSPACE, signIn } from "../../press/seed-demo.mjs";
import { ensureLineDemo } from "./inspections.mjs";

const line = await ensureLineDemo();
const demo = await ensureManufacturing();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };

/** Waits for the picture the server draws of the model, then the viewer. */
async function modelReady(page) {
  await page
    .getByRole("button", { name: "Fit to view" })
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(() => {});
  await page.waitForTimeout(4_000);
}

export default [
  {
    name: "items/item-page",
    url: (seed) => `${ws(seed)}/items/item/${demo.assembly}`,
    ready: "Bearing block",
    prepare: modelReady,
    viewport: VIEWPORT,
  },
  {
    name: "items/structure",
    url: (seed) => `${ws(seed)}/items/item/${demo.assembly}?view=structure`,
    ready: "How it is made",
    viewport: VIEWPORT,
  },
  {
    name: "items/changes",
    url: (seed) => `${ws(seed)}/items?tab=changes`,
    ready: "Widen the bearing seat tolerance",
    viewport: VIEWPORT,
  },
  {
    name: "quality/issue",
    url: (seed) => `${ws(seed)}/quality/issues/${demo.issue}`,
    ready: "Bearing seat out of tolerance",
    viewport: VIEWPORT,
  },
  {
    name: "maintenance/orders",
    url: (seed) => `${ws(seed)}/maintenance`,
    ready: "Spindle vibration on lathe 3",
    viewport: VIEWPORT,
  },
];

async function ensureManufacturing() {
  const press = await signIn(DEMO_USERS.press);
  const priya = await signIn(DEMO_USERS.priya);
  const workspace = (await press.get("/auth/organization/list")).find(
    (entry) => entry.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  const id = workspace.id;
  for (const app of ["items", "quality", "maintenance"]) {
    await press.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }

  const find = async (name) =>
    (
      await press.get(`/items/workspace/${id}`, { q: name, limit: 50 })
    ).items.find((item) => item.name === name);
  const known = await find("Bearing block assembly");
  if (known) {
    const issues = (await press.get(`/quality/workspace/${id}/issues`)).issues;
    // Other sections add newer issues, so look for this one.
    const issue = issues.find(
      (entry) => entry.task?.title === "Bearing seat out of tolerance",
    );
    return { assembly: known.id, issue: issue.id };
  }

  const item = (name, extra) =>
    press.call("POST", `/items/workspace/${id}`, {
      name,
      kind: "part",
      ...extra,
    });
  const assembly = await item("Bearing block assembly", {
    supply: "make",
    description: "Carries the main roller shaft on the packing line.",
  });
  const block = await item("Bearing block, machined", { supply: "make" });
  const bearing = await item("Ball bearing 6205", { supply: "buy" });
  const bolt = await item("Hex bolt M10x35", { supply: "buy" });
  const bar = await item("Cast iron blank", {
    kind: "material",
    supply: "buy",
  });

  const method = async (owner, lines, operations) => {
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
  await method(
    block,
    [[bar, "1"]],
    [
      { name: "Mill faces", setupMinutes: "20", runMinutes: "6" },
      { name: "Bore bearing seat", setupMinutes: "15", runMinutes: "4.5" },
    ],
  );
  await method(
    assembly,
    [
      [block, "1"],
      [bearing, "1"],
      [bolt, "4"],
    ],
    [
      { name: "Press in bearing", setupMinutes: "5", runMinutes: "2" },
      { name: "Check rotation", type: "inspection", runMinutes: "1" },
    ],
  );
  await uploadModel(press, id, assembly.id);

  const project = line.project.id;
  const reason = "One bearing in forty is too tight to press in.";
  const change = await press.call("POST", `/change-request/workspace/${id}`, {
    title: "Widen the bearing seat tolerance",
    reason,
    items: [{ itemId: block.id, changeType: "revision" }],
  });
  if (!change.id) throw new Error("The change request was not created");
  await press.call("POST", `/change-request/workspace/${id}`, {
    title: "Use zinc-plated bolts on the packing line",
    reason: "Uncoated bolts rust within a year.",
    items: [{ itemId: bolt.id, changeType: "revision" }],
  });

  const inDays = (days) =>
    new Date(Date.now() + days * 86_400_000).toISOString();
  const issue = await press.call("POST", `/quality/workspace/${id}/issues`, {
    projectId: project,
    title: "Bearing seat out of tolerance",
    description:
      "Measured 52.06 mm on three blocks of lot 2417; the drawing allows 52.00 to 52.03 mm.",
    severity: "major",
    quantity: 12,
    assigneeIds: [priya.id],
    dueDate: inDays(5),
    lines: [
      {
        itemId: block.id,
        description: "Bearing block, machined",
        lotOrSerial: "2417",
        quantity: 12,
      },
    ],
    actions: [
      { kind: "containment", title: "Quarantine lot 2417" },
      { kind: "correction", title: "Reset the boring bar offset" },
      { kind: "verification", title: "Measure the next ten blocks" },
    ],
  });

  const center = async (name) =>
    press.call("POST", `/maintenance/workspace/${id}/work-centers`, { name });
  const lathe = await center("Lathe 3");
  const press2 = await center("Press 2");
  const conveyor = await center("Packing conveyor");
  const order = (title, body) =>
    press.call("POST", "/maintenance/orders", {
      projectId: project,
      title,
      ...body,
    });
  await order("Spindle vibration on lathe 3", {
    source: "reactive",
    severity: "support_required",
    workCenterId: lathe.id,
    assigneeIds: [priya.id],
    dueDate: inDays(1),
  });
  await order("Replace the conveyor belt", {
    workCenterId: conveyor.id,
    dueDate: inDays(6),
  });
  await order("Grease the press guides", {
    workCenterId: press2.id,
    dueDate: inDays(12),
  });
  return { assembly: assembly.id, issue: issue.id };
}

/** Uploads the model and waits until the server has drawn its picture. */
async function uploadModel(session, workspaceId, itemId) {
  const files = `/workspace/${workspaceId}/records/item/${itemId}/files`;
  const bytes = bearingBlock();
  const meta = {
    fileName: "bearing-block.stl",
    contentType: "application/octet-stream",
    size: bytes.length,
    kind: "file",
  };
  const upload = await session.call("POST", `${files}/upload`, meta);
  const sent = await fetch(upload.uploadUrl, {
    method: "PUT",
    headers: upload.headers,
    body: bytes,
  });
  if (!sent.ok) throw new Error(`Model upload failed: ${sent.status}`);
  await session.call("POST", files, { ...meta, key: upload.key });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const [file] = (await session.get(files)).files;
    if (file.model?.posterUrl) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  console.warn("  The model has no picture yet; is 3D conversion on?");
}

/**
 * A flanged bearing block as binary STL, in millimetres: a base plate and a
 * thick ring standing on it.
 */
function bearingBlock() {
  const triangles = [];
  const quad = (a, b, c, d) => triangles.push([a, b, c], [a, c, d]);
  const box = ([x0, y0, z0], [x1, y1, z1]) => {
    const p = (x, y, z) => [x, y, z];
    quad(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0));
    quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));
    quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));
    quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1));
    quad(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1));
    quad(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1));
  };
  const ring = (center, inner, outer, y0, y1, steps = 72) => {
    const at = (radius, step, y) => {
      const angle = (2 * Math.PI * step) / steps;
      return [radius * Math.cos(angle), y, center + radius * Math.sin(angle)];
    };
    for (let i = 0; i < steps; i += 1) {
      const j = i + 1;
      quad(
        at(outer, i, y1),
        at(outer, j, y1),
        at(outer, j, y0),
        at(outer, i, y0),
      );
      quad(
        at(inner, i, y0),
        at(inner, j, y0),
        at(inner, j, y1),
        at(inner, i, y1),
      );
      quad(
        at(inner, i, y1),
        at(inner, j, y1),
        at(outer, j, y1),
        at(outer, i, y1),
      );
      quad(
        at(outer, i, y0),
        at(outer, j, y0),
        at(inner, j, y0),
        at(inner, i, y0),
      );
    }
  };
  box([-70, -25, 0], [70, 25, 16]);
  box([-38, -18, 16], [-27, 18, 48]);
  box([27, -18, 16], [38, 18, 48]);
  ring(52, 26, 38, -20, 20);
  ring(52, 14, 18, -14, 14);
  ring(52, 22, 26, -14, 14);

  const data = Buffer.alloc(84 + triangles.length * 50);
  data.writeUInt32LE(triangles.length, 80);
  triangles.forEach((triangle, index) => {
    const at = 84 + index * 50 + 12;
    triangle.flat().forEach((value, part) => {
      data.writeFloatLE(value, at + part * 4);
    });
  });
  return data;
}
