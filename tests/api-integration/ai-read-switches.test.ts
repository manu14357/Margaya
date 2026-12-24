import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetAiGatewayState,
  setAiProviderFactory,
} from "../../apps/api/src/ai/gateway";
import { setFakeResponder } from "../../apps/api/src/ai/provider/fake";
import { saveWorkspaceAiSettings } from "../../apps/api/src/ai/workspace-settings";
import db, { schema } from "../../apps/api/src/database";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { draftScene } from "./helpers/drafts";

// The Read switches of projects and labels, for a role and for an API key
// with chosen areas, seen from what a model is sent.

const PROJECT = "Narwhal programme";
const COLUMN = "Zebracorn check";
const LABEL = "Axolotl tag";

const READS: Record<string, string[]> = {
  workspace: ["read"],
  project: ["read"],
  task: ["create", "read", "update"],
  label: ["read"],
  cycle: ["read"],
  module: ["read"],
  page: ["read"],
  ai: ["use"],
};
const readsBut = (...off: string[]) =>
  Object.fromEntries(
    Object.entries(READS).filter(([resource]) => !off.includes(resource)),
  );

let sent = "";

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  resetAiGatewayState();
  sent = "";
  process.env.MARGAYA_AI_ENABLED = "true";
  process.env.MARGAYA_AI_PROVIDER = "fake";
  setFakeResponder((request) => {
    sent += JSON.stringify(request);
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
  /** The AI routes that describe the workspace to a model. */
  const askAll = async (headers?: Record<string, string>) => {
    const statuses: Record<string, number> = {};
    for (const [path, body] of Object.entries({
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
    })) {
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
      statuses[path] = response.status;
    }
    return statuses;
  };
  return { ...s, projectId, task, hold, askAll };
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
});
