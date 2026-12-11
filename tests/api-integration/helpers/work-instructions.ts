import { eq } from "drizzle-orm";
import { expect } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import {
  workOrderOperationTable,
  workOrderTable,
} from "../../../apps/api/src/database/schema";
import { createApp } from "../../../apps/api/src/index";
import { storeRecordFile } from "../../../apps/api/src/record-file/service";
import { createWorkOrder } from "../../../apps/api/src/work-order/service";
import { mockAuthenticatedSession } from "./auth";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./fixtures";
import { posting, productionScene } from "./production";

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: an answer read as plain JSON
type Json = Record<string, any>;

/** A 1 x 1 PNG. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * The production scene with people of every role, a project only the owner
 * sees, and calls through the app. File tests need local storage on.
 */
export async function instructionScene() {
  const scene = await productionScene();
  const { workspaceId, user: owner } = scene;
  const [admin, member, viewer, guest] = [
    await addWorkspaceMember(workspaceId, "admin"),
    await addWorkspaceMember(workspaceId, "member"),
    await addWorkspaceMember(workspaceId, "viewer"),
    await addWorkspaceMember(workspaceId, "guest"),
  ];
  // Runs instructions and reports work, but can't override a check.
  await db.insert(schema.workspaceRoleTable).values({
    workspaceId,
    role: "operator",
    permission: JSON.stringify({
      project: ["read"],
      task: ["read", "update"],
      work_order: ["read", "report"],
      work_instruction: ["read", "run"],
    }),
  });
  const operator = await addWorkspaceMember(workspaceId, "operator");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  const { project: hidden } = await createProjectFixture({ workspaceId });
  await db
    .update(schema.projectTable)
    .set({ visibility: "restricted" })
    .where(eq(schema.projectTable.id, hidden.id));

  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const ok = async (...args: Parameters<typeof request>) => {
    const res = await request(...args);
    expect(res.status, res.text).toBeLessThan(300);
    return res.json;
  };

  const base = `/work-instructions/${workspaceId}`;

  const task = async (projectId = scene.project.id, title = "Assemble") => {
    const [column] = await db
      .select()
      .from(schema.columnTable)
      .where(eq(schema.columnTable.projectId, projectId))
      .orderBy(schema.columnTable.position)
      .limit(1);
    const rows = await db
      .select({ id: schema.taskTable.id })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.projectId, projectId));
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId,
        title,
        number: rows.length + 100,
        status: column?.slug ?? "to-do",
        columnId: column?.id,
        priority: "medium",
      })
      .returning();
    return row?.id ?? "";
  };

  /** An instruction with the given steps, published unless told otherwise. */
  const instruction = async (
    steps: Json[] = [{ title: "Read me" }],
    { publish = true, name = "Fit the bracket" } = {},
  ) => {
    const made = await ok(owner, "POST", `${base}/instructions`, { name });
    const id = made.id as string;
    const versionId = made.draft.id as string;
    const path = `${base}/instructions/${id}/versions/${versionId}`;
    let draft: Json = { steps: [] };
    for (const step of steps) {
      draft = await ok(owner, "POST", `${path}/steps`, step);
    }
    if (publish) await ok(owner, "POST", `${path}/publish`, {});
    return {
      id,
      versionId,
      path: `${base}/instructions/${id}`,
      version: path,
      steps: draft.steps as Json[],
    };
  };

  /** A released order whose first operation carries the version. */
  const operation = async (
    versionId: string,
    {
      required = true,
      projectId = undefined as string | undefined,
      status = "released" as "released" | "draft",
    } = {},
  ) => {
    const order = await posting(workspaceId, owner.id, (context) =>
      createWorkOrder(context, {
        workspaceId,
        userId: owner.id,
        itemId: scene.itemId,
        quantity: "5",
        ...(projectId ? { projectId } : {}),
      }),
    );
    await db
      .update(workOrderTable)
      .set({ status })
      .where(eq(workOrderTable.id, order.id));
    const [first] = await db
      .select()
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(workOrderOperationTable.position)
      .limit(1);
    const id = first?.id ?? "";
    await db
      .update(workOrderOperationTable)
      .set({ instructionVersionId: versionId, instructionRequired: required })
      .where(eq(workOrderOperationTable.id, id));
    return { id, orderId: order.id, taskId: order.taskId };
  };

  const file = async (
    recordType: "work_instruction" | "work_instruction_run",
    recordId: string,
    name = "photo.png",
    mimeType = "image/png",
  ) =>
    (
      await storeRecordFile({
        workspaceId,
        recordType,
        recordId,
        fileName: name,
        mimeType,
        bytes: PNG,
        actorId: owner.id,
      })
    ).fileId;

  return {
    ...scene,
    owner,
    admin,
    member,
    viewer,
    guest,
    operator,
    stranger,
    hidden,
    app,
    request,
    ok,
    base,
    task,
    instruction,
    operation,
    file,
  };
}

export type InstructionScene = Awaited<ReturnType<typeof instructionScene>>;
