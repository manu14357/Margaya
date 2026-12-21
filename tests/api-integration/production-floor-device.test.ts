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
  inventoryDocumentTable,
  maintenanceOrderTable,
  maintenanceSettingsTable,
  peopleSettingsTable,
  timeEntryTable,
  type WorkInstructionVersionStatus,
  workInstructionRunTable,
  workInstructionStepTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workspaceAppTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { storeRecordFile } from "../../apps/api/src/record-file/service";
import { resetPinBudgetMemory } from "../../apps/api/src/shared-device/pin-budget";
import { resetLockoutAuditMemory } from "../../apps/api/src/shared-device/unlock";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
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
    desk: (method: string, path: string) =>
      request(signUp.cookie, method, path),
    api: `/api/production/${workspaceId}`,
  };
}

/** Each call the floor screens make, as the router names it. */
const FLOOR_SCREEN_ROUTES = [
  "GET /floor/queue",
  "GET /floor/mine",
  "GET /floor/work-centers",
  "GET /floor/scan",
  "GET /floor/units/:lotId",
  "GET /floor/operations/:operationId",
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
