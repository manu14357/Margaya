import { and, eq } from "drizzle-orm";
import { expect } from "vitest";
import db, { type schema } from "../../../apps/api/src/database";
import {
  itemTable,
  supplierTable,
  taskApprovalRequestTable,
  unitTable,
  workspaceAppTable,
} from "../../../apps/api/src/database/schema";
import { createApp } from "../../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./auth";
import { addWorkspaceMember, createWorkspaceMember } from "./fixtures";

export type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: an answer read as plain JSON
export type Json = Record<string, any>;

/** A workspace with Items and Purchasing on, people, items and suppliers. */
export async function purchasingScene({
  apps = ["items", "purchasing"] as string[],
} = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const { user: stranger } = await createWorkspaceMember({ role: "owner" });
  for (const appKey of apps) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const unitId = unit?.id ?? "";
  const item = async (number: string) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `${number} name`,
        unitId,
      })
      .returning();
    return row?.id ?? "";
  };
  const supplier = async (
    name: string,
    values: Partial<typeof supplierTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(supplierTable)
      .values({
        workspaceId,
        number: `SU-${name}`,
        name,
        currency: "USD",
        email: `${name.toLowerCase()}@supplier.example`,
        status: "active",
        ...values,
      })
      .returning();
    return row?.id ?? "";
  };
  const { app } = createApp();
  const request = async (
    as: User | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    if (as) mockAuthenticatedSession(as);
    else mockAnonymousSession();
    const res = await app.request(`/api${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text, headers: res.headers };
  };
  const ok = async (...args: Parameters<typeof request>) => {
    const res = await request(...args);
    expect(res.status, res.text).toBeLessThan(300);
    return res.json;
  };
  return {
    owner,
    member,
    viewer,
    stranger,
    workspace,
    workspaceId,
    unitId,
    item,
    supplier,
    request,
    ok,
    p: `/purchasing/${workspaceId}`,
  };
}
export type PurchasingScene = Awaited<ReturnType<typeof purchasingScene>>;

/** The token at the end of a share link. */
export const tokenOf = (url: string) => url.split("/").at(-1) ?? "";

/** `as` approves the request that waits on a task. */
export async function approveTask(
  s: PurchasingScene,
  as: User,
  taskId: string,
) {
  const [request] = await db
    .select({ id: taskApprovalRequestTable.id })
    .from(taskApprovalRequestTable)
    .where(
      and(
        eq(taskApprovalRequestTable.taskId, taskId),
        eq(taskApprovalRequestTable.status, "pending"),
      ),
    );
  return s.ok(as, "POST", `/task-approval/task/${taskId}/decision`, {
    requestId: request?.id,
    decision: "approved",
  });
}
