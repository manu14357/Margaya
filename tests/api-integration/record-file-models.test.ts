import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  itemTable,
  recordAttachmentTable,
  recordFileModelTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  modelKeysInUse,
  modelObjectKeys,
} from "../../apps/api/src/model-conversion/queue";
import {
  claimModel,
  maintainModels,
} from "../../apps/api/src/model-conversion/runner";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// Web models of record files: the queue in PostgreSQL (one claim per file,
// leases, giving up) and who may see or remake a model. The conversion
// itself is covered by tests/api/model-conversion.

type User = typeof schema.userTable.$inferSelect;
type Model = {
  status: string;
  reason: string | null;
  webUrl: string | null;
  posterUrl: string | null;
} | null;
type FileAnswer = { id: string; model: Model };

beforeEach(resetTestDatabase);

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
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
  if (!unit) throw new Error("no unit");
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId: workspace.id,
      number: "IT-00001",
      kind: "part",
      name: "Bracket",
      unitId: unit.id,
      supply: "make",
    })
    .returning();
  if (!item) throw new Error("no item");

  const addFile = async (
    fileName: string,
    over: Partial<typeof recordAttachmentTable.$inferInsert> = {},
  ) => {
    const id = `file-${randomUUID()}`;
    await db.insert(recordAttachmentTable).values({
      id,
      workspaceId: workspace.id,
      recordType: "item",
      recordId: item.id,
      objectKey: `workspace/${workspace.id}/records/item/${item.id}/${id}-${fileName}`,
      fileName,
      mimeType: "application/octet-stream",
      size: 1024,
      createdBy: owner.id,
      ...over,
    });
    return id;
  };
  const addModel = (
    fileId: string,
    over: Partial<typeof recordFileModelTable.$inferInsert> = {},
  ) =>
    db
      .insert(recordFileModelTable)
      .values({ fileId, workspaceId: workspace.id, ...over });

  const { app } = createApp();
  const base = `/api/workspace/${workspace.id}`;
  const record = `${base}/records/item/${item.id}`;
  const call = (as: User, method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(path, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const list = async (as: User) => {
    const res = await call(as, "GET", `${record}/files`);
    expect(res.status).toBe(200);
    return ((await res.json()) as { files: FileAnswer[] }).files;
  };
  return {
    owner,
    member,
    viewer,
    workspace,
    addFile,
    addModel,
    call,
    list,
    base,
    record,
  };
}

const modelRow = async (fileId: string) =>
  (
    await db
      .select()
      .from(recordFileModelTable)
      .where(eq(recordFileModelTable.fileId, fileId))
  )[0];

describe("the model queue", () => {
  it("queues model files it has never converted when they are listed", async () => {
    const s = await scene();
    const mesh = await s.addFile("a.stl");
    const pdf = await s.addFile("a.pdf");
    const picture = await s.addFile("a.glb", { kind: "thumbnail" });
    const files = await s.list(s.viewer);
    const of = (id: string) => files.find((file) => file.id === id)?.model;
    expect(of(mesh)).toMatchObject({ status: "queued", webUrl: null });
    expect(of(pdf)).toBeNull();
    expect(of(picture) ?? null).toBeNull();
    expect(await db.select().from(recordFileModelTable)).toHaveLength(1);
  });

  it("hands each file to one runner", async () => {
    const s = await scene();
    for (const name of ["a.stl", "b.stl", "c.stl"]) {
      await s.addModel(await s.addFile(name));
    }
    const claims = await Promise.all([
      claimModel(),
      claimModel(),
      claimModel(),
      claimModel(),
    ]);
    const ids = claims.flatMap((claim) => (claim ? [claim.fileId] : []));
    expect(new Set(ids).size).toBe(ids.length);
    while (true) {
      const claim = await claimModel();
      if (!claim) break;
      ids.push(claim.fileId);
    }
    expect(new Set(ids).size).toBe(3);
    expect(ids).toHaveLength(3);
  });

  it("takes up what a crashed instance left, three times at most", async () => {
    const s = await scene();
    const once = await s.addFile("a.stl");
    const often = await s.addFile("b.stl");
    const busy = await s.addFile("c.stl");
    const past = new Date(Date.now() - 60_000);
    await s.addModel(once, {
      status: "running",
      attempts: 1,
      lockedUntil: past,
    });
    await s.addModel(often, {
      status: "running",
      attempts: 3,
      lockedUntil: past,
    });
    await s.addModel(busy, {
      status: "running",
      attempts: 1,
      lockedUntil: new Date(Date.now() + 60_000),
    });
    expect(await maintainModels()).toMatchObject({ requeued: 1, failed: 1 });
    expect((await modelRow(once))?.status).toBe("queued");
    expect(await modelRow(often)).toMatchObject({
      status: "failed",
      reason: "interrupted",
    });
    expect((await modelRow(busy))?.status).toBe("running");
  });
});

describe("web model routes", () => {
  it("lets editors, not readers, make a model again", async () => {
    const s = await scene();
    const mesh = await s.addFile("a.stl");
    const pdf = await s.addFile("a.pdf");
    await s.addModel(mesh, {
      status: "failed",
      reason: "timeout",
      attempts: 1,
    });
    const path = (id: string) => `${s.record}/files/${id}/model`;
    expect((await s.call(s.viewer, "POST", path(mesh))).status).toBe(403);
    const again = await s.call(s.member, "POST", path(mesh));
    expect(again.status).toBe(200);
    expect(((await again.json()) as FileAnswer).model).toMatchObject({
      status: "queued",
      reason: null,
    });
    expect((await s.call(s.member, "POST", path(pdf))).status).toBe(409);
  });

  it("keeps a restricted file's model and picture from other roles", async () => {
    const s = await scene();
    const id = await s.addFile("secret.stl");
    const restricted = await s.call(
      s.owner,
      "PATCH",
      `${s.record}/files/${id}`,
      { readRoles: ["admin"], writeRoles: ["admin"] },
    );
    expect(restricted.status).toBe(200);
    await s.addModel(id, {
      status: "ready",
      webKey: `workspace/${s.workspace.id}/x.glb.gz`,
      posterKey: `workspace/${s.workspace.id}/x.png`,
    });
    for (const part of ["model", "poster"]) {
      const res = await s.call(
        s.member,
        "GET",
        `${s.base}/record-files/${id}/${part}`,
      );
      expect(res.status).toBe(404);
    }
  });

  it("answers 404 while there is no web model", async () => {
    const s = await scene();
    const id = await s.addFile("a.stl");
    await s.addModel(id);
    const res = await s.call(
      s.member,
      "GET",
      `${s.base}/record-files/${id}/model`,
    );
    expect(res.status).toBe(404);
  });

  it("drops the conversion with the file", async () => {
    const s = await scene();
    const id = await s.addFile("a.stl");
    const webKey = `workspace/${s.workspace.id}/records/models/${id}.glb.gz`;
    await s.addModel(id, { status: "ready", webKey });
    expect(await modelKeysInUse([webKey, "other"])).toEqual([webKey]);
    expect(await modelObjectKeys(db, { workspaceId: s.workspace.id })).toEqual([
      webKey,
    ]);
    const res = await s.call(s.member, "DELETE", `${s.record}/files/${id}`);
    expect(res.status).toBe(200);
    expect(await modelRow(id)).toBeUndefined();
  });
});
