import { and, eq, inArray } from "drizzle-orm";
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
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// The plant templates (quality, engineering change, launch, maintenance) and
// the template system they use: repeating tasks that come with or without
// example tasks, and an anchor date the dates count from.

type Created = {
  id: string;
  lastTaskNumber: number;
  template?: {
    id: string;
    sampleTaskCount: number;
    recurringTaskCount: number;
    anchorDate: string | null;
    skipped: { kind: string; key: string; reason: string }[];
  };
};

const PLANT = [
  "corrective-actions",
  "nonconformance",
  "engineering-change",
  "product-launch",
  "maintenance",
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
  const as = (
    user: { id: string },
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(user as never);
    return app.request(
      `/api${path}`,
      body === undefined ? { method } : json(method, body),
    );
  };
  const post = (
    user: { id: string },
    templateId: string,
    slug: string,
    template: Record<string, unknown> = {},
  ) =>
    as(user, "POST", "/project", {
      workspaceId,
      name: templateId,
      slug,
      icon: "FolderKanban",
      template: { id: templateId, locale: "en-US", ...template },
    });
  const create = async (
    templateId: string,
    slug: string,
    template: Record<string, unknown> = {},
  ) => {
    const response = await post(owner.user, templateId, slug, template);
    const text = await response.text();
    expect(response.status, `${templateId}: ${text}`).toBe(200);
    return JSON.parse(text) as Created;
  };
  const tasksOf = (projectId: string) =>
    db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.projectId, projectId));
  const repeatsOf = async (projectId: string) => {
    const tasks = await tasksOf(projectId);
    if (tasks.length === 0) return [];
    return db
      .select()
      .from(schema.taskRecurrenceTable)
      .where(
        inArray(
          schema.taskRecurrenceTable.taskId,
          tasks.map((task) => task.id),
        ),
      );
  };
  return { owner, workspaceId, as, post, create, tasksOf, repeatsOf };
}

describe("plant templates", () => {
  it("each applies cleanly with its example and repeating tasks", async () => {
    const s = await scene();
    for (const [index, id] of PLANT.entries()) {
      const definition = findTemplate(id);
      if (!definition) throw new Error(`${id} is not registered`);
      const body = await s.create(id, `PL${index}`, { sampleData: true });
      expect(body.template?.skipped).toEqual([]);
      expect(body.template?.recurringTaskCount).toBe(
        definition.recurringTasks?.length ?? 0,
      );
      const tasks = await s.tasksOf(body.id);
      // Task numbers stay unique and the counter sits after the last one.
      const numbers = tasks.map((task) => task.number);
      expect(new Set(numbers).size).toBe(numbers.length);
      expect(body.lastTaskNumber).toBe(Math.max(...numbers));
      const rules = await db
        .select({ id: schema.automationRuleTable.id })
        .from(schema.automationRuleTable)
        .where(eq(schema.automationRuleTable.projectId, body.id));
      expect(rules).toHaveLength(definition.automationRules?.length ?? 0);
      const templates = await db
        .select()
        .from(schema.taskTemplateTable)
        .where(eq(schema.taskTemplateTable.projectId, body.id));
      expect(templates).toHaveLength(definition.taskTemplates?.length ?? 0);
    }
  });

  it("adds the maintenance rounds without example tasks, and leaves them out when asked", async () => {
    const s = await scene();
    const body = await s.create("maintenance", "MNT");
    expect(body.template?.sampleTaskCount).toBe(0);
    expect(body.template?.recurringTaskCount).toBe(5);

    const tasks = await s.tasksOf(body.id);
    const round = tasks.find(
      (task) => task.title === "Clean, inspect and lubricate round",
    );
    expect(round).toBeDefined();
    // Its checklist is four sub-tasks under it.
    const children = await db
      .select({ id: schema.taskRelationTable.targetTaskId })
      .from(schema.taskRelationTable)
      .where(
        and(
          eq(schema.taskRelationTable.sourceTaskId, round?.id ?? ""),
          eq(schema.taskRelationTable.relationType, "subtask"),
        ),
      );
    expect(children).toHaveLength(4);

    const repeats = await s.repeatsOf(body.id);
    expect(repeats).toHaveLength(5);
    const roundRule = repeats.find((rule) => rule.taskId === round?.id);
    expect(roundRule).toMatchObject({
      frequency: "weekly",
      weekdays: [1, 2, 3, 4, 5],
      skipNonWorkingDays: true,
      resetSubtasks: true,
    });
    expect(roundRule?.anchorDate).toBe(
      round?.dueDate?.toISOString().slice(0, 10),
    );

    // The planned job template carries its own repeat and field values.
    const [planned] = await db
      .select()
      .from(schema.taskTemplateTable)
      .where(
        and(
          eq(schema.taskTemplateTable.projectId, body.id),
          eq(schema.taskTemplateTable.name, "Planned maintenance job"),
        ),
      );
    expect(planned?.recurrence).toMatchObject({
      frequency: "monthly",
      skipNonWorkingDays: true,
      resetSubtasks: true,
    });

    const without = await s.create("maintenance", "MNT2", {
      recurringTasks: false,
    });
    expect(without.template?.recurringTaskCount).toBe(0);
    expect(await s.tasksOf(without.id)).toHaveLength(0);
  });

  it("counts the launch plan back from the chosen launch date", async () => {
    const s = await scene();
    const body = await s.create("product-launch", "NPI", {
      sampleData: true,
      anchorDate: "2027-09-01",
    });
    expect(body.template?.anchorDate).toBe("2027-09-01");
    const tasks = await s.tasksOf(body.id);
    const due = (title: string) =>
      tasks
        .find((task) => task.title === title)
        ?.dueDate?.toISOString()
        .slice(0, 10);
    expect(due("Gate 4: ready to launch")).toBe("2027-08-27");
    expect(due("Gate 5: launch review")).toBe("2027-10-31");

    // The weekly meeting counts from today and ends a month after launch.
    const meeting = tasks.find(
      (task) => task.title === "Weekly launch team meeting",
    );
    const [rule] = (await s.repeatsOf(body.id)).filter(
      (item) => item.taskId === meeting?.id,
    );
    expect(rule?.endDate).toBe("2027-10-01");

    // Without a date the default applies, and it is reported back.
    const byDefault = await s.create("product-launch", "NPI2");
    expect(byDefault.template?.anchorDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("refuses an anchor date for a template that has none, or far away", async () => {
    const s = await scene();
    const none = await s.post(s.owner.user, "maintenance", "MNT", {
      anchorDate: "2027-01-01",
    });
    expect(none.status).toBe(400);
    const far = await s.post(s.owner.user, "product-launch", "NPI", {
      anchorDate: "2099-01-01",
    });
    expect(far.status).toBe(400);
    const bad = await s.post(s.owner.user, "product-launch", "NPI", {
      anchorDate: "2027-02-30",
    });
    expect(bad.status).toBe(400);
  });

  it("skips repeating tasks for someone who can't create tasks", async () => {
    const s = await scene();
    const limited = await addWorkspaceMember(s.workspaceId, "project-maker");
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "project-maker",
      permission: JSON.stringify({
        project: ["read", "create"],
        task: ["read"],
        label: ["read", "create"],
      }),
    });
    const response = await s.post(limited, "maintenance", "MNT");
    const body = (await response.json()) as Created;
    expect(response.status).toBe(200);
    expect(body.template?.recurringTaskCount).toBe(0);
    expect(body.template?.skipped).toContainEqual(
      expect.objectContaining({ kind: "recurringTask", reason: "permission" }),
    );
    expect(await s.tasksOf(body.id)).toHaveLength(0);
  });

  it("starts the plant and warehouse starter sets", async () => {
    for (const starterId of ["plant-operations", "warehouse-3pl"]) {
      await resetTestDatabase();
      const s = await scene();
      const response = await s.as(
        s.owner.user,
        "POST",
        `/workspace/${s.workspaceId}/starter`,
        { starterId, locale: "en-US", timezone: "Europe/Berlin" },
      );
      expect(response.status, await response.clone().text()).toBe(200);
      const projects = await db
        .select({ slug: schema.projectTable.slug })
        .from(schema.projectTable)
        .where(eq(schema.projectTable.workspaceId, s.workspaceId));
      expect(projects).toHaveLength(5);
      expect(projects.map((project) => project.slug)).toContain("MNT");
    }
  });
});
