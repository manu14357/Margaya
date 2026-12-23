import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  itemFileMetaTable,
  itemTable,
  recordAttachmentTable,
  recordFileModelTable,
  storageUploadTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  getPrivateObject,
  putPrivateObject,
} from "../../apps/api/src/storage/s3";
import { sweepAbandonedUploads } from "../../apps/api/src/storage/upload-sweep";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// A new item revision starts with the 3D models and the chosen picture of
// the one before it. Both revisions' rows name the same stored objects, so
// most of this is about bytes: they stay until the last row naming them
// goes. Also the picture an item shows when nobody chose one.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

let storageDir = "";

beforeEach(async () => {
  await resetTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-storage-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
});

afterEach(async () => {
  vi.unstubAllEnvs();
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

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = (await addWorkspaceMember(workspace.id, "member")) as User;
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
      supply: "buy",
      revisionStatus: "released",
    })
    .returning();
  if (!item) throw new Error("no item");

  const folder = `workspace/${workspace.id}/records/item/${item.id}`;
  const addFile = async (
    fileName: string,
    over: Partial<typeof recordAttachmentTable.$inferInsert> = {},
  ) => {
    const id = `file-${randomUUID()}`;
    const objectKey = `${folder}/${id}-${fileName}`;
    await putPrivateObject(
      objectKey,
      new TextEncoder().encode(fileName),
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
      size: fileName.length,
      createdBy: owner.id,
      ...over,
    });
    return { id, objectKey };
  };
  /** The file's conversion, done, with its two objects. */
  const addModel = async (fileId: string) => {
    const webKey = `${folder}/models/${fileId}-run.glb.gz`;
    const posterKey = `${folder}/models/${fileId}-run.png`;
    for (const key of [webKey, posterKey]) {
      await putPrivateObject(key, new Uint8Array([1, 2, 3]), "image/png");
    }
    await db.insert(recordFileModelTable).values({
      fileId,
      workspaceId: workspace.id,
      status: "ready",
      finishedAt: new Date(),
      webKey,
      webSize: 3,
      posterKey,
    });
    return { webKey, posterKey };
  };
  const choosePicture = async () => {
    const file = await addFile("thumbnail.png", {
      kind: "thumbnail",
      mimeType: "image/png",
    });
    await db
      .update(itemTable)
      .set({ thumbnailFileId: file.id })
      .where(eq(itemTable.id, item.id));
    return file;
  };

  const { app } = createApp();
  const call = (as: User, method: string, to: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${to}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const ok = async (response: Response | Promise<Response>): Promise<Json> => {
    const res = await response;
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return (await res.json()) as Json;
  };
  const files = (itemId: string) =>
    `/workspace/${workspace.id}/records/item/${itemId}/files`;
  return {
    owner: owner as User,
    member,
    workspace,
    item,
    addFile,
    addModel,
    choosePicture,
    call,
    ok,
    filesOf: async (itemId: string, as: User = owner as User) =>
      (await ok(call(as, "GET", files(itemId)))).files as Json[],
    remove: (itemId: string, fileId: string) =>
      call(owner as User, "DELETE", `${files(itemId)}/${fileId}`),
    revise: async () =>
      (
        await ok(
          call(owner as User, "POST", `/items/item/${item.id}/revisions`, {}),
        )
      ).item as Json,
    itemAs: (as: User, itemId = item.id) =>
      ok(call(as, "GET", `/items/item/${itemId}`)),
  };
}

const rowsOf = (itemId: string) =>
  db
    .select()
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.recordType, "item"),
        eq(recordAttachmentTable.recordId, itemId),
      ),
    );

describe("the files of a new revision", () => {
  it("starts with the models and the picture, not the documents", async () => {
    const s = await scene();
    const step = await s.addFile("bracket.step");
    const { webKey, posterKey } = await s.addModel(step.id);
    await s.addFile("drawing.pdf");
    const old = await s.addFile("old-thumbnail.png", { kind: "thumbnail" });
    const picture = await s.choosePicture();
    await db.insert(itemFileMetaTable).values({
      fileId: step.id,
      workspaceId: s.workspace.id,
      role: "model",
      revisionLabel: "3",
      released: true,
      releasedAt: new Date(),
      releasedBy: s.owner.id,
      readRoles: ["admin"],
      writeRoles: ["admin"],
    });

    const next = await s.revise();
    const rows = await rowsOf(next.id);
    expect(rows.map((row) => row.fileName).sort()).toEqual([
      "bracket.step",
      "thumbnail.png",
    ]);
    expect(rows.map((row) => row.objectKey)).not.toContain(old.objectKey);
    const model = rows.find((row) => row.fileName === "bracket.step");
    expect(model).toMatchObject({
      objectKey: step.objectKey,
      createdBy: s.owner.id,
    });
    expect(model?.id).not.toBe(step.id);
    expect(next.thumbnailFileId).toBe(
      rows.find((row) => row.objectKey === picture.objectKey)?.id,
    );
    expect(next.picture).toEqual({
      fileId: next.thumbnailFileId,
      source: "thumbnail",
    });

    const [meta] = await db
      .select()
      .from(itemFileMetaTable)
      .where(eq(itemFileMetaTable.fileId, model?.id ?? ""));
    // Role, label and restrictions stay; the release does not, because the
    // draft's model must be replaceable.
    expect(meta).toMatchObject({
      role: "model",
      revisionLabel: "3",
      released: false,
      releasedBy: null,
      readRoles: ["admin"],
      writeRoles: ["admin"],
    });
    const [converted] = await db
      .select()
      .from(recordFileModelTable)
      .where(eq(recordFileModelTable.fileId, model?.id ?? ""));
    expect(converted).toMatchObject({ status: "ready", webKey, posterKey });
  });

  it("leaves a conversion under way to the file that asked for it", async () => {
    const s = await scene();
    const step = await s.addFile("bracket.step");
    await db.insert(recordFileModelTable).values({
      fileId: step.id,
      workspaceId: s.workspace.id,
      status: "running",
      runId: "run-1",
      lockedUntil: new Date(Date.now() + 60_000),
    });
    const next = await s.revise();
    const [copy] = await rowsOf(next.id);
    const models = await db.select().from(recordFileModelTable);
    expect(models).toHaveLength(1);
    // Opening the new revision queues its own.
    const [listed] = await s.filesOf(next.id);
    expect(listed).toMatchObject({ id: copy?.id, model: { status: "queued" } });
  });

  it.each([
    ["the old revision", true],
    ["the new revision", false],
  ])(
    "keeps the bytes when %s drops the file first",
    async (_name, oldFirst) => {
      const s = await scene();
      const step = await s.addFile("bracket.step");
      const model = await s.addModel(step.id);
      const next = await s.revise();
      const [copy] = await rowsOf(next.id);
      const pair = [
        { itemId: s.item.id, fileId: step.id },
        { itemId: next.id as string, fileId: copy?.id ?? "" },
      ];
      const [first, last] = oldFirst ? pair : pair.reverse();
      if (!first || !last) throw new Error("no files");
      const keys = [step.objectKey, model.webKey, model.posterKey];

      expect((await s.remove(first.itemId, first.fileId)).status).toBe(200);
      for (const key of keys) expect(await stored(key)).toBe(true);
      const url = `/workspace/${s.workspace.id}/record-files/${last.fileId}`;
      for (const part of ["", "/model", "/poster"]) {
        expect((await s.call(s.owner, "GET", url + part)).status).toBe(200);
      }

      expect((await s.remove(last.itemId, last.fileId)).status).toBe(200);
      for (const key of keys) expect(await stored(key)).toBe(false);
    },
  );

  it("keeps the bytes when the whole new revision is deleted", async () => {
    const s = await scene();
    const step = await s.addFile("bracket.step");
    const model = await s.addModel(step.id);
    const next = await s.revise();
    const gone = await s.call(s.owner, "DELETE", `/items/item/${next.id}`);
    expect(gone.status).toBe(200);
    // Queued for the sweep, which finds the old revision using them.
    const queued = await db.select().from(storageUploadTable);
    expect(queued.map((row) => row.objectKey)).toContain(step.objectKey);
    await sweepAbandonedUploads(new Date(Date.now() + 3 * 24 * 3600 * 1000));
    for (const key of [step.objectKey, model.webKey, model.posterKey]) {
      expect(await stored(key)).toBe(true);
    }
  });

  it("shows a carried model as unchanged in the change request", async () => {
    const s = await scene();
    await s.addFile("bracket.step");
    const change = await s.ok(
      s.call(s.owner, "POST", `/change-request/workspace/${s.workspace.id}`, {
        title: "Stronger bracket",
        reason: "Cracks under load",
        items: [{ itemId: s.item.id, changeType: "revision" }],
      }),
    );
    const draftId = change.items[0].newItem.id as string;
    expect((await rowsOf(draftId)).map((row) => row.fileName)).toEqual([
      "bracket.step",
    ]);
    const diff = async () =>
      (await s.ok(s.call(s.owner, "GET", `/change-request/${change.id}/diff`)))
        .items[0].files;
    expect(await diff()).toEqual([]);

    const [copy] = await rowsOf(draftId);
    expect((await s.remove(draftId, copy?.id ?? "")).status).toBe(200);
    expect(await diff()).toMatchObject([
      { kind: "removed", label: "bracket.step" },
    ]);
  });
});

describe("the picture of an item", () => {
  const listed = async (s: Awaited<ReturnType<typeof scene>>, as: User) =>
    (await s.ok(s.call(as, "GET", `/items/workspace/${s.workspace.id}`)))
      .items[0].picture;

  it("falls back to the newest model, behind a chosen one, and goes with it", async () => {
    const s = await scene();
    expect((await s.itemAs(s.member)).picture).toBeNull();

    const step = await s.addFile("bracket.step", {
      createdAt: new Date(Date.now() - 60_000),
    });
    await s.addModel(step.id);
    expect((await s.itemAs(s.member)).picture).toEqual({
      fileId: step.id,
      source: "model",
    });
    const newer = await s.addFile("bracket-2.step");
    // Not drawn yet: the older one stays.
    expect(await listed(s, s.member)).toMatchObject({ fileId: step.id });
    await s.addModel(newer.id);
    expect(await listed(s, s.member)).toEqual({
      fileId: newer.id,
      source: "model",
    });

    const chosen = await s.choosePicture();
    expect(await listed(s, s.member)).toEqual({
      fileId: chosen.id,
      source: "thumbnail",
    });
    await s.remove(s.item.id, chosen.id);
    await s.remove(s.item.id, newer.id);
    expect(await listed(s, s.member)).toMatchObject({ fileId: step.id });
    await s.remove(s.item.id, step.id);
    expect(await listed(s, s.member)).toBeNull();
  });

  it("never names a file the caller may not open", async () => {
    const s = await scene();
    const step = await s.addFile("secret.step");
    await s.addModel(step.id);
    await db.insert(itemFileMetaTable).values({
      fileId: step.id,
      workspaceId: s.workspace.id,
      role: "model",
      readRoles: ["admin"],
      writeRoles: ["admin"],
    });
    expect((await s.itemAs(s.member)).picture).toBeNull();
    expect(await listed(s, s.member)).toBeNull();
    expect((await s.itemAs(s.owner)).picture).toMatchObject({
      fileId: step.id,
    });
    const poster = `/workspace/${s.workspace.id}/record-files/${step.id}/poster`;
    expect((await s.call(s.member, "GET", poster)).status).toBe(404);
  });
});
