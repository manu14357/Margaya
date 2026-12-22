import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serve } from "../../apps/api/node_modules/@hono/node-server";
import db, { type schema } from "../../apps/api/src/database";
import {
  assetTable,
  geometryModelTable,
  itemFileMetaTable,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
  projectMemberTable,
  projectTable,
  recordAttachmentTable,
  recordFileModelTable,
  taskTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import {
  claimGeometry,
  maintainGeometry,
  runNextGeometry,
} from "../../apps/api/src/geometry/runner";
import { createApp } from "../../apps/api/src/index";
import {
  getPrivateObject,
  putPrivateObject,
} from "../../apps/api/src/storage/s3";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  type FakeGeometry,
  fakeResult,
  startFakeGeometry,
} from "./helpers/fake-geometry";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// The optional geometry service end to end, against a stand-in with its
// contract: the queue, what is stored and cleared, and who may read what
// was made of a file.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

const TOKEN = "geometry-test-token";
let storageDir = "";
let service: FakeGeometry;
let server: ReturnType<typeof serve>;
let app: ReturnType<typeof createApp>["app"];

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-storage-"));
  service = await startFakeGeometry(TOKEN);
  app = createApp().app;
  // On a real port, as the service fetches the file itself.
  server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise<void>((done) =>
    server.listening ? done() : server.once("listening", () => done()),
  );
  const { port } = server.address() as AddressInfo;
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
  vi.stubEnv("GEOMETRY_SERVICE_URL", service.url);
  vi.stubEnv("GEOMETRY_SERVICE_TOKEN", TOKEN);
  vi.stubEnv("GEOMETRY_SOURCE_URL", `http://127.0.0.1:${port}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await service.stop();
  await new Promise<void>((done) => server.close(() => done()));
  await rm(storageDir, { recursive: true, force: true });
});

const stored = async (key: string) => {
  try {
    const object = await getPrivateObject(key);
    await new Response(object.body as BodyInit).arrayBuffer();
    return true;
  } catch {
    return false;
  }
};

const call = (as: User, method: string, url: string, body?: unknown) => {
  mockAuthenticatedSession(as);
  return app.request(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
};
const answer = async (response: Response) => {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Json;
};

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = (await addWorkspaceMember(workspace.id, "member")) as User;
  const viewer = (await addWorkspaceMember(workspace.id, "viewer")) as User;
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "items",
    enabled: true,
    enabledBy: owner.id,
  });
  const [unit] = await db
    .insert(unitTable)
    .values({
      workspaceId: workspace.id,
      code: "ea",
      name: "Each",
      dimension: "count",
    })
    .returning();
  const addItem = async (
    number: string,
    over: Partial<typeof itemTable.$inferInsert> = {},
  ) => {
    const [item] = await db
      .insert(itemTable)
      .values({
        workspaceId: workspace.id,
        number,
        kind: "part",
        name: number,
        unitId: unit?.id ?? "",
        supply: "make",
        ...over,
      })
      .returning();
    if (!item) throw new Error("no item");
    return item;
  };
  const item = await addItem("IT-00001", { name: "Gearbox" });

  const addFile = async (
    fileName: string,
    over: Partial<typeof recordAttachmentTable.$inferInsert> = {},
  ) => {
    const id = `file-${randomUUID()}`;
    const objectKey = `workspace/${workspace.id}/records/item/${item.id}/${id}/${fileName}`;
    await putPrivateObject(
      objectKey,
      new TextEncoder().encode(`bytes of ${fileName}`),
      "application/octet-stream",
    );
    await db.insert(recordAttachmentTable).values({
      id,
      workspaceId: workspace.id,
      recordType: "item",
      recordId: item.id,
      objectKey,
      fileName,
      mimeType: "application/octet-stream",
      size: 12,
      createdBy: owner.id,
      ...over,
    });
    return id;
  };
  const base = `/api/workspace/${workspace.id}`;
  const record = `${base}/records/item/${item.id}`;
  const files = async (as: User) =>
    (await answer(await call(as, "GET", `${record}/files`))).files as Json[];
  return {
    owner,
    member,
    viewer,
    workspace,
    item,
    addItem,
    addFile,
    files,
    base,
    record,
  };
}

const rows = () => db.select().from(geometryModelTable);

/** A listed and converted STEP file, and its model's id. */
async function converted() {
  const s = await scene();
  const fileId = await s.addFile("gearbox.step");
  await s.files(s.viewer);
  expect(await runNextGeometry()).toBe(true);
  const [row] = await rows();
  if (!row) throw new Error("no model");
  return { ...s, fileId, modelId: row.id, folder: row.folderKey as string };
}

describe("with the geometry service", () => {
  it("reads a CAD file and shows its model, picture and parts", async () => {
    const s = await scene();
    const id = await s.addFile("gearbox.step");
    const mesh = await s.addFile("mesh.stl");
    const waiting = await s.files(s.viewer);
    const of = (list: Json[], file: string) =>
      list.find((entry) => entry.id === file)?.model;
    expect(of(waiting, id)).toMatchObject({
      status: "queued",
      geometry: { status: "queued", hasParts: false },
    });
    // A mesh has no parts to read; the built-in converter keeps it.
    expect(of(waiting, mesh)?.geometry ?? null).toBeNull();
    expect(
      (await db.select().from(recordFileModelTable)).map((row) => row.fileId),
    ).toEqual([mesh]);

    expect(await runNextGeometry()).toBe(true);
    expect(await runNextGeometry()).toBe(false);
    const model = of(await s.files(s.viewer), id);
    expect(model).toMatchObject({
      status: "ready",
      size: [100, 50, 25],
      volume: 18000,
      area: 5200,
      parts: 3,
      geometry: { status: "ready", hasParts: true, dimensions: 1 },
    });
    const web = await call(s.viewer, "GET", new URL(model.webUrl).pathname);
    expect(web.status).toBe(200);
    expect(await web.text()).toBe("glTF-model");
    const poster = await call(
      s.viewer,
      "GET",
      new URL(model.posterUrl).pathname,
    );
    expect(poster.headers.get("content-type")).toBe("image/png");

    const detail = await answer(
      await call(s.viewer, "GET", `/api/geometry/models/${model.geometry.id}`),
    );
    expect(detail).toMatchObject({
      source: { fileName: "gearbox.step", recordType: "item", fileId: id },
      centre: [50, 25, 12],
      warnings: ["names_missing"],
    });
    expect(detail.parts.map((part: Json) => [part.id, part.parentId])).toEqual([
      ["root", null],
      ["root/bracket", "root"],
      ["root/bolt:1", "root"],
      ["root/bolt:2", "root"],
    ]);
    expect(JSON.stringify(detail)).not.toContain("server text");
    const { dimensions } = await answer(
      await call(
        s.viewer,
        "GET",
        `/api/geometry/models/${model.geometry.id}/dimensions`,
      ),
    );
    expect(dimensions).toMatchObject([{ id: "d1", upper: 0.018, lower: 0 }]);
  });

  it("gives the service one short-lived address and no one's session", async () => {
    await converted();
    const [request] = service.calls;
    expect(request).toMatchObject({
      path: "/v1/convert",
      authorization: `Bearer ${TOKEN}`,
      cookie: undefined,
      source: { status: 200, text: "bytes of gearbox.step" },
    });
    expect(Object.keys(request?.body).sort()).toEqual([
      "fileName",
      "outputs",
      "sourceUrl",
    ]);
    const { pathname } = new URL(request?.body.sourceUrl);
    mockAnonymousSession();
    expect((await app.request(pathname)).status).toBe(200);
    expect([403, 404]).toContain((await app.request(`${pathname}x`)).status);
    // An address opens the file for a quarter of an hour, not for good.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    try {
      expect([403, 404]).toContain((await app.request(pathname)).status);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the built-in converter while the service is down, and comes back", async () => {
    const s = await scene();
    const id = await s.addFile("gearbox.step");
    await s.files(s.viewer);
    service.refuse({ status: 500, code: "internal" });
    await runNextGeometry();
    const [row] = await rows();
    expect(row).toMatchObject({
      status: "queued",
      reason: "unavailable",
      attempts: 1,
    });
    expect(row?.availableAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(await db.select().from(recordFileModelTable)).toMatchObject([
      { fileId: id, status: "queued" },
    ]);
    // Not before its time.
    expect(await claimGeometry()).toBeNull();
    service.refuse(null);
    await db
      .update(geometryModelTable)
      .set({ availableAt: new Date(Date.now() - 1000), attempts: 40 });
    expect(await runNextGeometry()).toBe(true);
    expect((await s.files(s.viewer))[0]?.model.geometry.status).toBe("ready");
  });

  it("does not count a busy answer as a try, and gives up on a broken file", async () => {
    const s = await scene();
    await s.addFile("gearbox.step");
    await s.files(s.viewer);
    service.refuse({ status: 429, code: "busy", retryAfter: 7 });
    await runNextGeometry();
    const [busy] = await rows();
    expect(busy).toMatchObject({ status: "queued", attempts: 0 });
    await db
      .update(geometryModelTable)
      .set({ availableAt: new Date(Date.now() - 1000) });
    service.refuse({ status: 422, code: "unreadable" });
    await runNextGeometry();
    expect((await rows())[0]).toMatchObject({
      status: "failed",
      reason: "unreadable",
    });
  });

  it("hands each file to one instance and takes up what a crash left", async () => {
    const s = await scene();
    for (const name of ["a.step", "b.step", "c.step"]) await s.addFile(name);
    await s.files(s.viewer);
    const claims = await Promise.all([1, 2, 3, 4].map(() => claimGeometry()));
    const ids = claims.flatMap((claim) => (claim ? [claim.id] : []));
    expect(new Set(ids).size).toBe(ids.length);
    while (true) {
      const claim = await claimGeometry();
      if (!claim) break;
      ids.push(claim.id);
    }
    expect(new Set(ids).size).toBe(3);
    await db
      .update(geometryModelTable)
      .set({ lockedUntil: new Date(Date.now() - 1000) });
    await db
      .update(geometryModelTable)
      .set({ attempts: 6 })
      .where(eq(geometryModelTable.id, ids[0] as string));
    expect(await maintainGeometry()).toMatchObject({ requeued: 2, failed: 1 });
  });

  it("clears the stored files with the last revision that shows them", async () => {
    const s = await converted();
    const web = `${s.folder}/model.glb.gz`;
    expect(await stored(web)).toBe(true);
    await db
      .update(itemTable)
      .set({ revisionStatus: "released" })
      .where(eq(itemTable.id, s.item.id));
    const revision = await answer(
      await call(s.owner, "POST", `/api/items/item/${s.item.id}/revisions`, {}),
    );
    expect(await rows()).toHaveLength(2);
    expect(service.calls).toHaveLength(1);

    await answer(
      await call(s.owner, "DELETE", `${s.record}/files/${s.fileId}`),
    );
    await maintainGeometry();
    expect(await rows()).toHaveLength(1);
    expect(await stored(web)).toBe(true);
    const copy = `${s.base}/records/item/${revision.item.id}/files`;
    const [left] = (await answer(await call(s.owner, "GET", copy))).files;
    expect(left.model.geometry.hasParts).toBe(true);

    await answer(await call(s.owner, "DELETE", `${copy}/${left.id}`));
    await maintainGeometry();
    expect(await rows()).toHaveLength(0);
    for (const name of [
      "model.glb.gz",
      "thumbnail.png",
      "tree.json.gz",
      "pmi.json.gz",
    ]) {
      expect(await stored(`${s.folder}/${name}`)).toBe(false);
    }
  });

  it("replaces what a new run makes and keeps it until then", async () => {
    const s = await converted();
    const rebuild = `/api/geometry/models/${s.modelId}/rebuild`;
    expect((await call(s.viewer, "POST", rebuild)).status).toBe(403);
    const queued = await answer(await call(s.member, "POST", rebuild));
    expect(queued).toMatchObject({ status: "queued" });
    expect(queued.webUrl).not.toBeNull();
    expect(await stored(`${s.folder}/model.glb.gz`)).toBe(true);
    await runNextGeometry();
    const [row] = await rows();
    expect(row?.status).toBe("ready");
    expect(row?.folderKey).not.toBe(s.folder);
    expect(await stored(`${s.folder}/model.glb.gz`)).toBe(false);
    expect(await stored(`${row?.folderKey}/model.glb.gz`)).toBe(true);
  });

  it("answers as without a service once it is off, and keeps what was made", async () => {
    const s = await converted();
    const second = await s.addFile("later.step");
    vi.stubEnv("GEOMETRY_SERVICE_URL", "");
    const list = await s.files(s.member);
    expect(
      list.find((file) => file.id === s.fileId)?.model.geometry,
    ).toMatchObject({ status: "ready", hasParts: true });
    expect(list.find((file) => file.id === second)?.model).toMatchObject({
      status: "queued",
      geometry: null,
    });
    expect(
      (
        await call(
          s.member,
          "POST",
          `/api/geometry/models/${s.modelId}/rebuild`,
        )
      ).status,
    ).toBe(409);
  });
});

describe("who may read a model", () => {
  it("opens it for whoever may open the file, and is missing for the rest", async () => {
    const s = await converted();
    const url = `/api/geometry/models/${s.modelId}`;
    const paths = [
      url,
      `${url}/dimensions`,
      `${url}/web`,
      `${url}/poster`,
      `${url}/bom-proposal`,
    ];
    for (const one of paths) {
      expect((await call(s.viewer, "GET", one)).status, one).toBe(200);
    }
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const guest = (await addWorkspaceMember(s.workspace.id, "guest")) as User;
    await db.insert(itemFileMetaTable).values({
      fileId: s.fileId,
      workspaceId: s.workspace.id,
      readRoles: ["admin"],
      writeRoles: ["admin"],
    });
    for (const one of paths) {
      for (const person of [stranger as User, guest, s.viewer]) {
        expect((await call(person, "GET", one)).status, one).toBe(404);
      }
      expect((await call(s.owner, "GET", one)).status, one).toBe(200);
    }
    mockAnonymousSession();
    expect((await app.request(url)).status).toBe(401);

    const key = await createApiKey(s.owner, { task: ["read"] });
    expect((await app.request(url, { headers: key.headers })).status).toBe(404);
    const reader = await createApiKey(s.owner, { item: ["read"] });
    expect((await app.request(url, { headers: reader.headers })).status).toBe(
      200,
    );

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspace.id));
    const off = await call(s.owner, "GET", url);
    expect(off.status).toBe(403);
    expect(((await off.json()) as Json).code).toBe("APP_DISABLED");
  });

  it("follows the task of an attachment", async () => {
    const s = await scene();
    const [project] = await db
      .insert(projectTable)
      .values({
        workspaceId: s.workspace.id,
        name: "Line",
        slug: "LIN",
        icon: "Layout",
        visibility: "restricted",
        createdBy: s.owner.id,
      } as typeof projectTable.$inferInsert)
      .returning();
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: project?.id ?? "",
        title: "Fit the gearbox",
        status: "to-do",
        number: 1,
      } as typeof taskTable.$inferInsert)
      .returning();
    const objectKey = `workspace/${s.workspace.id}/task/${task?.id}/x/gearbox.step`;
    await putPrivateObject(
      objectKey,
      new TextEncoder().encode("step"),
      "application/octet-stream",
    );
    await db.insert(assetTable).values({
      workspaceId: s.workspace.id,
      projectId: project?.id,
      taskId: task?.id,
      objectKey,
      filename: "gearbox.step",
      mimeType: "application/octet-stream",
      size: 4,
      kind: "attachment",
      surface: "attachment",
      createdBy: s.owner.id,
    } as typeof assetTable.$inferInsert);
    const listUrl = `/api/task-attachment/${task?.id}`;
    const [first] = (await answer(
      await call(s.owner, "GET", listUrl),
    )) as unknown as Json[];
    expect(first?.model).toMatchObject({ status: "queued", webUrl: null });
    await runNextGeometry();
    const [made] = (await answer(
      await call(s.owner, "GET", listUrl),
    )) as unknown as Json[];
    expect(made?.model).toMatchObject({ status: "ready", hasParts: true });
    const web = new URL(made?.model.webUrl).pathname;
    expect((await call(s.owner, "GET", web)).status).toBe(200);
    // The project is restricted, so its task's file is not theirs to see.
    expect((await call(s.member, "GET", web)).status).toBe(404);
    // A viewer of the project may look but not re-run the conversion, though
    // their workspace role could.
    await db.insert(projectMemberTable).values({
      projectId: project?.id ?? "",
      userId: s.member.id,
      role: "viewer",
    });
    expect((await call(s.member, "GET", web)).status).toBe(200);
    const modelId = made?.model.id;
    expect(
      (await call(s.member, "POST", `/api/geometry/models/${modelId}/rebuild`))
        .status,
    ).toBe(403);
    // In the trash the task's files read as gone.
    await db.update(taskTable).set({ deletedAt: new Date() });
    expect((await call(s.owner, "GET", web)).status).toBe(404);
    await db.delete(taskTable);
    await maintainGeometry();
    expect(await rows()).toHaveLength(0);
  });
});

describe("a draft bill of materials", () => {
  it("proposes counted parts with their items and saves what is accepted", async () => {
    const s = await converted();
    const bolt = await s.addItem("F-1", { name: "Bolt M5", supply: "buy" });
    const url = `/api/geometry/models/${s.modelId}`;
    const { lines } = await answer(
      await call(s.member, "GET", `${url}/bom-proposal?itemId=${s.item.id}`),
    );
    expect(lines).toMatchObject([
      { name: "Bracket", quantity: 1, item: null },
      { name: "Bolt M5", quantity: 2, item: { id: bolt.id, number: "F-1" } },
    ]);
    const body = {
      itemId: s.item.id,
      lines: [
        {
          quantity: 1,
          newItem: { name: "Bracket", supply: "make", weightKg: 0.0471 },
        },
        { quantity: 2, itemId: bolt.id },
      ],
    };
    expect(
      (await call(s.viewer, "POST", `${url}/draft-bom`, body)).status,
    ).toBe(403);
    expect(await db.select().from(itemMethodTable)).toHaveLength(0);
    const made = await answer(
      await call(s.member, "POST", `${url}/draft-bom`, body),
    );
    expect(made).toMatchObject({ version: 1, createdItems: 1 });
    expect((await db.select().from(itemMethodTable))[0]?.status).toBe("draft");
    const saved = await db
      .select({
        number: itemTable.number,
        name: itemTable.name,
        weightKg: itemTable.weightKg,
        quantity: itemMethodLineTable.quantity,
      })
      .from(itemMethodLineTable)
      .innerJoin(
        itemTable,
        eq(itemTable.id, itemMethodLineTable.componentItemId),
      )
      .orderBy(itemMethodLineTable.position);
    expect(saved).toMatchObject([
      { name: "Bracket", weightKg: "0.047100" },
      { name: "Bolt M5", weightKg: null },
    ]);
    expect(saved.map((line) => Number(line.quantity))).toEqual([1, 2]);
  });

  it("leaves no draft behind when a line is refused", async () => {
    const s = await converted();
    const { workspace: other } = await createWorkspaceMember({ role: "owner" });
    const foreign = await s.addItem("X-1", { workspaceId: other.id });
    const url = `/api/geometry/models/${s.modelId}/draft-bom`;
    const refused = await call(s.owner, "POST", url, {
      itemId: s.item.id,
      lines: [
        { quantity: 1, newItem: { name: "Bracket", supply: "make" } },
        { quantity: 1, itemId: foreign.id },
      ],
    });
    expect([400, 404, 422]).toContain(refused.status);
    expect(await db.select().from(itemMethodTable)).toHaveLength(0);
    expect(
      await db.select().from(itemTable).where(eq(itemTable.name, "Bracket")),
    ).toHaveLength(0);
    expect(
      (
        await call(s.owner, "POST", url, {
          itemId: foreign.id,
          lines: [{ quantity: 1, itemId: s.item.id }],
        })
      ).status,
    ).toBe(404);
  });
});

describe("the sizes stored in a model", () => {
  it("wait on a drawing as balloons, and are compared on its next revision", async () => {
    const s = await converted();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspace.id,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const source = {
      recordType: "item",
      recordId: s.item.id,
      fileId: s.fileId,
    };
    const drawing = await answer(
      await call(s.owner, "POST", `/api/drawings/workspace/${s.workspace.id}`, {
        title: "Gearbox",
        itemId: s.item.id,
        source,
      }),
    );
    expect(drawing.file.kind).toBe("model");
    const url = `/api/drawings/${drawing.id}`;
    const { found, drawing: read } = await answer(
      await call(s.owner, "POST", `${url}/read`),
    );
    expect(found).toMatchObject({ added: 1, known: 0, hasText: true });
    expect(read.balloons).toMatchObject([
      {
        text: expect.stringContaining("12 H7"),
        feature: "diameter",
        source: "model",
        state: "proposed",
        nominal: 12,
        lowerLimit: 12,
        upperLimit: 12.018,
        unit: "mm",
      },
    ]);
    const again = await answer(await call(s.owner, "POST", `${url}/read`));
    expect(again.found).toMatchObject({ added: 0, known: 1 });

    await answer(
      await call(s.owner, "POST", `${url}/balloons/decide`, {
        accept: [read.balloons[0].id],
      }),
    );
    // The next revision of the part opens the hole a little.
    const result = fakeResult();
    Object.assign(result.pmi[0] as object, { text: "⌀12 G7", upper: 0.024 });
    service.answer(result);
    await s.addFile("gearbox-b.step");
    const next = (await s.files(s.owner)).find((file) => file.id !== s.fileId);
    await runNextGeometry();
    const revised = await answer(
      await call(s.owner, "POST", `${url}/revisions`, {
        source: { ...source, fileId: next?.id },
      }),
    );
    expect(revised.balloons).toMatchObject([
      {
        change: "changed",
        text: expect.stringContaining("12 G7"),
        upperLimit: 12.024,
      },
    ]);
  });
});

describe("weight and overlaps", () => {
  it("saves a weight on the item and carries it to the next revision", async () => {
    const s = await scene();
    const url = `/api/items/item/${s.item.id}`;
    expect((await call(s.viewer, "PATCH", url, { weightKg: 1 })).status).toBe(
      403,
    );
    expect(
      await answer(await call(s.member, "PATCH", url, { weightKg: 1.2345678 })),
    ).toMatchObject({ weightKg: 1.234568 });
    expect((await call(s.member, "PATCH", url, { weightKg: -1 })).status).toBe(
      400,
    );
    await db.update(itemTable).set({ revisionStatus: "released" });
    const next = await answer(
      await call(s.owner, "POST", `${url}/revisions`, {}),
    );
    expect(next.item.weightKg).toBe(1.234568);
    expect(
      await answer(await call(s.member, "PATCH", url, { weightKg: null })),
    ).toMatchObject({ weightKg: null });
  });

  it("asks the service which parts overlap", async () => {
    const s = await converted();
    const url = `/api/geometry/models/${s.modelId}/interference`;
    expect(
      await answer(
        await call(s.viewer, "POST", url, {
          motion: {
            partIds: ["root/bolt:1"],
            direction: [1, 0, 0],
            distanceMm: 20,
          },
        }),
      ),
    ).toMatchObject({
      contacts: [{ a: "root/bracket", b: "root/bolt:1", atMm: null }],
      checkedPairs: 3,
    });
    service.refuse({ status: 429, code: "busy", retryAfter: 3 });
    const busy = await call(s.viewer, "POST", url, {});
    expect(busy.status).toBe(503);
    expect(await busy.text()).not.toContain("server text");
    vi.stubEnv("GEOMETRY_SERVICE_TOKEN", "");
    expect((await call(s.viewer, "POST", url, {})).status).toBe(409);
  });

  it("lets one person run only a few overlap checks a minute", async () => {
    const s = await converted();
    const url = `/api/geometry/models/${s.modelId}/interference`;
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await call(s.viewer, "POST", url, {})).status);
    }
    expect(statuses.slice(0, 6).every((status) => status === 200)).toBe(true);
    expect(statuses[6]).toBe(429);
    // Someone else still gets theirs.
    expect((await call(s.member, "POST", url, {})).status).toBe(200);
  });

  it("treats an answer that breaks the contract as unreadable", async () => {
    const s = await scene();
    await s.addFile("gearbox.step");
    await s.files(s.viewer);
    service.answer({ ...fakeResult(), tree: { id: "" } });
    await runNextGeometry();
    expect((await rows())[0]).toMatchObject({
      status: "failed",
      reason: "unreadable",
      folderKey: null,
    });
  });
});
