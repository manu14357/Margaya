import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetAiGatewayState } from "../../apps/api/src/ai/gateway";
import { saveWorkspaceAiSettings } from "../../apps/api/src/ai/workspace-settings";
import {
  onAssigned,
  onCommentCreated,
  onTaskCreated,
} from "../../apps/api/src/ai-agent/triggers";
import db from "../../apps/api/src/database";
import {
  aiRunTable,
  floorOperatorTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { draftScene } from "./helpers/drafts";

// A floor operator works only inside a shared device's ceiling. An agent run
// takes its principal's full workspace role, so an operator never starts one:
// not by @mention, not by replying to an agent, not by assigning a task.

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
});

async function scene() {
  process.env.MARGAYA_AI_ENABLED = "true";
  process.env.MARGAYA_AI_PROVIDER = "fake";
  process.env.MARGAYA_AI_USER_CONCURRENCY = "0";
  const s = await draftScene();
  await saveWorkspaceAiSettings(s.workspaceId, { enabled: true }, s.owner.id);
  const bot = await s.ok<{ userId: string }>(s.owner, "POST", "/ai/agents", {
    workspaceId: s.workspaceId,
    name: "Triage Bot",
    instructions: "Keep tasks tidy.",
  });
  const task = await s.ok<{ id: string }>(
    s.owner,
    "POST",
    `/task/${s.web.project.id}`,
    {
      title: "Check torque",
      description: "",
      priority: "low",
      status: "to-do",
      assigneeIds: [],
    },
  );
  return { s, bot, task };
}

describe("floor operators and agents", () => {
  it("never queues an agent run for a floor operator", async () => {
    const { s, bot, task } = await scene();
    const projectId = s.web.project.id;
    const mention = `<margaya-mention id="${bot.userId}">@Triage Bot</margaya-mention> please look`;

    // The same person, before and after becoming an operator.
    await onCommentCreated({
      id: "c-before",
      taskId: task.id,
      userId: s.mia.id,
      content: mention,
      projectId,
    });
    expect(await db.select().from(aiRunTable)).toHaveLength(1);
    await db.delete(aiRunTable);

    await db
      .insert(floorOperatorTable)
      .values({ userId: s.mia.id, workspaceId: s.workspaceId });
    await onCommentCreated({
      id: "c-after",
      taskId: task.id,
      userId: s.mia.id,
      content: mention,
      projectId,
    });
    await onAssigned({
      taskId: task.id,
      projectId,
      userId: s.mia.id,
      newAssigneeId: bot.userId,
    });
    await onTaskCreated({
      taskId: task.id,
      projectId,
      assigneeIds: [bot.userId],
      currentUserId: s.mia.id,
    });
    expect(await db.select().from(aiRunTable)).toHaveLength(0);
  });
});
