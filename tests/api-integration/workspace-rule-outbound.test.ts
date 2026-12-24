import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  integrationTable,
  webhookDeliveryTable,
  workspaceAppTable,
  workspaceAutomationRunTable,
  workspaceWebhookTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  forgetWorkspaceRules,
  settleWorkspaceRuleRuns,
} from "../../apps/api/src/workspace-rule/engine";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Rule actions that leave the instance: a line to a project's chat
// integration and a delivery on a workspace webhook. Rules name the
// destination; URLs, tokens and secrets never show.

type User = typeof schema.userTable.$inferSelect;

const SLACK_URL = "https://hooks.slack.com/services/T000/B000/secretpart9";

beforeEach(async () => {
  await resetTestDatabase();
  forgetWorkspaceRules();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const { project } = await createProjectFixture({
    workspaceId: workspace.id,
    slug: "plant",
  });
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "quality",
    enabled: true,
    enabledBy: owner.id,
  });
  const [chat] = await db
    .insert(integrationTable)
    .values({
      projectId: project.id,
      type: "slack",
      config: JSON.stringify({ webhookUrl: SLACK_URL }),
      isActive: true,
    })
    .returning();
  const [hook] = await db
    .insert(workspaceWebhookTable)
    .values({
      workspaceId: workspace.id,
      name: "ERP",
      url: "https://erp.example.test/margaya?token=hidden",
      secretCiphertext: "sealed",
      secretLast4: "abcd",
    })
    .returning();
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const rules = `/workspace-automation/${workspace.id}`;
  const openIssue = async () => {
    const response = await request(
      owner,
      "POST",
      `/quality/workspace/${workspace.id}/issues`,
      { projectId: project.id, title: "Burr on flange" },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const issue = (await response.json()) as { id: string; number: string };
    await settleWorkspaceRuleRuns();
    return issue;
  };
  return {
    owner,
    member,
    workspace,
    project,
    chatId: chat?.id ?? "",
    hookId: hook?.id ?? "",
    request,
    rules,
    openIssue,
  };
}

describe("rule destinations", () => {
  it("lists chats and webhooks without URLs or secrets, for admins only", async () => {
    const s = await scene();
    const response = await s.request(s.owner, "GET", `${s.rules}/destinations`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("secretpart9");
    expect(text).not.toContain("token=hidden");
    expect(text).not.toContain("sealed");
    const body = JSON.parse(text) as {
      chats: { id: string; type: string }[];
      webhooks: { id: string; host: string }[];
    };
    expect(body.chats).toEqual([
      expect.objectContaining({ id: s.chatId, type: "slack" }),
    ]);
    expect(body.webhooks).toEqual([
      expect.objectContaining({ id: s.hookId, host: "erp.example.test" }),
    ]);

    const denied = await s.request(s.member, "GET", `${s.rules}/destinations`);
    expect(denied.status).toBe(403);
  });

  it("refuses a rule naming a chat or webhook that isn't there", async () => {
    const s = await scene();
    for (const action of [
      { type: "post_to_chat", integrationId: "nope" },
      { type: "send_webhook", webhookId: "nope" },
    ]) {
      const response = await s.request(s.owner, "POST", s.rules, {
        name: "Tell outside",
        trigger: { type: "quality_issue_created" },
        actions: [action],
      });
      expect(response.status, JSON.stringify(action)).toBe(400);
    }
  });
});

describe("outbound rule actions", () => {
  it("posts to the chat and queues a webhook delivery when the rule runs", async () => {
    const s = await scene();
    const sent: { url: string; body: string }[] = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://hooks.slack.com/")) {
        sent.push({ url, body: String(init?.body ?? "") });
        return new Response("ok", { status: 200 });
      }
      return realFetch(input, init);
    });
    const created = await s.request(s.owner, "POST", s.rules, {
      name: "Tell outside",
      trigger: { type: "quality_issue_created" },
      actions: [
        {
          type: "post_to_chat",
          integrationId: s.chatId,
          message: "New NCR {{record.number}}",
        },
        { type: "send_webhook", webhookId: s.hookId },
      ],
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const rule = (await created.json()) as { id: string };
    expect(JSON.stringify(rule)).not.toContain("secretpart9");

    const issue = await s.openIssue();
    // The project's own Slack plugin may announce the NCR's task as well.
    const ours = sent.filter((one) => one.body.includes("New NCR"));
    expect(ours).toHaveLength(1);
    expect(JSON.parse(ours[0]?.body ?? "{}")).toEqual({
      text: `New NCR ${issue.number}`,
    });

    const [delivery] = await db
      .select()
      .from(webhookDeliveryTable)
      .where(
        and(
          eq(webhookDeliveryTable.webhookId, s.hookId),
          // The hook may hear of the NCR's task as well.
          eq(webhookDeliveryTable.event, "automation.rule_fired"),
        ),
      );
    expect(delivery?.event).toBe("automation.rule_fired");
    const envelope = JSON.parse(delivery?.body ?? "{}") as {
      data: { record: { number: string; title: string }; rule: unknown };
    };
    expect(envelope.data.record).toMatchObject({
      number: issue.number,
      title: "Burr on flange",
    });
    expect(envelope.data.rule).toEqual({ id: rule.id, name: "Tell outside" });

    const [run] = await db
      .select()
      .from(workspaceAutomationRunTable)
      .where(eq(workspaceAutomationRunTable.ruleId, rule.id));
    expect(run?.outcome).toBe("success");
  });

  it("logs a fixed code, never the address, when the chat is gone", async () => {
    const s = await scene();
    const created = await s.request(s.owner, "POST", s.rules, {
      name: "Tell outside",
      trigger: { type: "quality_issue_created" },
      actions: [{ type: "post_to_chat", integrationId: s.chatId }],
    });
    expect(created.status).toBe(200);
    await db
      .update(integrationTable)
      .set({ isActive: false })
      .where(eq(integrationTable.id, s.chatId));
    await s.openIssue();
    const [run] = await db.select().from(workspaceAutomationRunTable);
    const logged = JSON.stringify(run);
    expect(logged).toContain("CHAT_OFF");
    expect(logged).not.toContain("hooks.slack.com");
  });
});

describe("trying a rule on a record", () => {
  it("shows what each step would do and changes or sends nothing", async () => {
    const s = await scene();
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://hooks.slack.com/")) {
        sent.push(url);
        return new Response("ok", { status: 200 });
      }
      return realFetch(input, init);
    });
    const issue = await s.openIssue();
    // The NCR and its task each queue a delivery of their own, a moment later.
    await vi.waitFor(async () =>
      expect(await db.select().from(webhookDeliveryTable)).toHaveLength(2),
    );
    sent.length = 0;
    const deliveriesBefore = await db.select().from(webhookDeliveryTable);

    const response = await s.request(s.owner, "POST", `${s.rules}/test`, {
      name: "Tell outside",
      trigger: { type: "quality_issue_created" },
      actions: [
        {
          type: "post_to_chat",
          integrationId: s.chatId,
          message: "New NCR {{record.number}}",
        },
        { type: "send_webhook", webhookId: "gone" },
        { type: "set_task_status", columnName: "No such column" },
      ],
      record: issue.number.toLowerCase(),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const body = (await response.json()) as {
      record: { id: string; number: string; title: string };
      blocked: string | null;
      steps: {
        type: string;
        status: string;
        error?: string;
        preview?: string;
      }[];
    };
    expect(body.blocked).toBeNull();
    expect(body.record).toMatchObject({
      id: issue.id,
      number: issue.number,
      title: "Burr on flange",
    });
    expect(body.steps).toEqual([
      expect.objectContaining({
        type: "post_to_chat",
        status: "would_run",
        preview: `New NCR ${issue.number}`,
      }),
      expect.objectContaining({
        type: "send_webhook",
        status: "would_fail",
        error: "WEBHOOK_NOT_FOUND",
      }),
      expect.objectContaining({
        type: "set_task_status",
        status: "would_fail",
        error: "COLUMN_NOT_FOUND",
      }),
    ]);
    expect(sent).toEqual([]);
    expect(await db.select().from(webhookDeliveryTable)).toHaveLength(
      deliveriesBefore.length,
    );
    expect(await db.select().from(workspaceAutomationRunTable)).toEqual([]);
  });

  it("answers not found for a record of another type, or one the caller can't open, and refuses members", async () => {
    const s = await scene();
    const issue = await s.openIssue();
    const ask = (record: string, trigger = "quality_issue_created") =>
      s.request(s.owner, "POST", `${s.rules}/test`, {
        name: "Try",
        trigger: { type: trigger },
        actions: [{ type: "notify", userIds: [s.owner.id] }],
        record,
      });
    const missing = await (await ask("NCR-99999")).json();
    expect(missing).toEqual({
      record: null,
      blocked: "RECORD_NOT_FOUND",
      steps: [],
    });
    const otherType = await (
      await ask(issue.number, "maintenance_order_created")
    ).json();
    expect(otherType.blocked).toBe("RECORD_NOT_FOUND");

    const filtered = await s.request(s.owner, "POST", `${s.rules}/test`, {
      name: "Try",
      trigger: { type: "quality_issue_created", projectIds: ["elsewhere"] },
      actions: [{ type: "notify", userIds: [s.owner.id] }],
      record: issue.number,
    });
    expect((await filtered.json()).blocked).toBe("TRIGGER_FILTER");

    const denied = await s.request(s.member, "POST", `${s.rules}/test`, {
      name: "Try",
      trigger: { type: "quality_issue_created" },
      actions: [{ type: "notify", userIds: [s.owner.id] }],
      record: issue.number,
    });
    expect(denied.status).toBe(403);
  });
});
