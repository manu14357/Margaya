import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetAiGatewayState,
  setAiProviderFactory,
} from "../../apps/api/src/ai/gateway";
import { setFakeResponder } from "../../apps/api/src/ai/provider/fake";
import { saveWorkspaceAiSettings } from "../../apps/api/src/ai/workspace-settings";
import { drainAgentRuns, enqueueRun } from "../../apps/api/src/ai-agent/runner";
import db, { schema } from "../../apps/api/src/database";
import {
  activityTable,
  aiRunTable,
  auditLogTable,
  taskRelationTable,
  workspaceAiSettingTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { draftScene } from "./helpers/drafts";

// The workspace setting "hold changes that reach another project": off by
// default; on, an agent's change outside the project its run started in
// waits for approval, and chat Autopilot leaves such plans for review.

type Scene = Awaited<ReturnType<typeof draftScene>>;
type User = Scene["mia"];
type StepJson = {
  id: string;
  kind: string;
  toolName: string | null;
  status: string;
  change: Record<string, unknown> | null;
  otherProject: { name: string | null } | null;
  approval: { id: string; status: string; canDecide: boolean } | null;
};
type RunJson = {
  id: string;
  status: string;
  error: string | null;
  steps: StepJson[];
};

const AI_ENV = [
  "MARGAYA_AI_ENABLED",
  "MARGAYA_AI_PROVIDER",
  "MARGAYA_AI_USER_CONCURRENCY",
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

const marker = (tool: string, args: Record<string, unknown>) =>
  `[[fake:tool:${tool} ${JSON.stringify(args)}]]`;

async function scene() {
  process.env.MARGAYA_AI_ENABLED = "true";
  process.env.MARGAYA_AI_PROVIDER = "fake";
  process.env.MARGAYA_AI_USER_CONCURRENCY = "0";
  const s = await draftScene();
  await saveWorkspaceAiSettings(s.workspaceId, { enabled: true }, s.owner.id);
  const bot = await s.ok<{ id: string; userId: string }>(
    s.owner,
    "POST",
    "/ai/agents",
    { workspaceId: s.workspaceId, name: "Triage Bot", instructions: "Help." },
  );
  const newTask = (projectId: string, title: string) =>
    s.ok<{ id: string }>(s.mia, "POST", `/task/${projectId}`, {
      title,
      description: "",
      priority: "low",
      status: "to-do",
      assigneeIds: [],
    });
  // The run starts on the web task; the api task is in another project.
  const home = await newTask(s.web.project.id, "Fix login timeout");
  const away = await newTask(s.api.project.id, "Rotate tokens");
  return { s, bot, home, away };
}

const hold = (s: Scene, on = true) =>
  saveWorkspaceAiSettings(
    s.workspaceId,
    { holdCrossProjectWrites: on },
    s.owner.id,
  );

async function run(
  s: Scene,
  user: User,
  agentId: string,
  taskId: string,
  prompt: string,
): Promise<RunJson> {
  const started = await s.ok<{ id: string }>(
    user,
    "POST",
    `/ai/agents/${agentId}/runs`,
    { workspaceId: s.workspaceId, taskId, prompt },
  );
  await drainAgentRuns();
  return s.ok<RunJson>(
    user,
    "GET",
    `/ai/agents/runs/${started.id}?workspaceId=${s.workspaceId}`,
  );
}

const toolSteps = (r: RunJson) =>
  r.steps.filter((step) => step.kind === "tool");

const commentsOn = (taskId: string) =>
  db
    .select()
    .from(activityTable)
    .where(
      and(eq(activityTable.taskId, taskId), eq(activityTable.type, "comment")),
    );

const tasksIn = (projectId: string) =>
  db
    .select({ id: schema.taskTable.id, title: schema.taskTable.title })
    .from(schema.taskTable)
    .where(eq(schema.taskTable.projectId, projectId));

describe("holding agent changes that reach another project", () => {
  it("is off by default: a change in another project applies as before", async () => {
    const { s, bot, home, away } = await scene();
    const result = await run(
      s,
      s.mia,
      bot.id,
      home.id,
      `Copy it ${marker("add_comment", { task: away.id, body: "From web." })}`,
    );
    const [step] = toolSteps(result);
    expect(step).toMatchObject({ status: "applied", approval: null });
    // It still says where the change went.
    expect(step?.otherProject).toEqual({ name: s.api.project.name });
    expect(await commentsOn(away.id)).toHaveLength(1);
    expect(result.status).toBe("succeeded");
  });

  it("applies a change in the run's project and holds the one that leaves it", async () => {
    const { s, bot, home, away } = await scene();
    await hold(s);
    // One model turn asking for both comments, then a closing answer.
    let turn = 0;
    setFakeResponder(() => {
      turn += 1;
      return turn === 1
        ? {
            text: "",
            stop: "tool_use",
            toolCalls: [
              {
                id: "c1",
                name: "add_comment",
                input: { task: home.id, body: "On it." },
              },
              {
                id: "c2",
                name: "add_comment",
                input: { task: away.id, body: "Copied from web." },
              },
            ],
          }
        : { text: "Done." };
    });
    const result = await run(s, s.mia, bot.id, home.id, "Comment on both");
    const [same, other] = toolSteps(result);
    expect(same).toMatchObject({
      status: "applied",
      otherProject: null,
      approval: null,
    });
    expect(other).toMatchObject({
      status: "pending",
      otherProject: { name: s.api.project.name },
      approval: { status: "pending", canDecide: true },
    });
    expect(result.status).toBe("awaiting_approval");
    expect(await commentsOn(home.id)).toHaveLength(1);
    expect(await commentsOn(away.id)).toHaveLength(0);

    // The approval list says it too.
    const approvals = await s.ok<
      { id: string; otherProject: { name: string | null } | null }[]
    >(s.mia, "GET", `/ai/agents/approvals?workspaceId=${s.workspaceId}`);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]?.otherProject).toEqual({ name: s.api.project.name });

    // Approving applies it, with the approver's capped rights as before.
    const byAda = await s.as(s.ada)(
      "POST",
      `/ai/agents/approvals/${other?.approval?.id}/approve`,
      { workspaceId: s.workspaceId },
    );
    expect(byAda.status).toBe(403);
    await s.ok(
      s.mia,
      "POST",
      `/ai/agents/approvals/${other?.approval?.id}/approve`,
      { workspaceId: s.workspaceId },
    );
    const [comment] = await commentsOn(away.id);
    expect(comment?.content).toBe("Copied from web.");
    expect(comment?.userId).toBe(bot.userId);
    const after = await s.ok<RunJson>(
      s.mia,
      "GET",
      `/ai/agents/runs/${result.id}?workspaceId=${s.workspaceId}`,
    );
    expect(after.status).toBe("succeeded");
    expect(toolSteps(after)[1]?.status).toBe("applied");
  });

  it("holds new tasks and pages in another project, and links to a task there", async () => {
    const { s, bot, home, away } = await scene();
    await hold(s);

    const created = await run(
      s,
      s.mia,
      bot.id,
      home.id,
      marker("create_task", { project: "API", title: "Leaked notes" }),
    );
    expect(toolSteps(created)[0]).toMatchObject({
      status: "pending",
      otherProject: { name: s.api.project.name },
    });
    expect((await tasksIn(s.api.project.id)).map((task) => task.title)).toEqual(
      ["Rotate tokens"],
    );

    const page = await run(
      s,
      s.mia,
      bot.id,
      home.id,
      marker("create_page", {
        project: "API",
        title: "Notes",
        content: "Copied text.",
      }),
    );
    expect(toolSteps(page)[0]).toMatchObject({
      status: "pending",
      otherProject: { name: s.api.project.name },
    });

    // The link shows on both tasks, so it reaches the other project.
    const linked = await run(
      s,
      s.mia,
      bot.id,
      home.id,
      marker("link_tasks", {
        task: home.id,
        target: away.id,
        relation: "related",
      }),
    );
    expect(toolSteps(linked)[0]).toMatchObject({
      status: "pending",
      otherProject: { name: s.api.project.name },
    });
    expect(await db.select().from(taskRelationTable)).toHaveLength(0);

    // The same tools in the run's own project are not held.
    const local = await run(
      s,
      s.mia,
      bot.id,
      home.id,
      marker("create_task", { title: "Follow-up" }),
    );
    expect(toolSteps(local)[0]).toMatchObject({
      status: "applied",
      otherProject: null,
    });
  });

  it("changes nothing in a run that lost its project", async () => {
    const { s, bot, home } = await scene();
    await hold(s);
    const queued = await enqueueRun({
      workspaceId: s.workspaceId,
      projectId: s.web.project.id,
      taskId: home.id,
      agentId: bot.id,
      principalUserId: s.mia.id,
      trigger: "manual",
      prompt: marker("add_comment", { task: home.id, body: "Hi" }),
    });
    await db
      .update(aiRunTable)
      .set({ projectId: null })
      .where(eq(aiRunTable.id, queued?.id as string));
    await drainAgentRuns();
    const [row] = await db
      .select()
      .from(aiRunTable)
      .where(eq(aiRunTable.id, queued?.id as string));
    expect(row).toMatchObject({ status: "failed", error: "AGENT_GONE" });
    expect(await commentsOn(home.id)).toHaveLength(0);
  });

  it("is a setting for AI managers, recorded in the audit log", async () => {
    const { s } = await scene();
    const byMember = await s.as(s.mia)("PATCH", "/ai/settings", {
      workspaceId: s.workspaceId,
      holdCrossProjectWrites: true,
    });
    expect(byMember.status).toBe(403);

    await db
      .update(schema.projectTable)
      .set({ isPublic: true })
      .where(eq(schema.projectTable.id, s.api.project.id));
    type Settings = {
      workspace: { holdCrossProjectWrites: boolean };
      publicProjects: number;
    };
    const before = await s.ok<Settings>(
      s.ada,
      "GET",
      `/ai/settings?workspaceId=${s.workspaceId}`,
    );
    expect(before.workspace.holdCrossProjectWrites).toBe(false);
    expect(before.publicProjects).toBe(1);

    const after = await s.ok<Settings>(s.ada, "PATCH", "/ai/settings", {
      workspaceId: s.workspaceId,
      holdCrossProjectWrites: true,
    });
    expect(after.workspace.holdCrossProjectWrites).toBe(true);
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
      fields: ["holdCrossProjectWrites"],
      holdCrossProjectWrites: true,
    });
  });
});

describe("chat Autopilot with the setting on", () => {
  const commentPlan = (taskKey: string) => ({
    status: "proposal",
    summary: "Comment.",
    question: { text: "", options: [] },
    actions: [
      {
        op: "add_comment",
        title: `Comment on ${taskKey}`,
        detail: "",
        tempId: "",
        params: JSON.stringify({ taskId: taskKey, content: "Auto" }),
      },
    ],
  });
  const script = (value: unknown) =>
    setFakeResponder((request) =>
      request.jsonSchema ? { text: JSON.stringify(value) } : null,
    );
  type Plan = { autopilot?: { applied: boolean; reason?: string } };

  it("applies a plan in the chat's project and leaves others for review", async () => {
    const { s, home, away } = await scene();
    await db
      .update(workspaceAiSettingTable)
      .set({ allowAutopilot: true })
      .where(eq(workspaceAiSettingTable.workspaceId, s.workspaceId));
    await hold(s);
    const ask = (taskKey: string, projectId?: string) => {
      script(commentPlan(taskKey));
      return s.ok<Plan>(s.mia, "POST", "/ai/chat/plan", {
        workspaceId: s.workspaceId,
        ...(projectId ? { projectId } : {}),
        prompt: `Comment on ${taskKey}`,
        autopilot: true,
      });
    };

    const inProject = await ask("WEB-1", s.web.project.id);
    expect(inProject.autopilot).toEqual({ applied: true });
    expect(await commentsOn(home.id)).toHaveLength(1);

    const elsewhere = await ask("API-1", s.web.project.id);
    expect(elsewhere.autopilot).toEqual({
      applied: false,
      reason: "NEEDS_REVIEW",
    });
    expect(await commentsOn(away.id)).toHaveLength(0);

    // A chat about no project has no home: nothing applies unreviewed.
    const noProject = await ask("WEB-1");
    expect(noProject.autopilot).toEqual({
      applied: false,
      reason: "NEEDS_REVIEW",
    });
    expect(await commentsOn(home.id)).toHaveLength(1);

    // Off again: Autopilot behaves as before.
    await hold(s, false);
    const off = await ask("API-1", s.web.project.id);
    expect(off.autopilot).toEqual({ applied: true });
    expect(await commentsOn(away.id)).toHaveLength(1);
  });
});
