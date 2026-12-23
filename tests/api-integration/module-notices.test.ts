import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { notificationEmailQueueTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { notifySystem } from "../../apps/api/src/notification/system";
import { flushNotificationEmails } from "../../apps/api/src/notification-email/flush";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

// Switching a module's notices off: nothing in the inbox, so nothing by
// email or push either; other modules and what waits for a person go on.

const { sendEmail, sendPush } = vi.hoisted(() => ({
  sendEmail: vi.fn(async () => ({ success: true })),
  sendPush: vi.fn(async () => undefined),
}));
vi.mock("@margaya/email", async (original) => ({
  ...(await original<object>()),
  sendNotificationEmail: sendEmail,
}));
vi.mock(
  "../../apps/api/src/notification-preferences/push",
  async (original) => ({
    ...(await original<object>()),
    sendPushToUser: sendPush,
  }),
);

beforeEach(async () => {
  await resetTestDatabase();
  sendEmail.mockClear();
  sendPush.mockClear();
  process.env.EMAIL_NOTIFICATION_BATCH_WINDOW_SECONDS = "0";
});
afterEach(() => {
  process.env.EMAIL_NOTIFICATION_BATCH_WINDOW_SECONDS = "0";
});

async function scene() {
  const { user, workspace } = await createWorkspaceMember({ role: "owner" });
  await db.insert(schema.userNotificationWorkspaceRuleTable).values({
    userId: user.id,
    workspaceId: workspace.id,
    isActive: true,
    emailEnabled: true,
  });
  mockAuthenticatedSession(user);
  const { app } = createApp();
  const put = (body: Record<string, unknown>) =>
    app.request("/api/notification-preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const notice = (type: string) =>
    notifySystem({
      userId: user.id,
      type,
      title: `Title ${type}`,
      content: "Text",
      eventData: { workspaceId: workspace.id },
      resourceId: workspace.id,
      resourceType: "workspace",
    });
  const inbox = async () =>
    (
      await db
        .select({ type: schema.notificationTable.type })
        .from(schema.notificationTable)
        .where(eq(schema.notificationTable.userId, user.id))
    )
      .map((row) => row.type)
      .sort();
  return { user, workspace, app, put, notice, inbox };
}

describe("module notice switches", () => {
  it("keeps every notice for a person saved before the switches existed", async () => {
    const s = await scene();
    // A row as an older version wrote it: without the new column.
    await db.execute(
      sql`insert into user_notification_preference (id, user_id, email_enabled) values ('old', ${s.user.id}, true)`,
    );
    await s.notice("sales_order_late");
    expect(await s.inbox()).toEqual(["sales_order_late"]);
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    const saved = await (
      await s.app.request("/api/notification-preferences")
    ).json();
    expect(saved.mutedModules).toEqual([]);
  });

  it("silences one module in the inbox, by email and by push, and no other", async () => {
    const s = await scene();
    const response = await s.put({
      emailEnabled: true,
      mutedModules: ["sales", "sales"],
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect((await response.json()).mutedModules).toEqual(["sales"]);

    expect(await s.notice("sales_order_late")).toBeNull();
    expect(await s.notice("purchase_order_late")).not.toBeNull();
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(sendPush).toHaveBeenCalledTimes(1));
    expect(await s.inbox()).toEqual(["purchase_order_late"]);

    // Back on, and saving something else leaves the list alone.
    await s.put({ mutedModules: ["lots"] });
    expect(
      (await (await s.put({ digestHour: 9 })).json()).mutedModules,
    ).toEqual(["lots"]);
    expect(await s.notice("sales_order_late")).not.toBeNull();
  });

  it("still sends what waits for the person", async () => {
    const s = await scene();
    await s.put({ mutedModules: ["purchasing", "people", "quality"] });
    for (const type of [
      "supplier_approval_requested",
      "time_week_submitted",
      "time_week_returned",
      "document_to_read",
      "gauge_failed",
    ]) {
      expect(await s.notice(type), type).not.toBeNull();
    }
    expect(await s.notice("gauge_due")).toBeNull();
  });

  it("drops a queued email when the module is switched off meanwhile", async () => {
    process.env.EMAIL_NOTIFICATION_BATCH_WINDOW_SECONDS = "300";
    const s = await scene();
    await s.put({ emailEnabled: true });
    await s.notice("sales_order_late");
    await vi.waitFor(async () =>
      expect(await db.select().from(notificationEmailQueueTable)).toHaveLength(
        1,
      ),
    );
    await s.put({ mutedModules: ["sales"] });
    await flushNotificationEmails(new Date(Date.now() + 301_000));
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses a module that sends no notices", async () => {
    const s = await scene();
    for (const module of ["costing", "nope"]) {
      expect((await s.put({ mutedModules: [module] })).status).toBe(400);
    }
  });
});
