import { and, eq, isNull } from "drizzle-orm";
import { expect } from "vitest";
import db, { type schema } from "../../../apps/api/src/database";
import {
  itemMethodOperationTable,
  itemTable,
  timeEntryTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../../apps/api/src/database/schema";
import { createApp } from "../../../apps/api/src/index";
import { mockAuthenticatedSession } from "./auth";
import { productionScene } from "./production";

export type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
export type Json = Record<string, any>;

export async function ok(response: Response): Promise<Json> {
  const text = await response.text();
  expect([200, 201, 204], text).toContain(response.status);
  return text ? (JSON.parse(text) as Json) : {};
}

export async function refused(response: Response) {
  const text = await response.text();
  let body: Json = {};
  try {
    body = JSON.parse(text) as Json;
  } catch {
    // A plain message.
  }
  return {
    status: response.status,
    codes: ((body.problems ?? []) as Json[]).map((entry) => entry.code),
    text,
  };
}

/**
 * A released order for 10 brackets: Cut on the saw, then Weld and Paint
 * side by side. Requests go through the real routes.
 */
export async function floorScene(
  options: { quantity?: string; serial?: boolean } = {},
) {
  const base = await productionScene({
    apps: options.serial ? ["lots"] : [],
  });
  const { workspaceId, user: owner } = base;
  await db
    .update(workspaceAppTable)
    .set({ enabled: true })
    .where(eq(workspaceAppTable.workspaceId, workspaceId));
  // Someone who works at operations and plans nothing.
  await db.insert(workspaceRoleTable).values({
    workspaceId,
    role: "operator",
    permission: JSON.stringify({
      workspace: ["read"],
      project: ["read"],
      task: ["read"],
      work_order: ["read", "report"],
    }),
  });
  const center = async (name: string) => {
    const [row] = await db
      .insert(workCenterTable)
      .values({ workspaceId, name, siteId: base.siteId })
      .returning();
    return row?.id ?? "";
  };
  const saw = await center("Saw");
  const laser = await center("Laser");
  await db
    .update(itemMethodOperationTable)
    .set({ workCenterId: saw })
    .where(eq(itemMethodOperationTable.name, "Cut"));
  if (options.serial) {
    await db
      .update(itemTable)
      .set({ tracking: "serial" })
      .where(eq(itemTable.id, base.itemId));
  }
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: Json,
    headers: Record<string, string> = {},
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const orders = `/production/${workspaceId}/orders`;
  const floor = `/production/${workspaceId}/floor`;
  const order = async (values: Json = {}) => {
    const created = await ok(
      await request(owner, "POST", orders, {
        itemId: base.itemId,
        quantity: options.quantity ?? "10",
        ...values,
      }),
    );
    await ok(
      await request(owner, "POST", `${orders}/${created.id}/release`, {
        acknowledgedWarnings: ["material_short", "item_not_released"],
      }),
    );
    const rows = await db
      .select({
        id: workOrderOperationTable.id,
        name: workOrderOperationTable.name,
      })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, created.id));
    const of = (name: string) =>
      rows.find((row) => row.name === name)?.id ?? "";
    return {
      id: created.id as string,
      taskId: created.taskId as string,
      number: created.number as string,
      cut: of("Cut"),
      weld: of("Weld"),
      paint: of("Paint"),
    };
  };
  /** A floor action of one operation: "start", "reports", "finish". */
  const act = (
    as: User,
    operationId: string,
    action: string,
    body: Json = {},
    headers?: Record<string, string>,
  ) =>
    request(
      as,
      "POST",
      `${floor}/operations/${operationId}/${action}`,
      body,
      headers,
    );
  const good = (as: User, operationId: string, quantity: string, body = {}) =>
    act(as, operationId, "reports", { kind: "good", quantity, ...body });
  const open = async (as: User, operationId: string) =>
    ok(await request(as, "GET", `${floor}/operations/${operationId}`));
  const plan = (operationId: string, body: Json, as: User = owner) =>
    request(as, "PATCH", `${floor}/operations/${operationId}/dispatch`, body);
  return {
    ...base,
    owner,
    saw,
    laser,
    request,
    orders,
    floor,
    order,
    first: await order(),
    act,
    good,
    open,
    plan,
  };
}

export async function operationRow(id: string) {
  const [row] = await db
    .select()
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.id, id));
  if (!row) throw new Error("operation");
  return row;
}

export async function orderRow(id: string) {
  const [row] = await db
    .select()
    .from(workOrderTable)
    .where(eq(workOrderTable.id, id));
  if (!row) throw new Error("order");
  return row;
}

/** The timers that run now, everyone's or one person's. */
export const running = (userId?: string) =>
  db
    .select()
    .from(timeEntryTable)
    .where(
      and(
        isNull(timeEntryTable.endTime),
        userId ? eq(timeEntryTable.userId, userId) : undefined,
      ),
    );
