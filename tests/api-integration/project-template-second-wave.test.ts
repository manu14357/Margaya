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
import { spawnNextInstance } from "../../apps/api/src/task-recurrence/spawn";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

// The second-wave plant and warehouse templates: each applies cleanly with
// and without example tasks, installed checklists give every occurrence of a
// repeating check a fresh inspection, a failed truck check becomes a repair,
// and a kaizen event gets its sustain checks.

type Created = {
  id: string;
  template?: {
    id: string;
    version: number;
    sampleTaskCount: number;
    recurringTaskCount: number;
    anchorDate: string | null;
    skipped: unknown[];
  };
};

const SECOND_WAVE = [
  "daily-equipment-checks",
  "tier-meetings",
  "cycle-counts",
  "peak-season-readiness",
  "customer-complaints",
  "plant-shutdown",
  "site-launch",
  "calibration-register",
  "returns-rma",
  "process-control",
] as const;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  forgetAutomationRules();
}, 180_000);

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
      template: { id: templateId, locale: "en-US", ...extra },
    });
    const text = await response.text();
    expect(response.status, `${templateId}: ${text}`).toBe(200);
    return JSON.parse(text) as Created;
  };
  const settle = async () => {
    for (let round = 0; round < 6; round += 1) await settleAutomationRuns();
    await settleAuditWrites();
  };
  const tasksOf = (projectId: string) =>
    db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.projectId, projectId));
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
  return { owner, as, create, settle, tasksOf, taskByTitle };
}

const runsOf = (taskId: string) =>
  db
    .select()
    .from(schema.inspectionRunTable)
    .where(eq(schema.inspectionRunTable.taskId, taskId));

describe("second-wave templates", () => {
  it("each applies cleanly with and without example tasks", async () => {
    const s = await scene();
    for (const [index, id] of SECOND_WAVE.entries()) {
      const definition = findTemplate(id);
      if (!definition) throw new Error(`${id} is not registered`);
      const anchored = definition.anchorDate !== undefined;
      for (const sampleData of [true, false]) {
        const body = await s.create(id, `SW${index}${sampleData ? "E" : "N"}`, {
          sampleData,
          ...(anchored ? { anchorDate: "2027-09-01" } : {}),
        });
        expect(body.template?.id).toBe(id);
        expect(body.template?.version).toBe(definition.version);
        expect(body.template?.skipped).toEqual([]);
        expect(body.template?.anchorDate).toBe(anchored ? "2027-09-01" : null);
        expect(body.template?.recurringTaskCount).toBe(
          definition.recurringTasks?.length ?? 0,
        );
        if (sampleData) {
          expect(body.template?.sampleTaskCount).toBeGreaterThanOrEqual(
            definition.sample?.tasks.length ?? 0,
          );
        } else {
          expect(body.template?.sampleTaskCount).toBe(0);
        }

        const rules = await db
          .select({ id: schema.automationRuleTable.id })
          .from(schema.automationRuleTable)
          .where(eq(schema.automationRuleTable.projectId, body.id));
        expect(rules).toHaveLength(definition.automationRules?.length ?? 0);

        const columns = await db
          .select()
          .from(schema.columnTable)
          .where(eq(schema.columnTable.projectId, body.id));
        expect(columns).toHaveLength(definition.columns.length);
        for (const column of definition.columns) {
          const row = columns.find(
            (candidate) =>
              candidate.position === definition.columns.indexOf(column),
          );
          expect(row?.requiresApproval, `${id} ${column.key}`).toBe(
            column.requiresApproval ?? false,
          );
          expect(row?.locksTasks, `${id} ${column.key}`).toBe(
            column.locksTasks ?? false,
          );
        }

        const checklists = await db
          .select()
          .from(schema.inspectionChecklistTable)
          .where(eq(schema.inspectionChecklistTable.projectId, body.id));
        expect(checklists).toHaveLength(
          definition.inspectionChecklists?.length ?? 0,
        );
        const [project] = await db
          .select()
          .from(schema.projectTable)
          .where(eq(schema.projectTable.id, body.id));
        expect(project?.inspectionsEnabled).toBe(
          definition.project.features.inspections ?? false,
        );
      }
    }
  }, 300_000);

  it("installs checklists whose runs follow every occurrence of a repeating check", async () => {
    const s = await scene();
    const body = await s.create("daily-equipment-checks", "CHK");
    const definition = findTemplate("daily-equipment-checks");
    const checklists = await db
      .select()
      .from(schema.inspectionChecklistTable)
      .where(eq(schema.inspectionChecklistTable.projectId, body.id));
    const byName = new Map(checklists.map((row) => [row.name, row]));
    const forklift = byName.get("Forklift pre-shift check");
    expect(forklift?.followUpMode).toBe("auto");
    expect(forklift?.followUpDueDays).toBe(0);
    const [version] = await db
      .select()
      .from(schema.inspectionChecklistVersionTable)
      .where(
        eq(
          schema.inspectionChecklistVersionTable.checklistId,
          forklift?.id ?? "",
        ),
      );
    const items = version?.sections.flatMap((section) => section.items) ?? [];
    expect(items).toHaveLength(21);
    expect(items.find((item) => item.id === "brakes")?.critical).toBe(true);

    // Every repeating task that names a checklist starts with a pending run.
    const withChecklists = (definition?.recurringTasks ?? []).filter(
      (task) => (task.inspections?.length ?? 0) > 0,
    );
    expect(withChecklists.length).toBe(4);
    const check = await s.taskByTitle(body.id, "Forklift pre-shift checks");
    const firstRuns = await runsOf(check.id);
    expect(firstRuns).toEqual([
      expect.objectContaining({
        status: "pending",
        checklistId: forklift?.id,
        createdBy: s.owner.user.id,
      }),
    ]);
    const yearly = await s.taskByTitle(
      body.id,
      "Yearly expert rack inspection",
    );
    expect(await runsOf(yearly.id)).toEqual([]);

    // The next occurrence gets a fresh pending run of the same checklist.
    const [recurrence] = await db
      .select()
      .from(schema.taskRecurrenceTable)
      .where(eq(schema.taskRecurrenceTable.taskId, check.id));
    expect(recurrence?.trigger).toBe("schedule");
    const spawned = await spawnNextInstance({
      ruleId: recurrence?.id ?? "",
      sourceTaskId: check.id,
      reason: "schedule",
      actorId: s.owner.user.id,
      now: new Date(Date.now() + 10 * 86_400_000),
    });
    expect(spawned).not.toBeNull();
    const nextRuns = await runsOf(spawned?.task.id ?? "");
    expect(nextRuns).toEqual([
      expect.objectContaining({ status: "pending", checklistId: forklift?.id }),
    ]);
    expect(nextRuns[0]?.id).not.toBe(firstRuns[0]?.id);
  });

  it("turns a failed critical truck item into an urgent repair that needs a repairer", async () => {
    const s = await scene();
    const body = await s.create("daily-equipment-checks", "CHK");
    const check = await s.taskByTitle(body.id, "Forklift pre-shift checks");
    const [pending] = await runsOf(check.id);
    const [version] = await db
      .select()
      .from(schema.inspectionChecklistVersionTable)
      .where(
        eq(
          schema.inspectionChecklistVersionTable.checklistId,
          pending?.checklistId ?? "",
        ),
      );
    const answers = (version?.sections ?? [])
      .flatMap((section) => section.items)
      .flatMap((item) => {
        if (item.kind === "number")
          return [{ itemId: item.id, numberValue: 1200 }];
        if (item.kind === "text") return [];
        return [
          { itemId: item.id, result: item.id === "brakes" ? "fail" : "pass" },
        ];
      });
    const recorded = await s.as("POST", `/inspection/task/${check.id}/record`, {
      checklistId: pending?.checklistId,
      location: "Forklift 07",
      answers,
      statement: "I performed this inspection.",
    });
    expect(recorded.status, await recorded.clone().text()).toBe(200);
    await s.settle();

    const repair = (await s.tasksOf(body.id)).find((task) =>
      task.title.startsWith("Service brake"),
    );
    expect(repair).toBeDefined();
    expect(repair?.priority).toBe("urgent");
    expect(repair?.status).toBe("out-of-service");
    const labels = await db
      .select({ name: schema.labelTable.name })
      .from(schema.labelTable)
      .where(eq(schema.labelTable.taskId, repair?.id ?? ""));
    expect(labels.map((label) => label.name).sort()).toEqual([
      "Failed check",
      "Safety",
    ]);

    // Done without "Repaired by" goes back to Out of service.
    const done = await s.as("PUT", `/task/status/${repair?.id}`, {
      status: "done",
    });
    expect(done.status).toBe(200);
    await s.settle();
    expect((await s.taskByTitle(body.id, repair?.title ?? "")).status).toBe(
      "out-of-service",
    );
  });

  it("adds 30- and 90-day sustain checks when a kaizen event is standardized", async () => {
    const s = await scene();
    const body = await s.create("process-control", "PDCA");
    const [kind] = await db
      .select()
      .from(schema.customFieldDefinitionTable)
      .where(
        and(
          eq(schema.customFieldDefinitionTable.projectId, body.id),
          eq(schema.customFieldDefinitionTable.name, "Kind"),
        ),
      );
    expect(kind?.options).toEqual(["Improvement", "Kaizen event", "Idea"]);
    const created = await s.as("POST", `/task/${body.id}`, {
      title: "Packing line changeover",
      description: "",
      status: "act",
      priority: "medium",
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const event = await s.taskByTitle(body.id, "Packing line changeover");
    await db.insert(schema.customFieldValueTable).values({
      taskId: event.id,
      fieldId: kind?.id ?? "",
      value: "Kaizen event",
    });
    const moved = await s.as("PUT", `/task/status/${event.id}`, {
      status: "standardized",
    });
    expect(moved.status).toBe(200);
    await s.settle();
    const titles = (await s.tasksOf(body.id)).map((task) => task.title);
    expect(titles).toContain("30-day follow-up: Packing line changeover");
    expect(titles).toContain("90-day sustain check: Packing line changeover");
  });

  it("keeps returns out of the credit column until approved", async () => {
    const s = await scene();
    const body = await s.create("returns-rma", "RMA");
    const columns = await db
      .select()
      .from(schema.columnTable)
      .where(eq(schema.columnTable.projectId, body.id));
    const approval = columns.find((column) => column.requiresApproval);
    expect(approval).toBeDefined();
    expect(columns.some((column) => column.locksTasks)).toBe(true);
    const [task] = (await s.tasksOf(body.id)).filter(
      (row) => row.columnId !== approval?.id,
    );
    const moved = await s.as("PUT", `/task/status/${task?.id}`, {
      status: approval?.slug,
    });
    expect(moved.status).toBe(409);
  });
});
