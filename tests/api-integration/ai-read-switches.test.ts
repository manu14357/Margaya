import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveAiScopeFor } from "../../apps/api/src/ai/context";
import {
  resetAiGatewayState,
  setAiProviderFactory,
} from "../../apps/api/src/ai/gateway";
import { setFakeResponder } from "../../apps/api/src/ai/provider/fake";
import { saveWorkspaceAiSettings } from "../../apps/api/src/ai/workspace-settings";
import {
  AGENT_TOOLS,
  type ToolContext,
} from "../../apps/api/src/ai-agent/tools";
import { taskHistoryLines } from "../../apps/api/src/ai-writing/task-summary";
import db, { schema } from "../../apps/api/src/database";
import { projectMemberTable } from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { day, draftScene } from "./helpers/drafts";

// The Read switches of projects, labels, cycles, modules, whiteboards, intake
// and analytics, for a role and for an API key with chosen areas, seen from
// what a model is sent.

const PROJECT = "Narwhal programme";
const COLUMN = "Zebracorn check";
const LABEL = "Axolotl tag";
const CYCLE = "Okapi sprint";
const MODULE = "Pangolin stream";
const BOARD = "Quokka canvas";
const REQUEST = "Tapir request";
/** What only a forecast, the risk radar, a trend or a burn-up says. */
const FIGURES =
  /not enough completed work|not enough completion history|risk radar|overdue_dep|created and completed per|burn-up of cycle/i;

const READS: Record<string, string[]> = {
  workspace: ["read"],
  project: ["read", "update"],
  task: ["create", "read", "update"],
  label: ["read"],
  cycle: ["read"],
  module: ["read"],
  page: ["read"],
  whiteboard: ["read"],
  intake: ["read"],
  analytics: ["read"],
  ai: ["use"],
};
const readsBut = (...off: string[]) =>
  Object.fromEntries(
    Object.entries(READS).filter(([resource]) => !off.includes(resource)),
  );

let sent = "";
/** The same without the fixed instructions, which speak of figures too. */
let told = "";

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  resetAiGatewayState();
  sent = "";
  told = "";
  process.env.MARGAYA_AI_ENABLED = "true";
  process.env.MARGAYA_AI_PROVIDER = "fake";
  setFakeResponder((request) => {
    sent += JSON.stringify(request);
    told += JSON.stringify(request.messages);
    return null;
  });
});

afterEach(() => {
  delete process.env.MARGAYA_AI_ENABLED;
  delete process.env.MARGAYA_AI_PROVIDER;
  setFakeResponder(null);
  setAiProviderFactory(null);
});

async function scene() {
  const s = await draftScene();
  const { workspaceId } = s;
  const projectId = s.web.project.id;
  await saveWorkspaceAiSettings(workspaceId, { enabled: true }, s.owner.id);
  await db
    .update(schema.projectTable)
    .set({ name: PROJECT, slug: "nrw" })
    .where(eq(schema.projectTable.id, projectId));
  await db
    .insert(schema.columnTable)
    .values({ projectId, name: COLUMN, slug: "zebracorn", position: 9 });
  const task = await s.ok<{ id: string }>(
    s.owner,
    "POST",
    `/task/${projectId}`,
    {
      title: "Calibrate the gauge",
      description: "",
      priority: "no-priority",
      status: "to-do",
    },
  );
  for (const taskId of [undefined, task.id]) {
    await s.ok(s.owner, "POST", "/label", {
      name: LABEL,
      color: "red",
      workspaceId,
      ...(taskId ? { taskId } : {}),
    });
  }
  const hold = async (permission: Record<string, string[]>) => {
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId,
      role: "probe",
      permission: JSON.stringify(permission),
    });
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "probe" })
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, workspaceId),
          eq(schema.workspaceUserTable.userId, s.mia.id),
        ),
      );
  };
  /** The statuses of these AI calls, by Mia or with a key. */
  const send = async (
    calls: readonly (readonly [string, Record<string, unknown>])[],
    headers?: Record<string, string>,
  ) => {
    const statuses: number[] = [];
    for (const [path, body] of calls) {
      resetRateLimitMemory();
      let response: Response;
      if (headers) {
        mockAnonymousSession();
        response = await s.app.request(`/api${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        });
      } else {
        response = await s.as(s.mia)("POST", path, body);
      }
      await response.text();
      statuses.push(response.status);
    }
    return statuses;
  };
  /** The AI routes that describe the workspace to a model. */
  const askAll = async (headers?: Record<string, string>) => {
    const calls = Object.entries({
      "/ai/chat/plan": { workspaceId, prompt: "Plan the gauge work" },
      "/ai/ask?stream=false": {
        workspaceId,
        question: "How many tasks per project and label?",
      },
      "/ai/filters/parse": { workspaceId, text: "tasks about the gauge" },
      "/ai/build/proposal": { workspaceId, projectId, prompt: "Two tasks" },
      "/ai/triage/suggest": { taskId: task.id },
      "/ai/triage/labels": { projectId, title: "Calibrate the gauge" },
      [`/ai/capture/${projectId}`]: { source: "transcript", text: "Do it." },
    });
    const statuses = await send(calls, headers);
    return Object.fromEntries(
      calls.map(([path], index) => [path, statuses[index]]),
    );
  };
  return { ...s, projectId, task, hold, send, askAll };
}

/** The scene with planning around its task, and every route that tells of it. */
async function planned() {
  const s = await scene();
  const { workspaceId, projectId, task } = s;
  await db
    .update(schema.projectTable)
    .set({
      cyclesEnabled: true,
      modulesEnabled: true,
      whiteboardsEnabled: true,
      intakeEnabled: true,
      updatesEnabled: true,
    })
    .where(eq(schema.projectTable.id, projectId));
  const [cycle] = await db
    .insert(schema.cycleTable)
    .values({ projectId, name: CYCLE, startDate: day(-3), endDate: day(4) })
    .returning();
  const [module] = await db
    .insert(schema.moduleTable)
    .values({ projectId, name: MODULE })
    .returning();
  if (!cycle || !module) throw new Error("no cycle or module");
  await s.ok(s.owner, "PUT", `/cycle/task/${task.id}`, { cycleId: cycle.id });
  await s.ok(s.owner, "PUT", `/module/task/${task.id}`, {
    addModuleIds: [module.id],
  });
  const about = { workspaceId, question: "How is the gauge work going?" };
  const cycleCalls = [
    [
      "/ai/ask?stream=false",
      { ...about, context: [{ kind: "cycle", id: cycle.id }] },
    ],
    ["/ai/brief", { workspaceId, scopeType: "cycle", scopeId: cycle.id }],
    ["/ai/writing/summarize", { workspaceId, kind: "cycle", id: cycle.id }],
    ["/ai/insight/retro", { workspaceId, cycleId: cycle.id }],
  ] as const;
  const moduleCalls = [
    [
      "/ai/ask?stream=false",
      { ...about, context: [{ kind: "module", id: module.id }] },
    ],
    ["/ai/brief", { workspaceId, scopeType: "module", scopeId: module.id }],
  ] as const;
  const projectCalls = [
    ["/ai/chat/plan", { workspaceId, prompt: "Plan the gauge work" }],
    [
      "/ai/ask?stream=false",
      { workspaceId, question: "How many tasks per cycle and module?" },
    ],
    [
      "/ai/ask?stream=false",
      { ...about, context: [{ kind: "task", id: task.id }] },
    ],
    [
      "/ai/ask?stream=false",
      { ...about, context: [{ kind: "project", id: projectId }] },
    ],
    ["/ai/filters/parse", { workspaceId, projectId, text: "gauge tasks" }],
    ["/ai/build/proposal", { workspaceId, projectId, prompt: "Two tasks" }],
    ["/ai/rules/compile", { projectId, prompt: "Close stale tasks" }],
    ["/ai/brief", { workspaceId, scopeType: "project", scopeId: projectId }],
    ["/ai/writing/summarize", { workspaceId, kind: "project", id: projectId }],
    ["/ai/writing/summarize", { workspaceId, kind: "task", id: task.id }],
    [`/project-update/project/${projectId}/draft`, { useAi: true }],
  ] as const;
  const trendCalls = [
    [
      "/ai/ask?stream=false",
      {
        workspaceId,
        question: "Show the trend of created and completed tasks per week",
        context: [{ kind: "cycle", id: cycle.id }],
      },
    ],
  ] as const;
  return {
    ...s,
    cycle,
    module,
    cycleCalls,
    moduleCalls,
    projectCalls,
    everything: [...projectCalls, ...cycleCalls, ...moduleCalls, ...trendCalls],
  };
}

const NAMES = [PROJECT, "NRW", COLUMN];

describe("what a model is sent by the Read switches", () => {
  it("names projects and labels to who may read them", async () => {
    const s = await scene();
    await s.hold(READS);
    await s.askAll();
    for (const name of [...NAMES, LABEL]) expect(sent).toContain(name);
  });

  it("leaves out every project without project:read", async () => {
    const s = await scene();
    await s.hold(readsBut("project"));
    const statuses = await s.askAll();
    for (const name of NAMES) expect(sent).not.toContain(name);
    // One project: refused before any model call. The workspace: answered.
    expect(statuses["/ai/build/proposal"]).toBe(403);
    expect(statuses["/ai/chat/plan"]).toBe(200);
  });

  it("leaves out every label without label:read", async () => {
    const s = await scene();
    await s.hold(readsBut("label"));
    await s.askAll();
    expect(sent).toContain(PROJECT);
    expect(sent).not.toContain(LABEL);
  });

  it("holds an API key to its own areas the same way", async () => {
    const s = await scene();
    for (const [off, hidden] of [
      ["project", NAMES],
      ["label", [LABEL]],
    ] as const) {
      sent = "";
      resetRateLimitMemory();
      const { headers } = await createApiKey(s.owner, readsBut(off));
      await s.askAll(headers);
      expect(sent, off).not.toBe("");
      for (const name of hidden) expect(sent, off).not.toContain(name);
    }
  });

  it("names cycles, modules and figures to who may read them", async () => {
    const s = await planned();
    await s.hold(READS);
    for (const call of s.projectCalls) {
      sent = "";
      const [status] = await s.send([call]);
      expect(status, call[0]).toBe(200);
      // A project's brief alone says nothing of its cycles.
      if (call[0] !== "/ai/brief") expect(sent, call[0]).toContain(CYCLE);
    }
    sent = "";
    expect(new Set(await s.send(s.everything))).toEqual(new Set([200]));
    expect(sent).toContain(CYCLE);
    expect(sent).toContain(MODULE);
    expect(told).toMatch(FIGURES);
  });

  it.each([
    ["cycle", CYCLE],
    ["module", MODULE],
  ])("leaves out every %s name without its read", async (off, name) => {
    const s = await planned();
    const own = off === "cycle" ? s.cycleCalls : s.moduleCalls;
    const check = async (headers?: Record<string, string>) => {
      for (const call of s.everything) {
        sent = "";
        await s.send([call], headers);
        expect(sent, `${call[0]} ${JSON.stringify(call[1])}`).not.toContain(
          name,
        );
      }
      // Asked for by id: refused, but for Ask, which answers without it.
      const [ask, ...refused] = await s.send(own, headers);
      expect(ask).toBe(200);
      expect(new Set(refused)).toEqual(new Set([403]));
      sent = "";
      await s.send(s.projectCalls, headers);
      expect(sent).toContain(PROJECT);
      expect(sent).toContain(off === "cycle" ? MODULE : CYCLE);
    };
    await s.hold(readsBut(off));
    await check();
    const { headers } = await createApiKey(s.owner, readsBut(off));
    await check(headers);
  });

  it("leaves out forecasts, risks and trends without analytics:read", async () => {
    const s = await planned();
    const check = async (headers?: Record<string, string>) => {
      for (const call of s.everything) {
        told = "";
        await s.send([call], headers);
        expect(told, `${call[0]} ${JSON.stringify(call[1])}`).not.toMatch(
          FIGURES,
        );
      }
    };
    await s.hold(readsBut("analytics"));
    await check();
    const { headers } = await createApiKey(s.owner, readsBut("analytics"));
    await check(headers);
  });

  it("keeps a request waiting in intake from who may not read intake", async () => {
    const s = await planned();
    const request = await s.ok<{ taskId?: string; task?: { id: string } }>(
      s.owner,
      "POST",
      `/intake/project/${s.projectId}`,
      { title: REQUEST },
    );
    const id = request.task?.id ?? request.taskId;
    const call = [
      "/ai/writing/summarize",
      { workspaceId: s.workspaceId, kind: "task", id },
    ] as const;
    await s.hold(READS);
    expect(await s.send([call])).toEqual([200]);
    expect(sent).toContain(REQUEST);
    sent = "";
    const { headers } = await createApiKey(s.owner, readsBut("intake"));
    expect(await s.send([call], headers)).toEqual([403]);
    await db
      .update(schema.workspaceRoleTable)
      .set({ permission: JSON.stringify(readsBut("intake")) })
      .where(eq(schema.workspaceRoleTable.role, "probe"));
    expect(await s.send([call])).toEqual([403]);
    expect(sent).toBe("");
  });

  it("keeps notices of what may not be read out of the inbox digest", async () => {
    const s = await planned();
    const [board] = await db
      .insert(schema.whiteboardTable)
      .values({
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        title: BOARD,
      })
      .returning();
    await db.insert(schema.notificationTable).values([
      {
        userId: s.mia.id,
        workspaceId: s.workspaceId,
        type: "whiteboard_mention",
        title: BOARD,
        resourceId: board?.id,
        resourceType: "whiteboard",
        eventData: { projectId: s.projectId },
      },
      {
        userId: s.mia.id,
        workspaceId: s.workspaceId,
        type: "intake_declined",
        title: REQUEST,
        resourceId: s.task.id,
        resourceType: "task",
      },
    ]);
    const call = [
      "/ai/insight/inbox-digest",
      { workspaceId: s.workspaceId },
    ] as const;
    await s.hold(READS);
    expect(await s.send([call])).toEqual([200]);
    expect(sent).toContain(BOARD);
    expect(sent).toContain(REQUEST);
    sent = "";
    await db
      .update(schema.workspaceRoleTable)
      .set({ permission: JSON.stringify(readsBut("intake", "whiteboard")) })
      .where(eq(schema.workspaceRoleTable.role, "probe"));
    expect(await s.send([call])).toEqual([200]);
    expect(sent).not.toContain(BOARD);
    expect(sent).not.toContain(REQUEST);
  });

  it("holds an agent's lookups and a task's history to the same reads", async () => {
    const s = await planned();
    const seenBy = async (statements: Record<string, string[]>) => {
      const scope = await resolveAiScopeFor({
        workspaceId: s.workspaceId,
        userId: s.mia.id,
        can: (needed) =>
          Object.entries(needed).every(([resource, actions]) =>
            actions.every((action) => statements[resource]?.includes(action)),
          ),
      });
      const tool = AGENT_TOOLS.find((entry) => entry.name === "read_project");
      const project = await tool?.read?.(
        {
          scope,
          workspaceId: s.workspaceId,
          seen: [],
        } as unknown as ToolContext,
        { projectId: s.projectId },
      );
      const history = await taskHistoryLines(s.task.id, scope);
      return { project, history: history.join("\n") };
    };
    await expect
      .poll(async () => (await seenBy(READS)).history, { timeout: 10_000 })
      .toContain(MODULE);
    const all = await seenBy(READS);
    expect(all.project).toContain(CYCLE);
    expect(all.project).toContain(MODULE);
    expect(all.history).toContain(CYCLE);
    const none = await seenBy(readsBut("cycle", "module", "label"));
    for (const name of [CYCLE, MODULE, LABEL]) {
      expect(none.project).not.toContain(name);
      expect(none.history).not.toContain(name);
    }
  });

  it("keeps a project whose own role withholds cycles, without them", async () => {
    const s = await planned();
    await s.hold(readsBut("cycle"));
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "member" })
      .where(eq(schema.workspaceUserTable.userId, s.mia.id));
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.projectId));
    await db.insert(projectMemberTable).values({
      projectId: s.projectId,
      userId: s.mia.id,
      role: "probe",
    });
    const scope = await resolveAiScopeFor({
      workspaceId: s.workspaceId,
      userId: s.mia.id,
      can: () => true,
      includeRestricted: true,
    });
    expect(scope.projectIds.has(s.projectId)).toBe(true);
    expect(scope.cycleProjectIds.has(s.projectId)).toBe(false);
    expect(scope.moduleProjectIds.has(s.projectId)).toBe(true);
    expect(scope.cycleProjectIds.has(s.api.project.id)).toBe(true);
  });
});
