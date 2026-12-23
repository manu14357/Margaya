import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryCountTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  siteTable,
  taskItemTable,
  taskTable,
  unitTable,
  workspaceAppTable,
  workspaceTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { postStock } from "../../apps/api/src/inventory/ledger";
import { resetPinBudgetMemory } from "../../apps/api/src/shared-device/pin-budget";
import { resetLockoutAuditMemory } from "../../apps/api/src/shared-device/unlock";
import { withSafePosting } from "../../apps/api/src/utils/posting";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
import { createProjectFixture } from "./helpers/fixtures";
import {
  authPost,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// What a person unlocked on a shared device reaches of stock: exactly the
// calls of the floor Scan page (apps/api/src/shared-device/scope.ts). The
// owner holds the device here, so every refusal is the device's and not the
// role's.

type App = ReturnType<typeof createApp>["app"];
// biome-ignore lint/suspicious/noExplicitAny: response bodies under test
type Json = any;

const PASSWORD = "correct horse battery staple";
const PIN = "482915";

let app: App;
let ownerId: string;
let ownerCookie: string;
let workspaceId: string;
let siteId: string;
let itemId: string;
let binA: string;
let binB: string;

/** The cookies a browser holds after `response`, on top of `cookie`. */
function keep(cookie: string, response: Response) {
  const jar = new Map(
    cookie
      .split("; ")
      .filter(Boolean)
      .map((pair) => {
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)] as const;
      }),
  );
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const at = pair.indexOf("=");
    const value = pair.slice(at + 1);
    if (!value || /max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
    else jar.set(pair.slice(0, at), value);
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function request(cookie: string, method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: {
      cookie,
      Origin: ORIGIN,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function bin(code: string) {
  const [row] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: `Shelf ${code}`, code })
    .returning();
  const id = row?.id ?? "";
  await db
    .insert(inventoryLocationTable)
    .values({ registerItemId: id, workspaceId, siteId });
  return id;
}

async function seed() {
  const signUp = await signUpWithSession(app, "owner@example.com");
  ownerId = signUp.user.id;
  ownerCookie = signUp.cookie;
  workspaceId = `workspace-${randomUUID()}`;
  await db.insert(workspaceTable).values({
    id: workspaceId,
    name: "Plant",
    slug: `plant-${randomUUID()}`,
    createdAt: new Date(),
  });
  await db.insert(workspaceUserTable).values({
    workspaceId,
    userId: ownerId,
    role: "owner",
    joinedAt: new Date(),
  });
  await db.insert(workspaceAppTable).values(
    ["inventory", "purchasing"].map((appKey) => ({
      workspaceId,
      appKey,
      enabled: true,
      enabledBy: ownerId,
    })),
  );
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  siteId = site?.id ?? "";
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: "P-1",
      kind: "part",
      name: "Bracket",
      unitId: unit?.id ?? "",
      tracking: "quantity",
    })
    .returning();
  itemId = item?.id ?? "";
  binA = await bin("A");
  binB = await bin("B");
  await withSafePosting(
    {
      workspaceId,
      userId: ownerId,
      scope: "test.stock",
      recordType: "test",
      recordId: "t1",
      lock: async () => ({}),
    },
    (_row, context) =>
      postStock(context, {
        workspaceId,
        userId: ownerId,
        postingDate: "2026-12-10",
        shortStock: "refuse",
        entries: [
          { itemId, siteId, binId: binA, quantity: "10", entryType: "receipt" },
        ],
      }),
  );
}

/** A blind count of the whole site, open for counting. */
async function openCount() {
  const base = `/api/inventory/${workspaceId}/counts`;
  const created = await request(ownerCookie, "POST", base, { siteId });
  expect(created.status).toBe(200);
  const { id } = (await created.json()) as Json;
  const started = await request(ownerCookie, "POST", `${base}/${id}/start`);
  expect(started.status).toBe(200);
  return id as string;
}

/** Enrols a tablet and unlocks it as the owner; returns its cookies. */
async function unlockedDevice(body: Json = { name: "Dock tablet" }) {
  const settings = await request(
    ownerCookie,
    "PUT",
    `/api/shared-device/workspace/${workspaceId}/settings`,
    { enabled: true, pinRequired: false, idleMinutes: 2 },
  );
  expect(settings.status).toBe(200);
  expect(
    (await request(ownerCookie, "PUT", "/api/shared-device/pin", { pin: PIN }))
      .status,
  ).toBe(200);
  const enrolled = await request(
    ownerCookie,
    "POST",
    `/api/shared-device/workspace/${workspaceId}/devices`,
    body,
  );
  expect(enrolled.status).toBe(200);
  const { setupCode } = (await enrolled.json()) as Json;
  let cookie = keep(
    "",
    await authPost(app, "/sign-in/email", {
      email: "owner@example.com",
      password: PASSWORD,
    }),
  );
  const redeemed = await authPost(
    app,
    "/shared-device/redeem",
    { code: setupCode },
    { cookie },
  );
  expect(redeemed.status).toBe(200);
  cookie = keep(cookie, redeemed);
  const unlocked = await authPost(
    app,
    "/shared-device/unlock",
    { userId: ownerId, pin: PIN },
    { cookie },
  );
  expect(unlocked.status).toBe(200);
  return keep(cookie, unlocked);
}

/** "METHOD /path" of each call the Scan page makes, as the router names it. */
const SCAN_PAGE_ROUTES = [
  "GET /scan",
  "GET /scan/bins/:binId",
  "GET /scan/items/:itemId",
  "GET /counts",
  "GET /counts/:countId",
  "GET /counts/:countId/lines",
  "POST /counts/:countId/entries",
  "POST /moves",
  "GET /picking-lists",
  "GET /picking-lists/:documentId",
  "PUT /picking-lists/:documentId/lines/:lineId",
];

describe("stock on a shared device", () => {
  beforeEach(async () => {
    await resetInstanceState();
    resetSignInLockoutMemory();
    resetRateLimitMemory();
    resetLockoutAuditMemory();
    resetPinBudgetMemory();
    ({ app } = createApp());
    await seed();
  });

  it("looks up, moves and counts as the person, and hides a blind count's quantities", async () => {
    const countId = await openCount();
    const device = await unlockedDevice();
    const base = `/api/inventory/${workspaceId}`;

    const scan = await request(device, "GET", `${base}/scan?code=P-1`);
    expect(scan.status).toBe(200);
    expect((await scan.json()) as Json).toMatchObject({
      exact: true,
      items: [{ id: itemId }],
    });
    for (const path of [
      `/scan/bins/${binA}`,
      `/scan/items/${itemId}`,
      "/counts?status=counting",
      `/counts/${countId}`,
      `/counts/${countId}/lines`,
    ]) {
      const response = await request(device, "GET", `${base}${path}`);
      expect([response.status, path]).toEqual([200, path]);
      const text = await response.text();
      // The owner may adjust stock, the device may not: still a blind count.
      expect(text).not.toMatch(/"(onHand|systemQuantity)":"/);
    }

    const counted = await request(
      device,
      "POST",
      `${base}/counts/${countId}/entries`,
      { itemId, binId: binA, quantity: "9" },
    );
    expect(counted.status).toBe(200);
    expect((await counted.json()) as Json).toMatchObject({
      line: {
        countedQuantity: "9",
        countedBy: { id: ownerId },
        difference: null,
      },
    });

    // Asking for far too much must not answer with what the bin holds.
    const tooMuch = await request(device, "POST", `${base}/moves`, {
      itemId,
      siteId,
      fromBinId: binA,
      toBinId: binB,
      quantity: "999999",
    });
    expect(tooMuch.status).toBe(422);
    const refusal = (await tooMuch.json()) as Json;
    expect(refusal.problems).toMatchObject([
      { code: "negative_stock", values: { onHand: null, needed: "999999" } },
    ]);
    expect(refusal.problems[0].message).not.toContain("on hand");

    const moved = await request(device, "POST", `${base}/moves`, {
      itemId,
      siteId,
      fromBinId: binA,
      toBinId: binB,
      quantity: "2",
    });
    expect(moved.status).toBe(201);
    const rows = await db
      .select({ quantity: inventoryLedgerTable.quantity })
      .from(inventoryLedgerTable)
      .where(eq(inventoryLedgerTable.itemId, itemId));
    expect(rows.map((row) => Number(row.quantity)).sort()).toEqual([-2, 10, 2]);
  });

  it("picks a list line by line as the person, and only picks", async () => {
    const { project, columns } = await createProjectFixture({ workspaceId });
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: project.id,
        title: "Assemble frame",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "medium",
        number: 1,
        position: 1,
      })
      .returning();
    await db
      .insert(taskItemTable)
      .values({ taskId: task?.id ?? "", itemId, workspaceId, quantity: "3" });
    const base = `/api/inventory/${workspaceId}`;
    const made = await request(ownerCookie, "POST", `${base}/picking-lists`, {
      taskId: task?.id,
      toBinId: binB,
      assigneeId: ownerId,
    });
    expect(made.status).toBe(201);
    const { documentId } = (await made.json()) as Json;
    // A blind count covers the site: the device learns no quantity held.
    await openCount();
    const device = await unlockedDevice();

    const mine = await request(
      device,
      "GET",
      `${base}/picking-lists?assignee=me`,
    );
    expect(mine.status).toBe(200);
    expect(((await mine.json()) as Json).lists).toMatchObject([
      { id: documentId, toPick: 1 },
    ]);
    const read = await request(
      device,
      "GET",
      `${base}/picking-lists/${documentId}`,
    );
    expect(read.status).toBe(200);
    const readText = await read.text();
    expect(readText).not.toMatch(/"onHand":"/);
    const list = JSON.parse(readText) as Json;
    expect(list.purpose).toBe("picking");
    for (const action of ["edit", "delete", "post", "finish", "undo_line"]) {
      expect(list.allowedActions).not.toContain(action);
    }
    const lineId = list.lines[0].id as string;
    const path = `${base}/picking-lists/${documentId}/lines/${lineId}`;

    // Taken from an empty place: refused without saying what it holds.
    const empty = await request(device, "PUT", path, {
      result: "picked",
      fromBinId: await bin("C"),
    });
    expect(empty.status).toBe(422);
    const refusal = (await empty.json()) as Json;
    expect(refusal.problems[0]).toMatchObject({
      code: "negative_stock",
      values: { onHand: null },
    });
    expect(refusal.problems[0].message).not.toContain("on hand");

    const pick = { result: "picked", idempotencyKey: `outbox-${randomUUID()}` };
    const picked = await request(device, "PUT", path, pick);
    expect(picked.status).toBe(200);
    const pickedText = await picked.text();
    expect(pickedText).not.toMatch(/"onHand":"/);
    expect((JSON.parse(pickedText) as Json).status).toBe("posted");
    // Sent again after a lost answer: nothing more moves.
    expect((await request(device, "PUT", path, pick)).status).toBe(200);
    const rows = await db
      .select({ quantity: inventoryLedgerTable.quantity })
      .from(inventoryLedgerTable)
      .where(eq(inventoryLedgerTable.itemId, itemId));
    expect(rows.map((row) => Number(row.quantity)).sort()).toEqual([-3, 10, 3]);

    // Making, giving away and closing lists stay the office's, and the
    // picking route opens no other stock document.
    const moved = await request(ownerCookie, "POST", `${base}/moves`, {
      itemId,
      siteId,
      fromBinId: binB,
      toBinId: binA,
      quantity: "1",
    });
    const { id: other } = (await moved.json()) as Json;
    expect(
      (await request(device, "GET", `${base}/picking-lists/${other}`)).status,
    ).toBe(404);
    expect(
      (
        await request(device, "PUT", `${base}/picking-lists/${other}/lines/x`, {
          result: "no_stock",
        })
      ).status,
    ).toBe(404);
    for (const [method, url, body] of [
      ["POST", "/picking-lists", { taskId: task?.id, toBinId: binB }],
      ["PATCH", `/picking-lists/${documentId}`, { assigneeId: null }],
      ["GET", `/documents/${documentId}`],
      ["POST", `/documents/${documentId}/finish`, {}],
      ["POST", `/documents/${documentId}/void`, {}],
    ] as [string, string, Json?][]) {
      const response = await request(device, method, `${base}${url}`, body);
      expect([response.status, url]).toEqual([403, url]);
    }
  });

  it("refuses every other stock and purchasing route", async () => {
    const countId = await openCount();
    const device = await unlockedDevice();
    const routes = new Set(
      app.routes
        .filter(
          ({ method, path }) =>
            method !== "ALL" &&
            /^\/api\/(inventory|purchasing)\//.test(path) &&
            !path.includes("*"),
        )
        .map(({ method, path }) => `${method} ${path}`),
    );
    // The list is read from the router, so a route added later is covered.
    expect(routes.size).toBeGreaterThan(40);
    const ids: Record<string, string> = {
      workspaceId,
      countId,
      itemId,
      binId: binA,
      siteId,
    };
    const open: string[] = [];
    const refused: string[] = [];
    for (const route of routes) {
      const [method = "", path = ""] = route.split(" ");
      const url = path.replace(
        /:([A-Za-z]+)(\{[^}]*\})?\??/g,
        (_, name: string) => ids[name] ?? "x",
      );
      const response = await request(
        device,
        method,
        url,
        method === "GET" ? undefined : {},
      );
      const name = `${method} ${path.replace(/^\/api\/inventory\/:workspaceId/, "")}`;
      (response.status === 403 ? refused : open).push(name);
    }
    expect(open.sort()).toEqual([...SCAN_PAGE_ROUTES].sort());
    expect(refused).toContain("POST /counts/:countId/post");
    const [count] = await db
      .select({ status: inventoryCountTable.status })
      .from(inventoryCountTable)
      .where(eq(inventoryCountTable.id, countId));
    expect(count?.status).toBe("counting");
  }, 180_000);

  it("lets a device limited to projects look up and move, without quantities", async () => {
    const countId = await openCount();
    const { project } = await createProjectFixture({
      workspaceId,
      name: "Line",
      slug: "LIN",
    });
    const device = await unlockedDevice({
      name: "Line tablet",
      projectIds: [project.id],
    });
    const base = `/api/inventory/${workspaceId}`;
    // Nothing hides the numbers but the device: no blind count covers them.
    await request(ownerCookie, "POST", `${base}/counts/${countId}/cancel`);
    for (const path of [
      "/scan?code=P-1",
      `/scan/bins/${binA}`,
      `/scan/items/${itemId}`,
    ]) {
      const response = await request(device, "GET", `${base}${path}`);
      expect([response.status, path]).toEqual([200, path]);
      const answer = (await response.json()) as Json;
      for (const row of [...(answer.stock ?? []), ...(answer.places ?? [])]) {
        expect(row.onHand).toBeNull();
      }
    }
    const move = { itemId, siteId, fromBinId: binA, toBinId: binB };
    const tooMuch = await request(device, "POST", `${base}/moves`, {
      ...move,
      quantity: "999999",
    });
    expect(tooMuch.status).toBe(422);
    const refusal = (await tooMuch.json()) as Json;
    expect(refusal.problems[0]).toMatchObject({
      code: "negative_stock",
      values: { onHand: null },
    });
    expect(refusal.problems[0].message).not.toContain("on hand");
    const moved = await request(device, "POST", `${base}/moves`, {
      ...move,
      quantity: "1",
    });
    expect(moved.status).toBe(201);

    // Counting, the documents and the stock list stay the office's.
    const { id: document } = (await moved.json()) as Json;
    for (const [method, path, body] of [
      ["GET", "/counts"],
      ["GET", `/counts/${countId}/lines`],
      [
        "POST",
        `/counts/${countId}/entries`,
        { itemId, binId: binA, quantity: "1" },
      ],
      ["GET", "/stock"],
      ["GET", "/movements"],
      ["GET", "/moves"],
      ["GET", `/documents/${document}`],
      ["POST", `/documents/${document}/void`, {}],
      ["POST", "/adjustments", { ...move, quantity: "1" }],
      // A list names no project: a device limited to projects picks none.
      ["GET", "/picking-lists"],
      ["GET", `/picking-lists/${document}`],
      ["PUT", `/picking-lists/${document}/lines/x`, { result: "picked" }],
    ] as [string, string, Json?][]) {
      const response = await request(device, method, `${base}${path}`, body);
      expect([response.status, path]).toEqual([403, path]);
    }
  });
});
