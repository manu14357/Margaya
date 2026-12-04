import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import {
  forgetAutomationRules,
  settleAutomationRuns,
} from "../../apps/api/src/automation-rule/engine";
import db from "../../apps/api/src/database";
import * as schema from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { findTemplate } from "../../apps/api/src/project-template/catalog";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

// The warehouse, safety and audit templates: each one applies with its
// example and repeating tasks, and the rules that guard closing work
// (a failed test, an unverified finding) hold on a real project.

type Created = {
  id: string;
  template?: {
    id: string;
    sampleTaskCount: number;
    recurringTaskCount: number;
    anchorDate: string | null;
    skipped: unknown[];
  };
};

const FRONTLINE = [
  "receiving-exceptions",
  "logistics-client-onboarding",
  "warehouse-go-live",
  "safety-incidents",
  "audits-findings",
] as const;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  forgetAutomationRules();
});

afterEach(async () => {
  await settleAutomationRuns();
  await settleAuditWrites();
});

async function scene() {
  const owner = await createWorkspaceMember({ role: "owner" });
  const workspaceId = owner.workspace.id;
  const { app } = createApp();
  const as = (method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(owner.user as never);
    return app.request(
      `/api${path}`,
      body === undefined ? { method } : json(method, body),
    );
  };
  const create = async (
    templateId: string,
    slug: string,
    extra: Record<string, unknown> = {},
  ) => {
    const response = await as("POST", "/project", {
      workspaceId,
      name: templateId,
      slug,
      icon: "FolderKanban",
      template: { id: templateId, sampleData: true, locale: "en-US", ...extra },
    });
    const text = await response.text();
    expect(response.status, `${templateId}: ${text}`).toBe(200);
    return JSON.parse(text) as Created;
  };
  const settle = async () => {
    for (let round = 0; round < 6; round += 1) await settleAutomationRuns();
    await settleAuditWrites();
  };
  const taskByTitle = async (projectId: string, title: string) => {
    const [row] = await db
      .select()
      .from(schema.taskTable)
      .where(
        and(
          eq(schema.taskTable.projectId, projectId),
          eq(schema.taskTable.title, title),
        ),
      );
    if (!row) throw new Error(`no task "${title}"`);
    return row;
  };
  return { as, create, settle, taskByTitle };
}

describe("frontline templates", () => {
  it("each applies with its example and repeating tasks", async () => {
    const s = await scene();
    for (const [index, id] of FRONTLINE.entries()) {
      const definition = findTemplate(id);
      if (!definition) throw new Error(`${id} is not registered`);
      const anchored = definition.anchorDate !== undefined;
      const body = await s.create(
        id,
        `FL${index}`,
        anchored ? { anchorDate: "2027-03-01" } : {},
      );
      expect(body.template?.id).toBe(id);
      expect(body.template?.skipped).toEqual([]);
      expect(body.template?.anchorDate).toBe(anchored ? "2027-03-01" : null);
      expect(body.template?.recurringTaskCount).toBe(
        definition.recurringTasks?.length ?? 0,
      );
      expect(body.template?.sampleTaskCount).toBeGreaterThanOrEqual(
        definition.sample?.tasks.length ?? 0,
      );
      const columns = await db
        .select({ slug: schema.columnTable.slug })
        .from(schema.columnTable)
        .where(eq(schema.columnTable.projectId, body.id));
      expect(columns).toHaveLength(definition.columns.length);
      const rules = await db
        .select({ id: schema.automationRuleTable.id })
        .from(schema.automationRuleTable)
        .where(eq(schema.automationRuleTable.projectId, body.id));
      expect(rules).toHaveLength(definition.automationRules?.length ?? 0);
    }
  });

  it("dates go-live examples from the chosen go-live date", async () => {
    const s = await scene();
    const body = await s.create("warehouse-go-live", "LIVE", {
      anchorDate: "2027-03-01",
    });
    const goLive = await s.taskByTitle(body.id, "Go-live");
    expect(goLive.dueDate?.toISOString().slice(0, 10)).toBe("2027-03-01");
  });

  it("sends a failed test back to Retest instead of Done", async () => {
    const s = await scene();
    const body = await s.create("warehouse-go-live", "LIVE");
    const task = await s.taskByTitle(body.id, "Pick a multi-line order");
    expect(task.status).toBe("retest");
    const moved = await s.as("PUT", `/task/status/${task.id}`, {
      status: "done",
    });
    expect(moved.status).toBe(200);
    await s.settle();
    expect((await s.taskByTitle(body.id, task.title)).status).toBe("retest");
  });

  it("closes a finding only once its fix is verified", async () => {
    const s = await scene();
    const body = await s.create("audits-findings", "AUD");

    const unverified = await s.taskByTitle(
      body.id,
      "Training records not updated after the procedure change",
    );
    expect(unverified.status).toBe("verifying");
    const close = await s.as("PUT", `/task/status/${unverified.id}`, {
      status: "closed",
    });
    expect(close.status).toBe(200);
    await s.settle();
    expect((await s.taskByTitle(body.id, unverified.title)).status).toBe(
      "verifying",
    );

    // The example whose fix is verified may close again.
    const verified = await s.taskByTitle(
      body.id,
      "Trailer seal log not signed on night shift",
    );
    for (const status of ["verifying", "closed"]) {
      const moved = await s.as("PUT", `/task/status/${verified.id}`, {
        status,
      });
      expect(moved.status).toBe(200);
      await s.settle();
    }
    expect((await s.taskByTitle(body.id, verified.title)).status).toBe(
      "closed",
    );
  });
});
