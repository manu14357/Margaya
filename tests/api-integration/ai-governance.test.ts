import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  aiComplete,
  aiEmbed,
  resetAiGatewayState,
  setAiProviderFactory,
} from "../../apps/api/src/ai/gateway";
import { buildSystemPrompt } from "../../apps/api/src/ai/prompt";
import { setFakeResponder } from "../../apps/api/src/ai/provider/fake";
import { runAiRetention } from "../../apps/api/src/ai/retention";
import {
  saveWorkspaceAiSettings,
  type WorkspaceAiPatch,
} from "../../apps/api/src/ai/workspace-settings";
import db from "../../apps/api/src/database";
import {
  aiConversationTable,
  aiRunStepTable,
  aiRunTable,
  aiUsageTable,
  auditLogTable,
  workspaceAiSettingTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { draftScene } from "./helpers/drafts";

// AI governance for workspace admins: the provider and model allow-list and
// the stricter data routes (enforced where the gateway picks a destination),
// the retention clean-up job, and who may export the usage ledger.

type Scene = Awaited<ReturnType<typeof draftScene>>;

type SettingsJson = {
  workspace: {
    allowedProviders: string[] | null;
    allowedModels: string[] | null;
    dataRoutes: Record<string, string>;
    runRetentionDays: number | null;
    promptRetentionDays: number | null;
    conversationRetentionDays: number | null;
  };
  policy: {
    providers: { id: string; offered: boolean; allowed: boolean }[];
    models: { model: string; provider: string | null; allowed: boolean }[];
    routes: {
      dataTier: string;
      target: string;
      provider: string | null;
      model: string | null;
      blockedBy: string | null;
    }[];
    embeddingsAllowed: boolean | null;
  };
};

const AI_ENV = [
  "MARGAYA_AI_ENABLED",
  "MARGAYA_AI_PROVIDER",
  "MARGAYA_AI_LOCAL_BASE_URL",
  "MARGAYA_AI_LOCAL_MODEL",
  "MARGAYA_AI_STORE_PROMPTS",
] as const;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  resetAiGatewayState();
});

afterEach(() => {
  for (const name of AI_ENV) delete process.env[name];
  setFakeResponder(null);
  setAiProviderFactory(null);
});

async function scene() {
  process.env.MARGAYA_AI_ENABLED = "true";
  process.env.MARGAYA_AI_PROVIDER = "fake";
  const s = await draftScene();
  await saveWorkspaceAiSettings(s.workspaceId, { enabled: true }, s.owner.id);
  await saveWorkspaceAiSettings(
    s.outsiderWorkspaceId,
    { enabled: true },
    s.outsider.id,
  );
  return s;
}

const settingsPath = (s: Scene) => `/ai/settings?workspaceId=${s.workspaceId}`;

const patch = (s: Scene, body: Record<string, unknown>, user = s.owner) =>
  s.as(user)("PATCH", "/ai/settings", { workspaceId: s.workspaceId, ...body });

const save = (s: Scene, body: WorkspaceAiPatch) =>
  saveWorkspaceAiSettings(s.workspaceId, body, s.owner.id);

function call(
  s: Scene,
  extra: Record<string, unknown> = {},
  workspaceId = s.workspaceId,
  userId = s.mia.id,
) {
  return aiComplete({
    workspaceId,
    userId,
    feature: "summarize",
    tier: "fast",
    system: buildSystemPrompt({ instructions: "Summarize.", locale: "en-US" }),
    messages: [{ role: "user", content: "Hello there" }],
    ...extra,
  });
}

const usageRows = (workspaceId: string) =>
  db
    .select()
    .from(aiUsageTable)
    .where(eq(aiUsageTable.workspaceId, workspaceId));

const DAY_MS = 86_400_000;
const NOW = new Date("2026-11-20T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

describe("governance settings", () => {
  it("start with no narrowing and nothing cleaned up", async () => {
    const s = await scene();
    const settings = await s.ok<SettingsJson>(s.owner, "GET", settingsPath(s));
    expect(settings.workspace).toMatchObject({
      allowedProviders: null,
      allowedModels: null,
      dataRoutes: {},
      runRetentionDays: null,
      promptRetentionDays: null,
      conversationRetentionDays: null,
    });
    expect(settings.policy.providers).toEqual([
      { id: "fake", offered: true, allowed: true },
    ]);
    expect(settings.policy.models.map((row) => row.model)).toEqual(
      expect.arrayContaining(["fake-fast", "fake-balanced", "fake-deep"]),
    );
    expect(settings.policy.models.every((row) => row.allowed)).toBe(true);
    expect(
      settings.policy.routes.find((row) => row.dataTier === "private"),
    ).toMatchObject({
      target: "cloud",
      provider: "fake",
      model: "fake-balanced",
      blockedBy: null,
    });
    // The instance sends restricted data to a local model, and has none.
    expect(
      settings.policy.routes.find((row) => row.dataTier === "restricted"),
    ).toMatchObject({ target: "local", blockedBy: "no_local_model" });
  });

  it("are for ai:manage only and recorded in the audit log", async () => {
    const s = await scene();
    const body = { allowedProviders: ["fake"], runRetentionDays: 30 };
    expect((await patch(s, body, s.mia)).status).toBe(403);
    expect((await patch(s, body, s.vic)).status).toBe(403);
    expect((await patch(s, body, s.outsider)).status).toBe(403);
    expect((await s.as(s.mia)("GET", settingsPath(s))).status).toBe(403);
    const [untouched] = await db
      .select()
      .from(workspaceAiSettingTable)
      .where(eq(workspaceAiSettingTable.workspaceId, s.workspaceId));
    expect(untouched?.allowedProviders).toBeNull();
    expect(untouched?.runRetentionDays).toBeNull();

    const saved = await patch(s, body, s.ada);
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as SettingsJson).workspace).toMatchObject({
      allowedProviders: ["fake"],
      runRetentionDays: 30,
    });
    const audit = await db
      .select()
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.workspaceId, s.workspaceId),
          eq(auditLogTable.action, "ai.settings_updated"),
        ),
      );
    expect(audit.at(-1)?.metadata).toMatchObject({
      fields: ["allowedProviders", "runRetentionDays"],
      allowedProviders: ["fake"],
      runRetentionDays: 30,
    });
  });

  it("only accept values that narrow", async () => {
    const s = await scene();
    // "cloud" would loosen an instance that keeps a tier local.
    expect((await patch(s, { dataRoutes: { private: "cloud" } })).status).toBe(
      400,
    );
    expect((await patch(s, { allowedProviders: [] })).status).toBe(400);
    expect((await patch(s, { allowedProviders: ["someone"] })).status).toBe(
      400,
    );
    expect((await patch(s, { allowedModels: [] })).status).toBe(400);
    expect((await patch(s, { runRetentionDays: 0 })).status).toBe(400);
    expect((await patch(s, { promptRetentionDays: 1.5 })).status).toBe(400);
    // A local route needs the instance's local model.
    expect(
      (await patch(s, { dataRoutes: { restricted: "local" } })).status,
    ).toBe(409);
    process.env.MARGAYA_AI_LOCAL_BASE_URL = "http://127.0.0.1:9/v1";
    process.env.MARGAYA_AI_LOCAL_MODEL = "llama";
    const saved = await patch(s, {
      dataRoutes: { private: "local", restricted: "blocked" },
    });
    expect(saved.status).toBe(200);
    const settings = (await saved.json()) as SettingsJson;
    expect(settings.workspace.dataRoutes).toEqual({
      private: "local",
      restricted: "blocked",
    });
    expect(
      settings.policy.routes.map((row) => [
        row.dataTier,
        row.target,
        row.provider,
        row.blockedBy,
      ]),
    ).toEqual([
      ["public", "cloud", "fake", null],
      ["private", "local", "local", null],
      ["restricted", "blocked", null, "workspace"],
    ]);
    // null and {} take the narrowing away again.
    const cleared = await patch(s, { dataRoutes: {}, allowedModels: null });
    expect(((await cleared.json()) as SettingsJson).workspace).toMatchObject({
      dataRoutes: {},
      allowedModels: null,
    });
  });
});

describe("the allow-list in the gateway", () => {
  it("refuses a call to a provider the workspace does not allow", async () => {
    const s = await scene();
    let providerCalls = 0;
    setFakeResponder(() => {
      providerCalls += 1;
      return { text: "Fine." };
    });
    await save(s, { allowedProviders: ["anthropic"] });
    await expect(call(s)).rejects.toMatchObject({ code: "AI_ROUTE_BLOCKED" });
    expect(providerCalls).toBe(0);
    expect(await usageRows(s.workspaceId)).toHaveLength(0);

    // Another workspace keeps its own policy.
    await expect(
      call(s, {}, s.outsiderWorkspaceId, s.outsider.id),
    ).resolves.toMatchObject({ text: "Fine." });

    await save(s, { allowedProviders: ["anthropic", "fake"] });
    await expect(call(s)).resolves.toMatchObject({ text: "Fine." });
    expect(providerCalls).toBe(2);
  });

  it("keeps calls on the listed models", async () => {
    const s = await scene();
    await save(s, { allowedModels: ["fake-balanced"] });
    // A fast call uses the listed model instead of the fast one.
    await call(s);
    const [row] = await usageRows(s.workspaceId);
    expect(row).toMatchObject({ provider: "fake", model: "fake-balanced" });

    await save(s, { allowedModels: ["a-model-the-server-does-not-have"] });
    await expect(call(s)).rejects.toMatchObject({ code: "AI_ROUTE_BLOCKED" });
    expect(await usageRows(s.workspaceId)).toHaveLength(1);
  });

  it("covers embeddings and the connection test", async () => {
    const s = await scene();
    const embed = () =>
      aiEmbed({
        workspaceId: s.workspaceId,
        userId: s.mia.id,
        texts: ["login timeout"],
        dataTier: "private",
      });
    await expect(embed()).resolves.toMatchObject({ model: "fake-embedding" });
    await save(s, { allowedModels: ["fake-fast"] });
    await expect(embed()).rejects.toMatchObject({ code: "AI_ROUTE_BLOCKED" });

    await save(s, { allowedModels: null, allowedProviders: ["local"] });
    await expect(embed()).rejects.toMatchObject({ code: "AI_ROUTE_BLOCKED" });
    const test = await s.ok<{ ok: boolean; code: string | null }>(
      s.owner,
      "POST",
      "/ai/settings/test",
      { workspaceId: s.workspaceId },
    );
    expect(test).toMatchObject({ ok: false, code: "AI_ROUTE_BLOCKED" });
    const settings = await s.ok<SettingsJson>(s.owner, "GET", settingsPath(s));
    expect(settings.policy.embeddingsAllowed).toBe(false);
    expect(settings.policy.providers).toEqual([
      { id: "fake", offered: true, allowed: false },
      { id: "local", offered: false, allowed: true },
    ]);
  });

  it("refuses data a workspace's data route blocks", async () => {
    const s = await scene();
    await save(s, { dataRoutes: { private: "blocked" } });
    await expect(call(s)).rejects.toMatchObject({ code: "AI_ROUTE_BLOCKED" });
    await expect(call(s, { dataTier: "public" })).resolves.toMatchObject({
      meta: { dataTier: "public", model: "fake-fast" },
    });
  });
});

describe("the retention job", () => {
  async function insertRun(
    s: Scene,
    values: {
      createdAt: Date;
      status?: "succeeded" | "failed" | "running" | "awaiting_approval";
      workspaceId?: string;
      prompt?: string;
    },
  ) {
    const ours = !values.workspaceId || values.workspaceId === s.workspaceId;
    const [run] = await db
      .insert(aiRunTable)
      .values({
        workspaceId: values.workspaceId ?? s.workspaceId,
        projectId: ours ? s.web.project.id : null,
        principalUserId: ours ? s.mia.id : s.outsider.id,
        trigger: "manual",
        status: values.status ?? "succeeded",
        input: { prompt: values.prompt ?? "Summarize the zebracorn plan" },
        outputSummary: "Done.",
        createdAt: values.createdAt,
        finishedAt: values.createdAt,
      })
      .returning();
    if (!run) throw new Error("Failed to create run");
    await db.insert(aiRunStepTable).values([
      {
        runId: run.id,
        seq: 1,
        kind: "model",
        resultStatus: "ok",
        outputText: "The zebracorn plan says...",
      },
      {
        runId: run.id,
        seq: 2,
        kind: "tool",
        toolName: "comment",
        resultStatus: "applied",
        args: { text: "ok" },
      },
    ]);
    return run.id;
  }

  const runRow = async (id: string) =>
    (await db.select().from(aiRunTable).where(eq(aiRunTable.id, id)))[0] ??
    null;
  const stepsOf = (id: string) =>
    db
      .select()
      .from(aiRunStepTable)
      .where(eq(aiRunStepTable.runId, id))
      .orderBy(aiRunStepTable.seq);

  async function insertConversation(
    s: Scene,
    updatedAt: Date,
    extra: { pinned?: boolean; workspaceId?: string; userId?: string } = {},
  ) {
    const [row] = await db
      .insert(aiConversationTable)
      .values({
        workspaceId: extra.workspaceId ?? s.workspaceId,
        userId: extra.userId ?? s.mia.id,
        title: "What is due?",
        pinned: extra.pinned ?? false,
        turns: [{ question: "What is due?", answer: "Two tasks." }],
        createdAt: updatedAt,
        updatedAt,
      })
      .returning();
    if (!row) throw new Error("Failed to create conversation");
    return row.id;
  }

  const conversationIds = async () =>
    (await db.select({ id: aiConversationTable.id }).from(aiConversationTable))
      .map((row) => row.id)
      .sort();

  it("keeps everything until an admin sets a period", async () => {
    const s = await scene();
    const run = await insertRun(s, { createdAt: daysAgo(900) });
    const conversation = await insertConversation(s, daysAgo(900));
    expect(await runAiRetention(NOW)).toEqual({
      degraded: false,
      runsDeleted: 0,
      promptsCleared: 0,
      conversationsDeleted: 0,
    });
    expect((await runRow(run))?.input).toEqual({
      prompt: "Summarize the zebracorn plan",
    });
    expect(await stepsOf(run)).toHaveLength(2);
    expect(await conversationIds()).toEqual([conversation]);
  });

  it("deletes finished runs older than the period, in this workspace only", async () => {
    const s = await scene();
    const old = await insertRun(s, { createdAt: daysAgo(40) });
    const oldFailed = await insertRun(s, {
      createdAt: daysAgo(31),
      status: "failed",
    });
    const oldWaiting = await insertRun(s, {
      createdAt: daysAgo(40),
      status: "awaiting_approval",
    });
    const recent = await insertRun(s, { createdAt: daysAgo(29) });
    const elsewhere = await insertRun(s, {
      createdAt: daysAgo(400),
      workspaceId: s.outsiderWorkspaceId,
    });
    await save(s, { runRetentionDays: 30 });

    // Small batches still finish the work within one pass.
    const outcome = await runAiRetention(NOW, { batch: 1, budgetMs: 60_000 });
    expect(outcome).toMatchObject({ degraded: false, runsDeleted: 2 });
    expect(await runRow(old)).toBeNull();
    expect(await runRow(oldFailed)).toBeNull();
    expect(await stepsOf(old)).toHaveLength(0);
    expect(await runRow(oldWaiting)).not.toBeNull();
    expect(await runRow(recent)).not.toBeNull();
    expect(await stepsOf(recent)).toHaveLength(2);
    expect(await runRow(elsewhere)).not.toBeNull();
    expect((await runAiRetention(NOW)).runsDeleted).toBe(0);
  });

  it("stops when its time budget is used up", async () => {
    const s = await scene();
    const old = await insertRun(s, { createdAt: daysAgo(40) });
    await save(s, { runRetentionDays: 30 });
    const outcome = await runAiRetention(NOW, { batch: 100, budgetMs: 0 });
    expect(outcome.runsDeleted).toBe(0);
    expect(await runRow(old)).not.toBeNull();
  });

  it("clears stored prompts but keeps the run", async () => {
    const s = await scene();
    const old = await insertRun(s, { createdAt: daysAgo(10) });
    const older = await insertRun(s, { createdAt: daysAgo(20) });
    const working = await insertRun(s, {
      createdAt: daysAgo(9),
      status: "running",
    });
    const afterWorking = await insertRun(s, { createdAt: daysAgo(8) });
    const recent = await insertRun(s, { createdAt: daysAgo(3) });
    const elsewhere = await insertRun(s, {
      createdAt: daysAgo(400),
      workspaceId: s.outsiderWorkspaceId,
    });
    await save(s, { promptRetentionDays: 7 });

    const first = await runAiRetention(NOW, { batch: 1, budgetMs: 60_000 });
    expect(first).toMatchObject({ runsDeleted: 0, promptsCleared: 2 });
    for (const id of [old, older]) {
      const row = await runRow(id);
      expect(row).toMatchObject({ input: null, outputSummary: "Done." });
      const steps = await stepsOf(id);
      expect(steps.map((step) => step.outputText)).toEqual([null, null]);
      // The log of what the run did stays.
      expect(steps[1]).toMatchObject({
        toolName: "comment",
        args: { text: "ok" },
      });
    }
    // A run that is still working keeps its request; the pass waits for it.
    expect((await runRow(working))?.input).not.toBeNull();
    expect((await runRow(afterWorking))?.input).not.toBeNull();
    expect((await runRow(recent))?.input).not.toBeNull();
    expect((await runRow(elsewhere))?.input).not.toBeNull();
    expect((await stepsOf(elsewhere))[0]?.outputText).not.toBeNull();

    // Nothing new: a second pass clears nothing.
    expect((await runAiRetention(NOW)).promptsCleared).toBe(0);

    // Once the run ends, the pass picks up where it stopped.
    await db
      .update(aiRunTable)
      .set({ status: "succeeded" })
      .where(eq(aiRunTable.id, working));
    expect((await runAiRetention(NOW)).promptsCleared).toBe(2);
    expect((await runRow(working))?.input).toBeNull();
    expect((await runRow(afterWorking))?.input).toBeNull();
    expect((await runRow(recent))?.input).not.toBeNull();

    // Later the recent run ages past the period too.
    const later = new Date(NOW.getTime() + 5 * DAY_MS);
    expect((await runAiRetention(later)).promptsCleared).toBe(1);
    expect((await runRow(recent))?.input).toBeNull();
    const [setting] = await db
      .select()
      .from(workspaceAiSettingTable)
      .where(eq(workspaceAiSettingTable.workspaceId, s.workspaceId));
    expect(setting?.promptsClearedTo?.getTime()).toBe(
      later.getTime() - 7 * DAY_MS,
    );
  });

  it("deletes stored conversations nobody touched within the period", async () => {
    const s = await scene();
    const stale = await insertConversation(s, daysAgo(91));
    const stalePinned = await insertConversation(s, daysAgo(200), {
      pinned: true,
    });
    const fresh = await insertConversation(s, daysAgo(89));
    const elsewhere = await insertConversation(s, daysAgo(500), {
      workspaceId: s.outsiderWorkspaceId,
      userId: s.outsider.id,
    });
    await save(s, { conversationRetentionDays: 90 });
    const outcome = await runAiRetention(NOW, { batch: 1, budgetMs: 60_000 });
    expect(outcome).toMatchObject({ conversationsDeleted: 2 });
    const left = await conversationIds();
    expect(left).toEqual([fresh, elsewhere].sort());
    expect(left).not.toContain(stale);
    expect(left).not.toContain(stalePinned);
  });
});

describe("the usage export", () => {
  it("is for ai:manage, stays inside the workspace and has no prompt text", async () => {
    const s = await scene();
    setFakeResponder(() => ({ text: "The zebracorn answer." }));
    await call(s, {
      messages: [{ role: "user", content: "Tell me about the zebracorn" }],
    });
    await call(s, {}, s.outsiderWorkspaceId, s.outsider.id);
    const path = (workspaceId: string, range = "") =>
      `/ai/usage/export?workspaceId=${workspaceId}${range}`;

    for (const admin of [s.owner, s.ada]) {
      const response = await s.as(admin)("GET", path(s.workspaceId));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/csv");
      const csv = await response.text();
      expect(csv).toContain(
        '"day","feature","provider","model","user_id","user","calls","input_tokens","output_tokens","cost_usd","app"',
      );
      expect(csv).toContain('"summarize","fake","fake-fast"');
      expect(csv).toContain('"Mia"');
      expect(csv).not.toContain("zebracorn");
      // Only this workspace's rows.
      expect(csv).not.toContain('"Oz"');
      expect(csv.trim().split("\n")).toHaveLength(2);
    }

    // Members and viewers may not export.
    expect((await s.as(s.mia)("GET", path(s.workspaceId))).status).toBe(403);
    expect((await s.as(s.vic)("GET", path(s.workspaceId))).status).toBe(403);
    // An admin of another workspace is refused by the workspace check, with
    // the answer a workspace that does not exist gets.
    const outsider = await s.as(s.outsider)("GET", path(s.workspaceId));
    expect(outsider.status).toBe(403);
    expect(await outsider.text()).not.toContain("fake-fast");
    expect(
      (await s.as(s.outsider)("GET", path("no-such-workspace"))).status,
    ).toBe(403);

    // A date range bounds the rows.
    const past = await s.as(s.owner)(
      "GET",
      path(s.workspaceId, "&from=2020-01-01&to=2020-01-31"),
    );
    expect(past.status).toBe(200);
    expect((await past.text()).trim().split("\n")).toHaveLength(1);
    const tooLong = await s.as(s.owner)(
      "GET",
      path(s.workspaceId, "&from=2020-01-01&to=2022-01-01"),
    );
    expect(tooLong.status).toBe(400);
  });
});
