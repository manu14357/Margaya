import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db from "../../apps/api/src/database";
import {
  controlledDocumentLinkTable,
  controlledDocumentRevisionTable,
  controlledDocumentTable,
  inspectionLotTable,
  inventoryDocumentTable,
  itemMethodOperationTable,
  lotLinkTable,
  lotTable,
  maintenanceOrderTable,
  maintenanceSettingsTable,
  peopleSettingsTable,
  staffingAssignmentTable,
  timeEntryTable,
  type WorkInstructionVersionStatus,
  workInstructionRunTable,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderTable,
  workOrderUnitTable,
  workspaceAppTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { storeRecordFile } from "../../apps/api/src/record-file/service";
import { resetPinBudgetMemory } from "../../apps/api/src/shared-device/pin-budget";
import { resetLockoutAuditMemory } from "../../apps/api/src/shared-device/unlock";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { createProjectFixture } from "./helpers/fixtures";
import {
  authPost,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import {
  floorScene,
  type Json,
  ok,
  operationRow,
} from "./helpers/production-floor";
import { PNG } from "./helpers/work-instructions";

// What a person unlocked on a shared device reaches of production: exactly
// the calls of the floor screens (apps/api/src/shared-device/scope.ts). The
// owner holds the device here, so every refusal is the device's and not the
// role's.

const PASSWORD = "correct horse battery staple";
const PIN = "482915";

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

/**
 * A released order, and a tablet unlocked by an owner of the workspace:
 * one for everything, or one for another project alone.
 */
async function deviceScene(options: { otherProject?: boolean } = {}) {
  const scene = await floorScene();
  const { workspaceId } = scene;
  const device: Json = { name: "Saw tablet" };
  let other = scene.first;
  if (options.otherProject) {
    const { project } = await createProjectFixture({
      workspaceId,
      name: "Other line",
      slug: "OTH",
    });
    device.projectIds = [project.id];
    other = await scene.order({ projectId: project.id });
  }
  // From here on people sign in for real.
  vi.restoreAllMocks();
  const { app } = createApp();
  const email = "floor.lead@example.com";
  const signUp = await signUpWithSession(app, email);
  await db.insert(workspaceUserTable).values({
    workspaceId,
    userId: signUp.user.id,
    role: "owner",
    joinedAt: new Date(),
  });
  const request = (
    cookie: string,
    method: string,
    path: string,
    body?: unknown,
  ) =>
    app.request(path, {
      method,
      headers: {
        cookie,
        Origin: ORIGIN,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const base = `/api/shared-device/workspace/${workspaceId}`;
  await ok(
    await request(signUp.cookie, "PUT", `${base}/settings`, {
      enabled: true,
      pinRequired: false,
      idleMinutes: 2,
    }),
  );
  await ok(
    await request(signUp.cookie, "PUT", "/api/shared-device/pin", { pin: PIN }),
  );
  const { setupCode } = await ok(
    await request(signUp.cookie, "POST", `${base}/devices`, device),
  );
  let cookie = keep(
    "",
    await authPost(app, "/sign-in/email", { email, password: PASSWORD }),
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
    { userId: signUp.user.id, pin: PIN },
    { cookie },
  );
  expect(unlocked.status).toBe(200);
  cookie = keep(cookie, unlocked);
  return {
    ...scene,
    /** An order of the project the device is limited to. */
    other,
    app,
    userId: signUp.user.id,
    /** As the person at the tablet. */
    tap: (method: string, path: string, body?: unknown) =>
      request(cookie, method, path, body),
    /** The same person, signed in at their own computer. */
    desk: (method: string, path: string, body?: unknown) =>
      request(signUp.cookie, method, path, body),
    api: `/api/production/${workspaceId}`,
  };
}

/**
 * The Quality app on, an operation plan on the Cut step, and the lot the
 * operation opens when someone at their own computer starts it.
 */
async function operationLotOf(
  s: Awaited<ReturnType<typeof deviceScene>>,
  operationId: string,
) {
  await db
    .insert(workspaceAppTable)
    .values({ workspaceId: s.workspaceId, appKey: "quality", enabled: true })
    .onConflictDoUpdate({
      target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
      set: { enabled: true },
    });
  const [cut] = await db
    .select({ id: itemMethodOperationTable.id })
    .from(itemMethodOperationTable)
    .where(eq(itemMethodOperationTable.name, "Cut"));
  const plan = await ok(
    await s.desk(
      "POST",
      `/api/quality/workspace/${s.workspaceId}/inspection-plans`,
      {
        name: "Cut check",
        usage: "operation",
        itemId: s.itemId,
        operationId: cut?.id,
        samplingRule: "first_n",
        sampleCount: 2,
        characteristics: [{ name: "Burr free", kind: "pass_fail" }],
      },
    ),
  );
  await ok(
    await s.desk(
      "POST",
      `/api/quality/inspection-plan/${plan.id}/activate`,
      {},
    ),
  );
  await ok(
    await s.desk("POST", `${s.api}/floor/operations/${operationId}/start`, {}),
  );
  // The lot opens from the operation's event, after the commit.
  for (let i = 0; i < 50; i++) {
    const [row] = await db
      .select({ id: inspectionLotTable.id })
      .from(inspectionLotTable)
      .where(eq(inspectionLotTable.operationId, operationId));
    if (row) return row.id;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("No lot opened");
}

/** Each call the floor screens make, as the router names it. */
const FLOOR_SCREEN_ROUTES = [
  "GET /floor/queue",
  "GET /floor/mine",
  "GET /floor/work-centers",
  "GET /floor/scan",
  "GET /floor/units/:lotId",
  "GET /floor/operations/:operationId",
  "GET /floor/operations/:operationId/models",
  "POST /floor/operations/:operationId/start",
  "POST /floor/operations/:operationId/pause",
  "POST /floor/operations/:operationId/reports",
  "POST /floor/operations/:operationId/reports/:quantityId/reverse",
  "POST /floor/operations/:operationId/stop-reason",
  "POST /floor/operations/:operationId/steps/:stepId/answers",
  "POST /floor/operations/:operationId/finish",
  "POST /floor/end-shift",
  "POST /floor/work-centers/:workCenterId/down",
  "GET /operations/:operationId/extras",
  "POST /operations/:operationId/material-requests",
  "POST /operations/:operationId/part-scrap",
  "GET /orders/:orderId/materials",
  "GET /orders/:orderId/materials/scan",
  "POST /orders/:orderId/materials/issue",
  "POST /orders/:orderId/materials/return",
  "GET /batches",
  "POST /batches/:batchId/start",
  "POST /batches/:batchId/finish",
];

let storageDir: string;

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-floor-device-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

describe("production on a shared device", () => {
  beforeEach(async () => {
    await resetInstanceState();
    resetSignInLockoutMemory();
    resetRateLimitMemory();
    resetLockoutAuditMemory();
    resetPinBudgetMemory();
  });

  it("does the work of an operation as the person, and shows no cost", async () => {
    const s = await deviceScene();
    const { cut } = s.first;
    const operation = `${s.api}/floor/operations/${cut}`;
    for (const path of [
      "/floor/queue",
      "/floor/mine",
      "/floor/work-centers",
      `/floor/scan?code=${s.first.number}`,
      `/floor/operations/${cut}`,
    ]) {
      const response = await s.tap("GET", `${s.api}${path}`);
      const text = await response.text();
      expect([path, response.status]).toEqual([path, 200]);
      expect(text, path).not.toMatch(
        /"[A-Za-z]*(?:cost|rate|price)[A-Za-z]*":/i,
      );
    }
    await ok(await s.tap("POST", `${operation}/start`, {}));
    await ok(
      await s.tap("POST", `${operation}/reports`, {
        kind: "good",
        quantity: "4",
      }),
    );
    expect(Number((await operationRow(cut)).goodQuantity)).toBe(4);

    const notes = `/api/workspace/${s.workspaceId}/records/work_order_operation/${cut}/comments`;
    expect(
      (await s.tap("POST", notes, { content: "Blade is dull" })).status,
    ).toBe(200);
    expect(await (await s.tap("GET", notes)).text()).toContain("Blade is dull");

    await ok(await s.tap("POST", `${s.api}/floor/end-shift`, {}));
    const running = await db
      .select({ id: timeEntryTable.id })
      .from(timeEntryTable)
      .where(
        and(
          eq(timeEntryTable.userId, s.userId),
          isNull(timeEntryTable.endTime),
        ),
      );
    expect(running).toEqual([]);
  });

  it("names the station the staffing plan gives the person today", async () => {
    const s = await deviceScene();
    const mine = async () =>
      ((await ok(await s.tap("GET", `${s.api}/floor/mine`))) as Json)
        .stationToday;
    expect(await mine()).toBeNull();
    const today = await workspaceToday(s.workspaceId);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    // The first place planned counts, as on the floor schedule.
    await db.insert(staffingAssignmentTable).values({
      workspaceId: s.workspaceId,
      userId: s.userId,
      workCenterId: s.laser,
      day: today,
      hours: "2",
    });
    await db.insert(staffingAssignmentTable).values([
      {
        workspaceId: s.workspaceId,
        userId: s.userId,
        workCenterId: s.saw,
        day: today,
        createdAt: new Date(Date.now() + 60_000),
      },
      {
        workspaceId: s.workspaceId,
        userId: s.owner.id,
        workCenterId: s.saw,
        day: today,
      },
      {
        workspaceId: s.workspaceId,
        userId: s.userId,
        workCenterId: s.saw,
        day: tomorrow,
      },
    ]);
    expect(await mine()).toEqual({ id: s.laser, name: "Laser" });
  });

  it("refuses every other production route", async () => {
    const s = await deviceScene();
    // On, so that a refusal is the device's and not the app switch's.
    await db
      .insert(workspaceAppTable)
      .values({
        workspaceId: s.workspaceId,
        appKey: "inventory",
        enabled: true,
      })
      .onConflictDoNothing();
    const routes = new Set(
      s.app.routes
        .filter(
          ({ method, path }) =>
            method !== "ALL" &&
            path.startsWith("/api/production/") &&
            !path.includes("*"),
        )
        .map(({ method, path }) => `${method} ${path}`),
    );
    // The list is read from the router, so a route added later is covered.
    expect(routes.size).toBeGreaterThan(40);
    const ids: Record<string, string> = {
      workspaceId: s.workspaceId,
      orderId: s.first.id,
      operationId: s.first.cut,
    };
    const open: string[] = [];
    const refused: string[] = [];
    for (const route of routes) {
      const [method = "", path = ""] = route.split(" ");
      const url = path.replace(
        /:([A-Za-z]+)(\{[^}]*\})?\??/g,
        (_, name: string) => ids[name] ?? "x",
      );
      const response = await s.tap(
        method,
        url,
        method === "GET" ? undefined : {},
      );
      const name = `${method} ${path.replace(/^\/api\/production\/:workspaceId/, "")}`;
      (response.status === 403 ? refused : open).push(name);
    }
    expect(open.sort()).toEqual([...FLOOR_SCREEN_ROUTES].sort());
    expect(refused).toContain("POST /floor/operations/:operationId/reopen");
    expect(refused).toContain("PATCH /floor/operations/:operationId/dispatch");
  }, 180_000);

  it("starts and finishes a planned batch, and plans or cancels none", async () => {
    const s = await deviceScene();
    const second = await ok(
      await s.desk("POST", `${s.api}/orders`, {
        itemId: s.itemId,
        quantity: "10",
      }),
    );
    await ok(
      await s.desk("POST", `${s.api}/orders/${second.id}/release`, {
        acknowledgedWarnings: ["material_short", "item_not_released"],
      }),
    );
    const [secondCut] = await db
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, second.id),
          eq(workOrderOperationTable.name, "Cut"),
        ),
      );
    const operationIds = [s.first.cut, secondCut?.id ?? ""];
    // Planning a batch is a planner's, also for an owner at the tablet.
    expect(
      (await s.tap("POST", `${s.api}/batches`, { operationIds })).status,
    ).toBe(403);
    const batch = await ok(
      await s.desk("POST", `${s.api}/batches`, { operationIds }),
    );
    const listed = await ok(await s.tap("GET", `${s.api}/batches`));
    expect(listed.batches.map((row: Json) => row.id)).toContain(batch.id);
    await ok(await s.tap("POST", `${s.api}/batches/${batch.id}/start`, {}));
    await ok(
      await s.tap("POST", `${s.api}/batches/${batch.id}/finish`, {
        reports: operationIds.map((operationId) => ({
          operationId,
          good: "10",
        })),
      }),
    );
    for (const id of operationIds) {
      expect((await operationRow(id)).status).toBe("done");
    }
    expect(
      (await s.tap("POST", `${s.api}/batches/${batch.id}/cancel`, {})).status,
    ).toBe(403);
  });

  it("records an inspection lot's readings and never decides it", async () => {
    const s = await deviceScene();
    const quality = "/api/quality";
    const lotId = await operationLotOf(s, s.first.cut);
    const lot = `${quality}/inspection-lot/${lotId}`;
    const shown = await ok(await s.tap("GET", lot));
    const [check] = shown.characteristics;
    const readings = [1, 2].map((sampleIndex) => ({
      characteristicId: check.id,
      sampleIndex,
      result: "pass",
    }));
    const recorded = await ok(
      await s.tap("PUT", `${lot}/readings`, { readings }),
    );
    expect(recorded.measurements).toHaveLength(2);
    for (const [method, path, body] of [
      ["POST", `${lot}/decide`, { result: "accepted" }],
      ["POST", `${lot}/review`, { approve: true }],
      ["POST", `${lot}/cancel`, { reason: "No" }],
      ["POST", `${lot}/issue`, {}],
      ["GET", `${lot}/pdf`, undefined],
      [
        "GET",
        `${quality}/workspace/${s.workspaceId}/inspection-lots`,
        undefined,
      ],
    ] as const) {
      expect(
        (await s.tap(method, path, body)).status,
        `${method} ${path}`,
      ).toBe(403);
    }
    // Search finds no Quality record from the tablet.
    const found = await ok(
      await s.tap(
        "GET",
        `/api/search?workspaceId=${s.workspaceId}&q=${encodeURIComponent(shown.number)}`,
      ),
    );
    expect(JSON.stringify(found)).not.toContain(lotId);
    // A lot that isn't an operation's (goods-in, final, manual) isn't found.
    const manual = await ok(
      await s.desk(
        "POST",
        `${quality}/workspace/${s.workspaceId}/inspection-lots`,
        { planId: shown.plan.id, lotSize: "10" },
      ),
    );
    const other = `${quality}/inspection-lot/${manual.id}`;
    expect((await s.tap("GET", other)).status).toBe(404);
    expect((await s.tap("PUT", `${other}/readings`, { readings })).status).toBe(
      404,
    );
    // The decision stays with someone at their own computer.
    const decided = await ok(
      await s.desk("POST", `${lot}/decide`, { result: "accepted" }),
    );
    expect(decided.status).toBe("accepted");
    // Decided, the lot takes no more readings, from anywhere.
    expect((await s.tap("PUT", `${lot}/readings`, { readings })).status).toBe(
      409,
    );
  });

  it("keeps batches and lots off a device limited to projects", async () => {
    const s = await deviceScene({ otherProject: true });
    // The lot of an operation in the device's own project, even.
    const lotId = await operationLotOf(s, s.other.cut);
    const lot = `/api/quality/inspection-lot/${lotId}`;
    expect((await s.tap("GET", lot)).status).not.toBe(200);
    expect(
      (await s.tap("PUT", `${lot}/readings`, { readings: [] })).status,
    ).not.toBe(200);
    expect((await s.tap("GET", `${s.api}/batches`)).status).toBe(403);
    expect((await s.tap("POST", `${s.api}/batches/b1/start`, {})).status).toBe(
      403,
    );
  });

  it("marks the machine down from the tablet, even one limited to a project (E-7)", async () => {
    for (const otherProject of [false, true]) {
      await resetInstanceState();
      resetSignInLockoutMemory();
      resetRateLimitMemory();
      resetLockoutAuditMemory();
      resetPinBudgetMemory();
      const s = await deviceScene({ otherProject });
      await db.insert(workspaceAppTable).values({
        workspaceId: s.workspaceId,
        appKey: "maintenance",
        enabled: true,
        enabledBy: s.owner.id,
      });
      await db
        .insert(maintenanceSettingsTable)
        .values({ workspaceId: s.workspaceId, requestProjectId: s.project.id });
      const response = await s.tap(
        "POST",
        `${s.api}/floor/work-centers/${s.saw}/down`,
        { note: "Blade snapped" },
      );
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await response.json()).toMatchObject({ alreadyDown: false });
      expect(await db.select().from(maintenanceOrderTable)).toHaveLength(1);
    }
  });

  it("shows a device limited to another project none of it", async () => {
    const s = await deviceScene({ otherProject: true });
    for (const path of ["queue", "mine", `scan?code=${s.first.number}`]) {
      const response = await s.tap("GET", `${s.api}/floor/${path}`);
      const text = await response.text();
      expect([path, response.status]).toEqual([path, 200]);
      expect(text, path).not.toContain(s.first.cut);
    }
    const operation = `${s.api}/floor/operations/${s.first.cut}`;
    expect((await s.tap("GET", operation)).status).not.toBe(200);
    expect((await s.tap("POST", `${operation}/start`, {})).status).not.toBe(
      200,
    );
    expect(
      await db.select({ id: timeEntryTable.id }).from(timeEntryTable),
    ).toEqual([]);
  });

  it("opens a unit of its own project without stock facts, and none of another", async () => {
    const s = await deviceScene({ otherProject: true });
    for (const appKey of ["inventory", "lots"]) {
      await db
        .insert(workspaceAppTable)
        .values({
          workspaceId: s.workspaceId,
          appKey,
          enabled: true,
          enabledBy: s.owner.id,
        })
        .onConflictDoNothing();
    }
    const pump = await s.item("PUMP-A", { tracking: "serial" });
    const documents = `/api/inventory/${s.workspaceId}/documents`;
    const draft = await ok(
      await s.desk("POST", documents, {
        kind: "receipt",
        siteId: s.siteId,
        lines: [
          {
            itemId: pump,
            quantity: "2",
            lots: [
              { number: "SN-1", quantity: "1" },
              { number: "SN-2", quantity: "1" },
            ],
          },
        ],
      }),
    );
    await ok(await s.desk("POST", `${documents}/${draft.id}/post`, {}));
    const lots = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, pump));
    const own = lots.find((lot) => lot.number === "SN-1")?.id ?? "";
    const away = lots.find((lot) => lot.number === "SN-2")?.id ?? "";
    // SN-1 was made for the device's project and built into SN-2, a unit
    // of an order of another project.
    await db.insert(workOrderUnitTable).values([
      {
        workspaceId: s.workspaceId,
        workOrderId: s.other.id,
        lotId: own,
        status: "completed",
      },
      {
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        lotId: away,
        status: "completed",
      },
    ]);
    await db.insert(lotLinkTable).values({
      workspaceId: s.workspaceId,
      parentLotId: own,
      childLotId: away,
      kind: "consumed",
      quantity: "1",
      workOrderId: s.first.id,
    });
    const units = `${s.api}/floor/units`;
    const onTablet = await ok(await s.tap("GET", `${units}/${own}`));
    expect(onTablet).toMatchObject({ inStock: null, builtInto: [] });
    expect(JSON.stringify(onTablet)).not.toContain(s.first.number);
    // The same owner at their own computer sees both.
    expect(await ok(await s.desk("GET", `${units}/${own}`))).toMatchObject({
      inStock: true,
      builtInto: [{ lotId: away, number: "SN-2" }],
    });
    const other = await s.tap("GET", `${units}/${away}`);
    expect(other.status).not.toBe(200);
    expect(await other.text()).not.toContain(s.first.number);
  });

  it("clocks the person in and out, and shows nobody's hours", async () => {
    const s = await deviceScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "people",
      enabled: true,
      enabledBy: s.owner.id,
    });
    await db
      .insert(peopleSettingsTable)
      .values({ workspaceId: s.workspaceId, attendance: true });
    const people = `/api/people/${s.workspaceId}`;
    expect(
      (await ok(await s.tap("POST", `${people}/clock/in`, {}))).open,
    ).not.toBeNull();
    expect((await ok(await s.tap("GET", `${people}/clock`))).person.id).toBe(
      s.userId,
    );
    expect(
      (await ok(await s.tap("POST", `${people}/clock/out`, {}))).open,
    ).toBe(null);
    // The person is an owner: only the device stands in the way.
    for (const path of [
      "attendance/now",
      "attendance?from=2026-03-02&to=2026-03-08",
      "attendance/week?weekStart=2026-03-02",
      "attendance.csv?from=2026-03-02&to=2026-03-08",
      "weeks?weekStart=2026-03-02",
      "weeks/waiting",
      `weeks/${s.userId}/2026-03-02`,
      "people",
      "settings",
    ]) {
      const there = await s.tap("GET", `${people}/${path}`);
      expect([path, there.status]).toEqual([path, 403]);
    }
    for (const path of ["attendance", "attendance/review", "weeks/submit"]) {
      const there = await s.tap("POST", `${people}/${path}`, {});
      expect([path, there.status]).toEqual([path, 403]);
    }
  });

  it("doesn't name an order outside the device's project", async () => {
    const s = await deviceScene({ otherProject: true });
    await db.insert(timeEntryTable).values({
      taskId: s.first.taskId,
      userId: null,
      startTime: new Date(Date.now() - 60_000),
      operationId: s.first.cut,
      workKind: "machine",
      workCenterId: s.saw,
    });
    const start = `${s.api}/floor/operations/${s.other.cut}/start`;
    const response = await s.tap("POST", start, { kind: "machine" });
    const text = await response.text();
    expect(response.status, text).toBe(409);
    expect(JSON.parse(text).problems).toMatchObject([
      {
        code: "machine_busy",
        values: { number: null, operation: null },
        target: null,
      },
    ]);
    expect(text).not.toContain(s.first.number);
    expect(text).not.toContain(s.first.cut);
  });

  it("reads the documents in force for the operation, and nothing else of them", async () => {
    const s = await deviceScene();
    const { workspaceId } = s;
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey: "quality", enabled: true })
      .onConflictDoNothing();
    const revisionOf = async (
      documentId: string,
      values: Partial<typeof controlledDocumentRevisionTable.$inferInsert>,
    ) => {
      const [row] = await db
        .insert(controlledDocumentRevisionTable)
        .values({ workspaceId, documentId, revision: 1, ...values })
        .returning();
      return row?.id ?? "";
    };
    const document = async (number: string) => {
      const [row] = await db
        .insert(controlledDocumentTable)
        .values({ workspaceId, number, title: `${number} Sawing safely` })
        .returning();
      const id = row?.id ?? "";
      await db.insert(controlledDocumentLinkTable).values({
        workspaceId,
        documentId: id,
        targetType: "item",
        itemId: s.itemId,
      });
      return id;
    };
    const page = await document("DOC-1");
    const text = { bodyTitle: "Saw", bodyMarkdown: "Wear gloves" };
    const inForce = await revisionOf(page, { status: "effective", ...text });
    const old = await revisionOf(page, {
      revision: 2,
      status: "retired",
      ...text,
    });
    const filed = await document("DOC-2");
    const file = async (fileName: string) =>
      (
        await storeRecordFile({
          workspaceId,
          recordType: "controlled_document",
          recordId: filed,
          fileName,
          mimeType: "image/png",
          bytes: PNG,
          actorId: s.userId,
        })
      ).fileId;
    const shown = await file("shown.png");
    const loose = await file("loose.png");
    await revisionOf(filed, { status: "effective", bodyFileId: shown });
    const draft = await document("DOC-3");
    await revisionOf(draft, {});

    const operation = await ok(
      await s.tap("GET", `${s.api}/floor/operations/${s.first.cut}`),
    );
    expect(operation.documents).toMatchObject([
      { id: page, number: "DOC-1", hasText: true, file: null },
      { id: filed, hasText: false, file: { id: shown, name: "shown.png" } },
    ]);
    const quality = "/api/quality";
    const read = (revisionId: string) =>
      `${quality}/controlled-document/${page}/revisions/${revisionId}/text`;
    const files = `/api/workspace/${workspaceId}/record-files`;
    for (const [what, path, status] of [
      ["text in force", read(inForce), 200],
      ["retired text", read(old), 404],
      ["file in force", `${files}/${shown}`, 200],
      ["other file", `${files}/${loose}`, 404],
      ["document", `${quality}/controlled-document/${page}`, 403],
      ["list", `${quality}/workspace/${workspaceId}/controlled-documents`, 403],
      [
        "list in force",
        `${quality}/workspace/${workspaceId}/documents-in-force?itemId=${s.itemId}`,
        403,
      ],
      [
        "files of a document",
        `/api/workspace/${workspaceId}/records/controlled_document/${filed}/files`,
        403,
      ],
    ] as const) {
      expect([what, (await s.tap("GET", path)).status]).toEqual([what, status]);
      // Anywhere else the same person opens them all.
      expect([what, (await s.desk("GET", path)).status]).toEqual([what, 200]);
    }
    const found = await s.tap(
      "GET",
      `/api/search?q=Sawing&type=all&workspaceId=${workspaceId}`,
    );
    expect(found.status).toBe(200);
    expect(await found.text()).not.toContain("DOC-");
  });

  it("shows the 3D model of the part an order on the floor makes, nothing else of the item", async () => {
    const s = await deviceScene();
    const { workspaceId } = s;
    const store = async (
      fileName: string,
      mimeType: string,
      bytes: Uint8Array,
    ) =>
      (
        await storeRecordFile({
          workspaceId,
          recordType: "item",
          recordId: s.itemId,
          fileName,
          mimeType,
          bytes,
          actorId: s.userId,
        })
      ).fileId;
    const model = await store(
      "part.stl",
      "model/stl",
      new TextEncoder().encode("solid part\nendsolid part\n"),
    );
    const picture = await store("picture.png", "image/png", PNG);
    const cad = await store(
      "part.step",
      "model/step",
      new TextEncoder().encode("ISO-10303-21;\nEND-ISO-10303-21;\n"),
    );
    const models = `${s.api}/floor/operations/${s.first.cut}/models`;
    const listed = (await ok(await s.tap("GET", models))) as Json;
    expect(listed.files.map((file: Json) => file.id).sort()).toEqual(
      [model, cad].sort(),
    );
    const open = (id: string, query = "") =>
      s.tap("GET", `/api/workspace/${workspaceId}/record-files/${id}${query}`);
    expect((await open(model)).status).toBe(200);
    expect((await open(picture)).status).toBe(404);
    // Looked at, never saved: no download, and no CAD source on the tablet.
    expect((await open(model, "?download=1")).status).toBe(404);
    expect((await open(cad)).status).toBe(404);
    expect(
      (await s.desk("GET", `/api/workspace/${workspaceId}/record-files/${cad}`))
        .status,
    ).toBe(200);
    // The item's own files stay closed on the device.
    expect(
      (
        await s.tap(
          "GET",
          `/api/workspace/${workspaceId}/records/item/${s.itemId}/files`,
        )
      ).status,
    ).toBe(403);
    // Once no order on the floor makes it, the model closes too.
    await db
      .update(workOrderTable)
      .set({ status: "completed" })
      .where(eq(workOrderTable.itemId, s.itemId));
    expect((await open(model)).status).toBe(404);
    expect(((await ok(await s.tap("GET", models))) as Json).files).toEqual([]);
    // The Items app off closes it on the device as well.
    await db
      .update(workOrderTable)
      .set({ status: "released" })
      .where(eq(workOrderTable.itemId, s.itemId));
    expect((await open(model)).status).toBe(200);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, "items"),
        ),
      );
    expect((await open(model)).status).toBe(404);
    expect(((await ok(await s.tap("GET", models))) as Json).files).toEqual([]);
    await db
      .update(workspaceAppTable)
      .set({ enabled: true })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, workspaceId),
          eq(workspaceAppTable.appKey, "items"),
        ),
      );
    await db
      .update(workOrderTable)
      .set({ status: "completed" })
      .where(eq(workOrderTable.itemId, s.itemId));
    expect(
      (
        await s.desk(
          "GET",
          `/api/workspace/${workspaceId}/record-files/${model}`,
        )
      ).status,
    ).toBe(200);
  });

  it("shows a device limited to projects only the models of its own orders", async () => {
    const s = await deviceScene({ otherProject: true });
    const { workspaceId } = s;
    const { fileId: model } = await storeRecordFile({
      workspaceId,
      recordType: "item",
      recordId: s.itemId,
      fileName: "part.stl",
      mimeType: "model/stl",
      bytes: new TextEncoder().encode("solid part\nendsolid part\n"),
      actorId: s.userId,
    });
    const open = () =>
      s.tap("GET", `/api/workspace/${workspaceId}/record-files/${model}`);
    // Only the order outside the device's projects is on the floor.
    await db
      .update(workOrderTable)
      .set({ status: "draft" })
      .where(eq(workOrderTable.id, s.other.id));
    expect((await open()).status).toBe(404);
    expect(
      (await s.tap("GET", `${s.api}/floor/operations/${s.first.cut}/models`))
        .status,
    ).toBe(404);
    await db
      .update(workOrderTable)
      .set({ status: "released" })
      .where(eq(workOrderTable.id, s.other.id));
    expect((await open()).status).toBe(200);
    const listed = (await ok(
      await s.tap("GET", `${s.api}/floor/operations/${s.other.cut}/models`),
    )) as Json;
    expect(listed.files.map((file: Json) => file.id)).toEqual([model]);
  });

  it("opens the files of the floor's records and of steps in use, no others", async () => {
    const s = await deviceScene();
    const { workspaceId } = s;
    const [instruction] = await db
      .insert(workInstructionTable)
      .values({ workspaceId, number: "WI-1", name: "Cut it" })
      .returning();
    const instructionId = instruction?.id ?? "";
    const file = async (recordType: string, recordId: string) =>
      (
        await storeRecordFile({
          workspaceId,
          recordType,
          recordId,
          fileName: "picture.png",
          mimeType: "image/png",
          bytes: PNG,
          actorId: s.userId,
        })
      ).fileId;
    /** A version whose one step shows a picture of its own. */
    const version = async (
      number: number,
      status: WorkInstructionVersionStatus,
    ) => {
      const fileId = await file("work_instruction", instructionId);
      const [row] = await db
        .insert(workInstructionVersionTable)
        .values({ workspaceId, instructionId, version: number, status })
        .returning();
      const id = row?.id ?? "";
      await db.insert(workInstructionStepTable).values({
        workspaceId,
        versionId: id,
        position: 1,
        title: "Look",
        media: [{ fileId, kind: "image" }],
      });
      return { id, fileId };
    };
    const ran = await version(1, "archived");
    const ordered = await version(2, "archived");
    const unused = await version(3, "archived");
    const published = await version(4, "published");
    const draft = await version(5, "draft");
    await db.insert(workInstructionRunTable).values({
      workspaceId,
      versionId: ran.id,
      operationId: s.first.weld,
    });
    await db
      .update(workOrderOperationTable)
      .set({ instructionVersionId: ordered.id })
      .where(eq(workOrderOperationTable.id, s.first.cut));
    // On, so that a refusal is the device's and not the app switch's.
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey: "inventory", enabled: true })
      .onConflictDoNothing();
    const [document] = await db
      .insert(inventoryDocumentTable)
      .values({ workspaceId, number: "ADJ-9", kind: "adjustment" })
      .returning();

    const files: [string, string, number][] = [
      ["order", await file("work_order", s.first.id), 200],
      ["operation", await file("work_order_operation", s.first.cut), 200],
      ["published step", published.fileId, 200],
      ["step of a run", ran.fileId, 200],
      ["step of a released order", ordered.fileId, 200],
      ["step nothing uses", unused.fileId, 404],
      ["draft step", draft.fileId, 404],
      ["loose file", await file("work_instruction", instructionId), 404],
      ["stock", await file("inventory_document", document?.id ?? ""), 404],
      ["item", await file("item", s.itemId), 404],
    ];
    for (const [what, id, status] of files) {
      const path = `/api/workspace/${workspaceId}/record-files/${id}`;
      expect([what, (await s.tap("GET", path)).status]).toEqual([what, status]);
      // Anywhere else the same person opens them all.
      expect([what, (await s.desk("GET", path)).status]).toEqual([what, 200]);
    }
  });
});
