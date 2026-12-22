import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  recordAttachmentTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The receipt of an expense claim: a photo or a PDF under record type
// "expense". The claimant adds it while the claim waits; the claimant and
// holders of expense:read open it; nobody else sees it.

type User = typeof schema.userTable.$inferSelect;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  // Members may claim; a bookkeeper reads and approves but claims nothing.
  await db.insert(schema.workspaceRoleTable).values([
    {
      workspaceId: workspace.id,
      role: "member",
      permission: JSON.stringify({
        project: ["create", "read"],
        task: ["create", "read", "update"],
        workspace: ["read"],
        expense: ["create"],
      }),
    },
    {
      workspaceId: workspace.id,
      role: "bookkeeper",
      permission: JSON.stringify({
        project: ["read"],
        workspace: ["read"],
        expense: ["read", "approve"],
      }),
    },
  ]);
  const claimant = await addWorkspaceMember(workspace.id, "member");
  const colleague = await addWorkspaceMember(workspace.id, "member");
  const bookkeeper = await addWorkspaceMember(workspace.id, "bookkeeper");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "costing",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const call = (as: User, method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const created = await call(
    claimant,
    "POST",
    `/costing/project/${project.id}/expenses`,
    {
      description: "Taxi to the plant",
      amountMinor: 2400,
      entryDate: "2026-03-12",
    },
  );
  expect(created.status).toBe(200);
  const expense = (await created.json()) as { id: string };
  const record = `/workspace/${workspace.id}/records/expense/${expense.id}`;
  const addFile = async (fileName: string, mimeType: string) => {
    const id = `file-${randomUUID()}`;
    await db.insert(recordAttachmentTable).values({
      id,
      workspaceId: workspace.id,
      recordType: "expense",
      recordId: expense.id,
      objectKey: `workspace/${workspace.id}/records/expense/${expense.id}/${id}-${fileName}`,
      fileName,
      mimeType,
      size: 2048,
      createdBy: claimant.id,
    });
    return id;
  };
  return {
    owner,
    claimant,
    colleague,
    bookkeeper,
    viewer,
    workspace,
    expense,
    record,
    call,
    addFile,
  };
}

describe("expense receipts", () => {
  it("takes only a photo or a PDF, from the claimant while the claim waits", async () => {
    const s = await scene();
    const upload = (as: User, contentType: string) =>
      s.call(as, "POST", `${s.record}/files/upload`, {
        fileName: "receipt",
        contentType,
        size: 100,
      });
    expect((await upload(s.claimant, "text/plain")).status).toBe(400);
    // A photo passes the type check; storage may not be set up here.
    expect([200, 503]).toContain(
      (await upload(s.claimant, "image/jpeg")).status,
    );
    expect([200, 503]).toContain(
      (await upload(s.claimant, "application/pdf")).status,
    );
    // Someone else's claim is not even there for a colleague; claiming
    // nothing gives no right to add files.
    expect((await upload(s.colleague, "image/jpeg")).status).toBe(404);
    expect((await upload(s.bookkeeper, "image/jpeg")).status).toBe(403);
    expect((await upload(s.viewer, "image/jpeg")).status).toBe(403);

    // Once decided, the receipt is part of the record.
    const approved = await s.call(
      s.owner,
      "POST",
      `/costing/expense/${s.expense.id}/approve`,
      {},
    );
    expect(approved.status).toBe(200);
    expect((await upload(s.claimant, "image/jpeg")).status).toBe(409);
  });

  it("shows the receipt to the claimant and approvers only", async () => {
    const s = await scene();
    const fileId = await s.addFile("taxi.jpg", "image/jpeg");
    const files = async (as: User) => {
      const res = await s.call(as, "GET", `${s.record}/files`);
      return {
        status: res.status,
        ids:
          res.status === 200
            ? ((await res.json()) as { files: { id: string }[] }).files.map(
                (file) => file.id,
              )
            : [],
      };
    };
    expect(await files(s.claimant)).toEqual({ status: 200, ids: [fileId] });
    expect(await files(s.bookkeeper)).toEqual({ status: 200, ids: [fileId] });
    expect(await files(s.owner)).toEqual({ status: 200, ids: [fileId] });
    // A colleague who claims too, but can't read others' claims.
    expect((await files(s.colleague)).status).toBe(404);
    expect((await files(s.viewer)).status).toBe(403);
    const download = await s.call(
      s.colleague,
      "GET",
      `/workspace/${s.workspace.id}/record-files/${fileId}`,
    );
    expect([403, 404]).toContain(download.status);

    // The list says how many receipts a claim has.
    const list = await s.call(
      s.bookkeeper,
      "GET",
      `/costing/workspace/${s.workspace.id}/expenses`,
    );
    const body = (await list.json()) as {
      expenses: { id: string; receiptCount: number }[];
    };
    expect(body.expenses.find((e) => e.id === s.expense.id)?.receiptCount).toBe(
      1,
    );
  });
});
