import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  itemSettingsTable,
  itemTable,
  recordAttachmentTable,
  recordCommentTable,
  recordFieldValueTable,
  recordTagTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { removeRecordData } from "../../apps/api/src/record-link/service";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// The shared record services on items (Lane H): files (list, restriction
// roles, release lock, delete), custom fields, tags and comments, through the
// app-record gate (app switch, read and update rights). Events carry ids only.

type User = typeof schema.userTable.$inferSelect;

const published: { type: string; data: Record<string, unknown> }[] = [];

beforeAll(async () => {
  for (const type of [
    "record.file_updated",
    "record.file_removed",
    "record.fields_updated",
    "record.tags_updated",
    "record.comment_added",
  ]) {
    await subscribeToEvent<Record<string, unknown>>(type, async (data) => {
      published.push({ type, data });
    });
  }
});

beforeEach(async () => {
  await resetTestDatabase();
  published.length = 0;
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { user: outsider } = await createWorkspaceMember({ role: "owner" });
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "items",
      enabled: true,
      enabledBy: owner.id,
    });
  }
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

  const addFile = async (fileName = "bracket.step") => {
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
    });
    return id;
  };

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
  return {
    owner,
    admin,
    member,
    viewer,
    outsider,
    workspace,
    item,
    addFile,
    call,
    base,
    record,
  };
}

describe("record files", () => {
  it("answers APP_DISABLED while the app is off", async () => {
    const s = await scene({ appOn: false });
    const res = await s.call(s.owner, "GET", `${s.record}/files`);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("APP_DISABLED");
  });

  it("lists for readers and only lets editors start uploads", async () => {
    const s = await scene();
    const fileId = await s.addFile();
    const list = await s.call(s.viewer, "GET", `${s.record}/files`);
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      files: { id: string; url: string; canEdit: boolean }[];
      canEdit: boolean;
    };
    expect(body.canEdit).toBe(false);
    expect(body.files.map((file) => file.id)).toEqual([fileId]);
    expect(body.files[0]?.url).toContain(`/record-files/${fileId}`);
    expect(JSON.stringify(body)).not.toContain("objectKey");

    const refused = await s.call(s.viewer, "POST", `${s.record}/files/upload`, {
      fileName: "a.pdf",
      contentType: "application/pdf",
      size: 10,
    });
    expect(refused.status).toBe(403);
  });

  it("hides another workspace's records", async () => {
    const s = await scene();
    await s.addFile();
    const res = await s.call(s.outsider, "GET", `${s.record}/files`);
    expect([403, 404]).toContain(res.status);
  });

  it("keeps a restricted file from other roles, owners always see it", async () => {
    const s = await scene();
    const fileId = await s.addFile("secret.pdf");
    const restrict = await s.call(
      s.admin,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { readRoles: ["admin"], writeRoles: ["admin"] },
    );
    expect(restrict.status).toBe(200);

    const asMember = (await (
      await s.call(s.member, "GET", `${s.record}/files`)
    ).json()) as { files: unknown[] };
    expect(asMember.files).toHaveLength(0);
    const download = await s.call(
      s.member,
      "GET",
      `${s.base}/record-files/${fileId}`,
    );
    expect(download.status).toBe(404);
    const asOwner = (await (
      await s.call(s.owner, "GET", `${s.record}/files`)
    ).json()) as { files: unknown[] };
    expect(asOwner.files).toHaveLength(1);
  });

  it("leaves a restricted file's name out of the history other roles read", async () => {
    const s = await scene();
    const secret = await s.addFile("secret-supplier.pdf");
    const open = await s.addFile("open.pdf");
    const patch = (fileId: string, body: unknown) =>
      s.call(s.admin, "PATCH", `${s.record}/files/${fileId}`, body);
    expect((await patch(secret, { readRoles: ["admin"] })).status).toBe(200);
    expect((await patch(open, { revisionLabel: "B" })).status).toBe(200);

    const history = async (as: User) => {
      const response = await s.call(as, "GET", `${s.record}/history`);
      expect(response.status).toBe(200);
      return response.text();
    };
    expect(await history(s.admin)).toContain("secret-supplier.pdf");
    const before = await history(s.member);
    expect(before).not.toContain("secret-supplier.pdf");
    expect(before).not.toContain(secret);
    expect(before).toContain("open.pdf");
    expect(JSON.parse(before).events).toHaveLength(2);

    // Deleting a file takes its roles with it, not its secret.
    for (const fileId of [secret, open]) {
      expect(
        (await s.call(s.admin, "DELETE", `${s.record}/files/${fileId}`)).status,
      ).toBe(200);
    }
    const after = await history(s.member);
    expect(after).not.toContain("secret-supplier.pdf");
    expect(after).toContain("open.pdf");
    expect(JSON.parse(after).events).toHaveLength(4);
  });

  it("refuses write roles that leave the caller out", async () => {
    const s = await scene();
    const fileId = await s.addFile();
    const res = await s.call(s.member, "PATCH", `${s.record}/files/${fileId}`, {
      writeRoles: ["admin"],
    });
    expect(res.status).toBe(400);
  });

  it("locks a released file until it is unreleased", async () => {
    const s = await scene();
    const fileId = await s.addFile("drawing.pdf");
    const release = await s.call(
      s.member,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { released: true, role: "drawing", revisionLabel: "B" },
    );
    expect(release.status).toBe(200);
    const released = (await release.json()) as Record<string, unknown>;
    expect(released).toMatchObject({
      released: true,
      role: "drawing",
      revisionLabel: "B",
    });

    const rename = await s.call(
      s.member,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { revisionLabel: "C" },
    );
    expect(rename.status).toBe(409);
    const remove = await s.call(
      s.member,
      "DELETE",
      `${s.record}/files/${fileId}`,
    );
    expect(remove.status).toBe(409);

    const unrelease = await s.call(
      s.member,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { released: false },
    );
    expect(unrelease.status).toBe(200);
    const gone = await s.call(
      s.member,
      "DELETE",
      `${s.record}/files/${fileId}`,
    );
    expect(gone.status).toBe(200);
    expect(
      published.find((event) => event.type === "record.file_removed")?.data,
    ).toEqual({
      workspaceId: s.workspace.id,
      recordType: "item",
      recordId: s.item.id,
      fileId,
      userId: s.member.id,
      // publishEvent adds the sender, so their own window skips its echo.
      initiatorId: s.member.id,
    });
  });
});

describe("release control on item files and fields", () => {
  async function released(
    s: Awaited<ReturnType<typeof scene>>,
    releaseControl: "off" | "warn" | "enforce",
  ) {
    await db
      .update(itemTable)
      .set({ revisionStatus: "released", releasedAt: new Date() })
      .where(eq(itemTable.id, s.item.id));
    await db
      .insert(itemSettingsTable)
      .values({ workspaceId: s.workspace.id, releaseControl });
  }

  it("locks a released revision's files and fields under enforce", async () => {
    const s = await scene();
    const fileId = await s.addFile();
    await released(s, "enforce");
    const listed = (await (
      await s.call(s.owner, "GET", `${s.record}/files`)
    ).json()) as { canEdit: boolean; files: { canEdit: boolean }[] };
    expect(listed.canEdit).toBe(false);
    expect(listed.files[0]?.canEdit).toBe(false);
    const upload = await s.call(s.owner, "POST", `${s.record}/files/upload`, {
      fileName: "a.pdf",
      contentType: "application/pdf",
      size: 10,
    });
    expect(upload.status).toBe(409);
    const rename = await s.call(
      s.owner,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { revisionLabel: "C" },
    );
    expect(rename.status).toBe(409);
    const remove = await s.call(
      s.owner,
      "DELETE",
      `${s.record}/files/${fileId}`,
    );
    expect(remove.status).toBe(409);
    const fields = await s.call(s.owner, "PUT", `${s.record}/fields`, {
      values: {},
    });
    expect(fields.status).toBe(409);
    // Obsolete revisions stay locked too.
    await db
      .update(itemTable)
      .set({ revisionStatus: "obsolete" })
      .where(eq(itemTable.id, s.item.id));
    expect(
      (
        await s.call(s.owner, "PATCH", `${s.record}/files/${fileId}`, {
          revisionLabel: "C",
        })
      ).status,
    ).toBe(409);
  });

  it("leaves a released revision editable under warn, and a draft under enforce", async () => {
    const s = await scene();
    const fileId = await s.addFile();
    await released(s, "warn");
    const warned = await s.call(
      s.member,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { revisionLabel: "C" },
    );
    expect(warned.status).toBe(200);

    await db
      .update(itemSettingsTable)
      .set({ releaseControl: "enforce" })
      .where(eq(itemSettingsTable.workspaceId, s.workspace.id));
    await db
      .update(itemTable)
      .set({ revisionStatus: "draft" })
      .where(eq(itemTable.id, s.item.id));
    const draft = await s.call(
      s.member,
      "PATCH",
      `${s.record}/files/${fileId}`,
      { revisionLabel: "D" },
    );
    expect(draft.status).toBe(200);
  });
});

describe("record fields, tags and comments", () => {
  it("lets only settings managers define fields and checks values", async () => {
    const s = await scene();
    const denied = await s.call(
      s.member,
      "POST",
      `${s.base}/record-fields/item`,
      { name: "Finish", type: "text" },
    );
    expect(denied.status).toBe(403);
    const created = await s.call(
      s.owner,
      "POST",
      `${s.base}/record-fields/item`,
      { name: "Hardness", type: "number", required: false },
    );
    expect(created.status).toBe(200);
    const field = (await created.json()) as { id: string; key: string };
    expect(field.key).toBe("hardness");

    const bad = await s.call(s.member, "PUT", `${s.record}/fields`, {
      values: { [field.id]: "soft" },
    });
    expect(bad.status).toBe(400);
    const good = await s.call(s.member, "PUT", `${s.record}/fields`, {
      values: { [field.id]: "42.0" },
    });
    expect(good.status).toBe(200);
    const read = (await (
      await s.call(s.viewer, "GET", `${s.record}/fields`)
    ).json()) as { fields: { id: string; value: string | null }[] };
    expect(read.fields.find((entry) => entry.id === field.id)?.value).toBe(
      "42",
    );
    const viewerWrite = await s.call(s.viewer, "PUT", `${s.record}/fields`, {
      values: { [field.id]: "1" },
    });
    expect(viewerWrite.status).toBe(403);
  });

  it("stores tags once each and suggests them", async () => {
    const s = await scene();
    const res = await s.call(s.member, "PUT", `${s.record}/tags`, {
      tags: ["RoHS", "rohs", "  long   lead "],
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { tags: string[] }).tags).toEqual([
      "RoHS",
      "long lead",
    ]);
    const suggestions = (await (
      await s.call(s.viewer, "GET", `${s.base}/record-tags/item`)
    ).json()) as { tags: string[] };
    expect(suggestions.tags).toEqual(expect.arrayContaining(["RoHS"]));
  });

  it("lets editors comment and authors edit their own", async () => {
    const s = await scene();
    const viewerPost = await s.call(s.viewer, "POST", `${s.record}/comments`, {
      content: "Hello",
    });
    expect(viewerPost.status).toBe(403);
    const post = await s.call(s.member, "POST", `${s.record}/comments`, {
      content: "Check the tolerance",
    });
    expect(post.status).toBe(200);
    const comment = (await post.json()) as { id: string };
    const othersEdit = await s.call(
      s.admin,
      "PATCH",
      `${s.record}/comments/${comment.id}`,
      { content: "Changed" },
    );
    expect(othersEdit.status).toBe(403);
    const ownEdit = await s.call(
      s.member,
      "PATCH",
      `${s.record}/comments/${comment.id}`,
      { content: "Check the tolerance again" },
    );
    expect(ownEdit.status).toBe(200);
    const list = (await (
      await s.call(s.viewer, "GET", `${s.record}/comments`)
    ).json()) as { comments: { content: string }[]; canComment: boolean };
    expect(list.canComment).toBe(false);
    expect(list.comments[0]?.content).toBe("Check the tolerance again");
    const event = published.find(
      (entry) => entry.type === "record.comment_added",
    );
    expect(JSON.stringify(event?.data)).not.toContain("tolerance");
  });

  it("removes files, values, tags and comments with the record", async () => {
    const s = await scene();
    await s.addFile();
    await s.call(s.member, "PUT", `${s.record}/tags`, { tags: ["A"] });
    await s.call(s.member, "POST", `${s.record}/comments`, { content: "x" });
    await db.transaction((tx) =>
      removeRecordData(tx, {
        workspaceId: s.workspace.id,
        recordType: "item",
        recordId: s.item.id,
      }),
    );
    const where = (table: typeof recordTagTable | typeof recordCommentTable) =>
      and(eq(table.recordType, "item"), eq(table.recordId, s.item.id));
    expect(
      await db
        .select()
        .from(recordAttachmentTable)
        .where(eq(recordAttachmentTable.recordId, s.item.id)),
    ).toHaveLength(0);
    expect(
      await db.select().from(recordTagTable).where(where(recordTagTable)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(recordCommentTable)
        .where(where(recordCommentTable)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(recordFieldValueTable)
        .where(eq(recordFieldValueTable.recordId, s.item.id)),
    ).toHaveLength(0);
  });
});
