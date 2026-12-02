import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// POST /activity/create is for importers and integrations. A member may add
// their own kinds of entries, but never history that reads like Margaya's
// own: a built-in change that never happened, or a change marked as made by
// an AI agent (on behalf of someone else) or by an automation.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const member = await createWorkspaceMember({ role: "member" });
  const { project, columns } = await createProjectFixture({
    workspaceId: member.workspace.id,
  });
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: "History",
      status: "to-do",
      columnId: columns.todo.id,
      priority: "medium",
      number: 1,
      position: 1,
    })
    .returning();
  if (!task) throw new Error("no task");
  mockAuthenticatedSession(member.user);
  const { app } = createApp();
  const create = (body: Record<string, unknown>) =>
    app.request("/api/activity/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: task.id, message: null, ...body }),
    });
  const rows = () =>
    db
      .select({ type: schema.activityTable.type })
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, task.id));
  return { member, task, create, rows };
}

describe("forged task history", () => {
  it("refuses the kinds of entries Margaya writes itself", async () => {
    const s = await scene();
    for (const type of [
      "status_changed",
      "assignee_changed",
      "created",
      "deleted",
      "intake_accepted",
    ]) {
      const response = await s.create({
        type,
        eventData: { oldStatus: "to-do", newStatus: "done" },
      });
      expect(response.status, type).toBe(400);
      expect(((await response.json()) as { message: string }).message).toBe(
        `${type} entries are written by Margaya itself`,
      );
    }
    expect(await s.rows()).toHaveLength(0);
  });

  it("refuses the AI agent and automation markers", async () => {
    const s = await scene();
    const asAgent = await s.create({
      type: "integration_event",
      eventData: {
        via: {
          agentName: "Triage bot",
          onBehalfOf: "someone-else",
          onBehalfOfName: "The Owner",
        },
      },
    });
    expect(asAgent.status).toBe(400);
    const asAutomation = await s.create({
      type: "integration_event",
      eventData: { automation: { rule: "custom", ruleName: "Auto-close" } },
    });
    expect(asAutomation.status).toBe(400);
    expect(await s.rows()).toHaveLength(0);
  });

  it("caps the message and the extra data", async () => {
    const s = await scene();
    const longMessage = await s.create({
      type: "integration_event",
      message: "x".repeat(10_001),
    });
    expect(longMessage.status).toBe(400);
    const bigData = await s.create({
      type: "integration_event",
      eventData: { blob: "x".repeat(17 * 1024) },
    });
    expect(bigData.status).toBe(400);
    expect(await s.rows()).toHaveLength(0);
  });

  it("still records integration and importer entries, credited to the caller", async () => {
    const s = await scene();
    for (const body of [
      {
        type: "integration_event",
        message: "Linked from a script",
        eventData: { source: "ci" },
      },
      { type: "imported", eventData: { source: "trello", key: "ABC-1" } },
    ]) {
      const response = await s.create(body);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(
        ((await response.json()) as { userId: string | null }).userId,
      ).toBe(s.member.user.id);
    }
    expect((await s.rows()).map((row) => row.type).sort()).toEqual([
      "imported",
      "integration_event",
    ]);
  });
});
