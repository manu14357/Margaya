import { and, eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import {
  forgetAutomationRules,
  settleAutomationRuns,
} from "../../apps/api/src/automation-rule/engine";
import {
  AUTOMATION_TIMER_LEASE,
  runAutomationTimers,
} from "../../apps/api/src/automation-rule/jobs";
import db from "../../apps/api/src/database";
import * as schema from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { automationScene } from "./helpers/automations";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The frontline rule upgrades through the real API and PostgreSQL: number
// conditions and field-change triggers, "create task" across projects with
// its save-time and run-time authorization, the loop guard, schedules and
// minute-level escalation from the timer job.

type Rule = { id: string; enabled: boolean };
type Run = {
  ruleId: string;
  taskId: string | null;
  outcome: string;
  error: string | null;
  triggerType: string;
  actions: { type: string; status: string; error?: string }[];
};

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
  const s = await automationScene();
  const columnsOf = async (projectId: string) =>
    db
      .select()
      .from(schema.columnTable)
      .where(eq(schema.columnTable.projectId, projectId));
  const webColumns = await columnsOf(s.web.project.id);
  const column = (slug: string, columns = webColumns) => {
    const found = columns.find((entry) => entry.slug === slug);
    if (!found) throw new Error(`no column ${slug}`);
    return found;
  };
  const projectId = s.web.project.id;
  const apiId = s.api.project.id;
  const createRule = (
    body: Record<string, unknown>,
    user = s.ada,
    project = projectId,
  ) => s.as(user)("POST", `/automation-rule/${project}`, body);
  const task = (values: Parameters<typeof s.createTask>[0] = {}) =>
    s.createTask({ status: "to-do", updatedAt: new Date(), ...values });
  const settle = async () => {
    for (let round = 0; round < 8; round += 1) await settleAutomationRuns();
    await settleAuditWrites();
  };
  const runs = async (project = projectId) =>
    (
      await s.ok<{ runs: Run[] }>(
        s.ada,
        "GET",
        `/automation-rule/${project}/runs?limit=100`,
      )
    ).runs;
  const tasksIn = (project: string) =>
    db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.projectId, project));
  const setRole = (userId: string, role: string) =>
    db
      .update(schema.workspaceUserTable)
      .set({ role })
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, s.workspaceId),
          eq(schema.workspaceUserTable.userId, userId),
        ),
      );
  const addRole = (role: string, permission: Record<string, string[]>) =>
    db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role,
      permission: JSON.stringify(permission),
    });
  /** Makes every timed rule due at `slot` and runs the timer job at `now`. */
  const tick = async (now: Date, slot = now) => {
    await db
      .update(schema.automationRuleTable)
      // Keeps updatedAt: escalation windows start at the last save.
      .set({ nextRunAt: slot, updatedAt: sql`updated_at` })
      .where(eq(schema.automationRuleTable.enabled, true));
    await db
      .delete(schema.jobLeaseTable)
      .where(eq(schema.jobLeaseTable.name, AUTOMATION_TIMER_LEASE));
    const result = await runAutomationTimers(now);
    await settle();
    return result;
  };
  return {
    ...s,
    apiId,
    column,
    columnsOf,
    projectId,
    createRule,
    task,
    settle,
    runs,
    tasksIn,
    setRole,
    addRole,
    tick,
  };
}

async function numberField(projectId: string, name = "Torque") {
  const [field] = await db
    .insert(schema.customFieldDefinitionTable)
    .values({ projectId, name, type: "number" })
    .returning();
  if (!field) throw new Error("no field");
  return field;
}

describe("API integration: frontline automation rules", () => {
  it("fires on a number field crossing a threshold and compares numbers", async () => {
    const s = await scene();
    const torque = await numberField(s.projectId);
    const [text] = await db
      .insert(schema.customFieldDefinitionTable)
      .values({ projectId: s.projectId, name: "Shift", type: "text" })
      .returning();

    // Number comparisons need a number field.
    const wrongType = await s.createRule({
      name: "Bad",
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          { field: "custom_field", fieldId: text?.id, op: "gt", value: "3" },
        ],
      },
      actions: [{ type: "set_priority", priority: "high" }],
    });
    expect(wrongType.status).toBe(400);
    expect(await wrongType.text()).toContain(
      "not available for this field's type",
    );

    const rule = await s.createRule({
      name: "Torque over tolerance",
      trigger: {
        type: "custom_field_changed",
        fieldId: torque.id,
        crosses: { op: "gt", value: 40 },
      },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldId: torque.id,
            op: "between",
            value: "0",
            to: "40",
            previous: true,
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        {
          type: "add_comment",
          template:
            "{{change.field}} went from {{change.from}} to {{change.to}}",
        },
      ],
    });
    expect(rule.status, await rule.clone().text()).toBe(200);

    const target = await s.task({ title: "Station 4" });
    const set = (value: string) =>
      s.ok(s.owner, "PUT", "/custom-field/value", {
        taskId: target.id,
        fieldId: torque.id,
        value,
      });
    await set("38");
    await s.settle();
    await set("41.5");
    await s.settle();
    // Staying over the limit is not a new crossing.
    await set("45");
    await s.settle();

    const [row] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, target.id));
    expect(row?.priority).toBe("urgent");
    const runs = await s.runs();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.triggerType).toBe("custom_field_changed");
    const comments = await db
      .select({ content: schema.activityTable.content })
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, target.id),
          eq(schema.activityTable.type, "comment"),
        ),
      );
    expect(comments.map((comment) => comment.content).join(" ")).toContain(
      "Torque went from 38 to 41.5",
    );
  });

  it("creates a linked task in another project, checking the saver's rights", async () => {
    const s = await scene();
    const apiColumns = await s.columnsOf(s.apiId);
    const body = {
      name: "Nonconformance to corrective action",
      trigger: { type: "label_added", labels: ["ncr"] },
      actions: [
        {
          type: "create_task",
          projectId: s.apiId,
          title: "CAPA for {{task.key}}: {{task.title}}",
          description: "Raised from {{task.key}} in {{project.name}}",
          columnId: s.column("in-progress", apiColumns).id,
          priority: "high",
          assigneeIds: [s.mia.id],
          dueInDays: 3,
          labels: ["capa"],
          link: "blocked_by",
        },
      ],
    };

    // A role that manages projects but can't create tasks may not save it.
    await s.addRole("planner", {
      project: ["read", "update"],
      task: ["read"],
      workspace: ["read"],
    });
    await s.setRole(s.vic.id, "planner");
    const denied = await s.createRule(body, s.vic);
    expect(denied.status).toBe(403);

    // Another workspace's project reads as missing.
    const stranger = await createWorkspaceMember({ userName: "Zed" });
    const foreign = await createProjectFixture({
      workspaceId: stranger.workspace.id,
      slug: "foreign",
    });
    const elsewhere = await s.createRule({
      ...body,
      actions: [
        { type: "create_task", projectId: foreign.project.id, title: "x" },
      ],
    });
    expect(elsewhere.status).toBe(400);
    expect(await elsewhere.text()).toContain("project not found");

    const saved = await s.createRule(body);
    expect(saved.status, await saved.clone().text()).toBe(200);
    const rule = (await saved.json()) as Rule;

    const source = await s.task({ title: "Burr on bracket" });
    await s.ok(s.owner, "POST", "/label", {
      name: "ncr",
      color: "#ff0000",
      taskId: source.id,
      workspaceId: s.workspaceId,
    });
    await s.settle();

    const created = await s.tasksIn(s.apiId);
    expect(created).toHaveLength(1);
    const capa = created[0];
    expect(capa?.title).toBe(`CAPA for WEB-${source.number}: Burr on bracket`);
    expect(capa?.status).toBe("in-progress");
    expect(capa?.priority).toBe("high");
    expect(capa?.dueDate).not.toBeNull();
    expect(capa?.createdBy).toBeNull();
    const assignees = await db
      .select({ userId: schema.taskAssigneeTable.userId })
      .from(schema.taskAssigneeTable)
      .where(eq(schema.taskAssigneeTable.taskId, capa?.id ?? ""));
    expect(assignees.map((row) => row.userId)).toEqual([s.mia.id]);
    const labels = await db
      .select({ name: schema.labelTable.name })
      .from(schema.labelTable)
      .where(eq(schema.labelTable.taskId, capa?.id ?? ""));
    expect(labels.map((row) => row.name)).toEqual(["capa"]);
    // blocked_by: the source blocks the new task.
    const relations = await db
      .select()
      .from(schema.taskRelationTable)
      .where(eq(schema.taskRelationTable.targetTaskId, capa?.id ?? ""));
    expect(relations).toEqual([
      expect.objectContaining({
        sourceTaskId: source.id,
        relationType: "blocks",
      }),
    ]);
    // The ordinary create path wrote the new task's history.
    const history = await db
      .select({ type: schema.activityTable.type })
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, capa?.id ?? ""));
    expect(history.length).toBeGreaterThan(0);

    // Every run checks the saver again: once Ada can't create tasks, the
    // action fails and nothing is created.
    await s.setRole(s.ada.id, "viewer");
    const second = await s.task({ title: "Scratch on housing" });
    await s.ok(s.owner, "POST", "/label", {
      name: "ncr",
      color: "#ff0000",
      taskId: second.id,
      workspaceId: s.workspaceId,
    });
    await s.settle();
    expect(await s.tasksIn(s.apiId)).toHaveLength(1);
    const ruleRuns = await db
      .select()
      .from(schema.automationRunTable)
      .where(eq(schema.automationRunTable.ruleId, rule.id));
    expect(ruleRuns.map((run) => run.error)).toContain("NOT_ALLOWED");
  });

  it("keeps restricted target projects hidden from rules", async () => {
    const s = await scene();
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.apiId));
    // A member-level role that may manage projects, outside the api project.
    await s.addRole("lead", {
      project: ["read", "update"],
      task: ["create", "read", "update"],
      workspace: ["read"],
    });
    await s.setRole(s.mia.id, "lead");
    const body = {
      name: "Escalate to maintenance",
      trigger: { type: "task_created" },
      actions: [{ type: "create_task", projectId: s.apiId, title: "Fix it" }],
    };
    const hidden = await s.createRule(body, s.mia);
    expect(hidden.status).toBe(400);
    expect(await hidden.text()).toContain("project not found");

    // People a created task would be assigned to must see the target.
    const outsider = await s.createRule({
      ...body,
      actions: [
        {
          type: "create_task",
          projectId: s.apiId,
          title: "Fix it",
          assigneeIds: [s.mia.id],
        },
      ],
    });
    expect(outsider.status).toBe(400);
    expect(await outsider.text()).toContain("can't see the target project");

    // An admin sees it and may save the rule.
    expect((await s.createRule(body)).status).toBe(200);
  });

  it("never lets created tasks loop through the same rules", async () => {
    const s = await scene();
    await s.ok(s.ada, "POST", `/automation-rule/${s.projectId}`, {
      name: "Follow-up in web",
      trigger: { type: "task_created" },
      actions: [
        { type: "create_task", title: "Follow up {{task.key}}" },
        { type: "create_task", projectId: s.apiId, title: "Mirror" },
      ],
    });
    await s.ok(s.ada, "POST", `/automation-rule/${s.apiId}`, {
      name: "Back to web",
      trigger: { type: "task_created" },
      actions: [{ type: "create_task", projectId: s.projectId, title: "Echo" }],
    });

    await s.ok(s.owner, "POST", `/task/${s.projectId}`, {
      title: "Start",
      description: "",
      status: "to-do",
      priority: "medium",
    });
    await s.settle();

    // Start → (web rule) Follow up + Mirror → (api rule) Echo; the web
    // rule is in the chain, so Echo and Follow up trigger nothing more.
    const web = await s.tasksIn(s.projectId);
    const api = await s.tasksIn(s.apiId);
    expect(web.map((task) => task.title).sort()).toEqual([
      "Echo",
      "Follow up WEB-1",
      "Start",
    ]);
    expect(api.map((task) => task.title)).toEqual(["Mirror"]);
  });

  it("runs schedules on matching open tasks, once per slot", async () => {
    const s = await scene();
    const saved = await s.ok<Rule & { id: string }>(
      s.ada,
      "POST",
      `/automation-rule/${s.projectId}`,
      {
        name: "Shift handover",
        trigger: {
          type: "schedule",
          repeat: "daily",
          time: "06:00",
          timezone: "UTC",
        },
        conditions: {
          op: "and",
          conditions: [
            { field: "status", op: "is", columnIds: [s.column("to-do").id] },
          ],
        },
        actions: [{ type: "add_label", label: "handover" }],
      },
    );
    const [stored] = await db
      .select({ nextRunAt: schema.automationRuleTable.nextRunAt })
      .from(schema.automationRuleTable)
      .where(eq(schema.automationRuleTable.id, saved.id));
    expect(stored?.nextRunAt?.getUTCHours()).toBe(6);
    expect(stored?.nextRunAt?.getUTCMinutes()).toBe(0);

    const open = await s.task({ title: "Open" });
    const doing = await s.task({ title: "Doing", status: "in-progress" });
    const done = await s.task({ title: "Done", status: "done" });

    const slot = new Date("2026-12-04T06:00:00Z");
    const now = new Date("2026-12-04T06:00:20Z");
    expect((await s.tick(now, slot)).fired).toBe(1);
    // The same slot again (a second instance) fires nothing new.
    expect((await s.tick(now, slot)).fired).toBe(0);

    const labelled = await db
      .select({ taskId: schema.labelTable.taskId })
      .from(schema.labelTable)
      .where(eq(schema.labelTable.name, "handover"));
    expect(labelled.map((row) => row.taskId)).toEqual([open.id]);
    expect([doing.id, done.id]).not.toContain(labelled[0]?.taskId);

    // The claim moved the rule to its next slot.
    const [after] = await db
      .select({ nextRunAt: schema.automationRuleTable.nextRunAt })
      .from(schema.automationRuleTable)
      .where(eq(schema.automationRuleTable.id, saved.id));
    expect(after?.nextRunAt?.toISOString()).toBe("2026-12-05T06:00:00.000Z");
  });

  it("creates one task per slot for a project schedule", async () => {
    const s = await scene();
    const bad = await s.createRule({
      name: "Bad",
      trigger: {
        type: "schedule",
        repeat: "weekdays",
        time: "14:00",
        target: "project",
      },
      actions: [{ type: "set_priority", priority: "high" }],
    });
    expect(bad.status).toBe(400);

    await s.ok(s.ada, "POST", `/automation-rule/${s.projectId}`, {
      name: "Afternoon handover",
      trigger: {
        type: "schedule",
        repeat: "weekdays",
        time: "14:00",
        target: "project",
      },
      actions: [
        { type: "create_task", title: "Handover {{today}} · {{project.name}}" },
      ],
    });
    const slot = new Date("2026-12-04T14:00:00Z");
    await s.tick(new Date("2026-12-04T14:00:05Z"), slot);
    await s.tick(new Date("2026-12-04T14:00:05Z"), slot);
    const tasks = await s.tasksIn(s.projectId);
    expect(tasks.map((task) => task.title)).toEqual([
      "Handover 2026-12-04 · Integration Project",
    ]);
    const runs = await s.runs();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.taskId).toBe(tasks[0]?.id);
  });

  it("escalates tasks nobody started within the minutes, once each", async () => {
    const s = await scene();
    const rule = await s.ok<Rule>(
      s.ada,
      "POST",
      `/automation-rule/${s.projectId}`,
      {
        name: "Line stop not answered",
        trigger: { type: "not_started_within", minutes: 10 },
        conditions: {
          op: "and",
          conditions: [{ field: "labels", op: "contains", labels: ["andon"] }],
        },
        actions: [
          { type: "set_priority", priority: "urgent" },
          { type: "notify", roles: ["lead"], workspaceRoles: ["owner"] },
        ],
      },
    );
    const now = new Date();
    const minutesAgo = (minutes: number) =>
      new Date(now.getTime() - minutes * 60_000);
    // Escalation covers deadlines after the rule was saved.
    await db
      .update(schema.automationRuleTable)
      .set({ updatedAt: minutesAgo(60) })
      .where(eq(schema.automationRuleTable.id, rule.id));
    await db
      .update(schema.projectTable)
      .set({ leadUserId: s.mia.id })
      .where(eq(schema.projectTable.id, s.projectId));

    const late = await s.task({ title: "Late", createdAt: minutesAgo(12) });
    const fresh = await s.task({ title: "Fresh", createdAt: minutesAgo(5) });
    const started = await s.task({
      title: "Started",
      status: "in-progress",
      createdAt: minutesAgo(12),
    });
    const assigned = await s.task({
      title: "Assigned",
      createdAt: minutesAgo(12),
    });
    const plain = await s.task({ title: "Plain", createdAt: minutesAgo(12) });
    const old = await s.task({ title: "Old", createdAt: minutesAgo(90) });
    await db.insert(schema.taskAssigneeTable).values({
      taskId: assigned.id,
      userId: s.mia.id,
      position: 0,
    });
    for (const target of [late, fresh, started, assigned, old]) {
      await db.insert(schema.labelTable).values({
        name: "andon",
        color: "#ff0000",
        taskId: target.id,
        workspaceId: s.workspaceId,
      });
    }

    const urgent = async () =>
      (
        await db
          .select({ title: schema.taskTable.title })
          .from(schema.taskTable)
          .where(
            and(
              eq(schema.taskTable.projectId, s.projectId),
              eq(schema.taskTable.priority, "urgent"),
            ),
          )
      )
        .map((row) => row.title)
        .sort();

    expect((await s.tick(now)).fired).toBe(2);
    // "started" is the default: an assignment alone is no answer.
    expect(await urgent()).toEqual(["Assigned", "Late"]);
    expect((await s.tick(now)).fired).toBe(0);

    // Six minutes later the fresh one is late too.
    expect((await s.tick(new Date(now.getTime() + 6 * 60_000))).fired).toBe(1);
    expect(await urgent()).toEqual(["Assigned", "Fresh", "Late"]);
    expect(plain.id).toBeTruthy();

    const notified = await db
      .select({ userId: schema.notificationTable.userId })
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.type, "automation_notice"));
    // The lead (Mia) and the owner, for each of the three tasks.
    expect(new Set(notified.map((row) => row.userId))).toEqual(
      new Set([s.mia.id, s.owner.id]),
    );
    expect(notified).toHaveLength(6);
    const runs = await db
      .select()
      .from(schema.automationRunTable)
      .where(
        inArray(schema.automationRunTable.taskId, [late.id, fresh.id, old.id]),
      );
    expect(runs.map((run) => run.taskId).sort()).toEqual(
      [late.id, fresh.id].sort(),
    );
  });

  it("turns timed rules off with the rule", async () => {
    const s = await scene();
    const rule = await s.ok<Rule>(
      s.ada,
      "POST",
      `/automation-rule/${s.projectId}`,
      {
        name: "Every 15 minutes",
        trigger: { type: "schedule", repeat: "minutes", every: 15 },
        actions: [{ type: "set_priority", priority: "high" }],
      },
    );
    const nextRun = async () =>
      (
        await db
          .select({ nextRunAt: schema.automationRuleTable.nextRunAt })
          .from(schema.automationRuleTable)
          .where(eq(schema.automationRuleTable.id, rule.id))
      )[0]?.nextRunAt ?? null;
    expect(await nextRun()).not.toBeNull();
    await s.ok(s.ada, "PATCH", `/automation-rule/${s.projectId}/${rule.id}`, {
      enabled: false,
    });
    expect(await nextRun()).toBeNull();

    const every7 = await s.createRule({
      name: "Every 7",
      trigger: { type: "schedule", repeat: "minutes", every: 7 },
      actions: [{ type: "set_priority", priority: "high" }],
    });
    expect(every7.status).toBe(400);
  });

  it("compares list fields per element and follows renamed options", async () => {
    const s = await scene();
    const torque = await numberField(s.projectId);
    const lines = await s.ok<{ id: string }>(s.owner, "POST", "/custom-field", {
      projectId: s.projectId,
      name: "Lines",
      type: "multi_select",
      options: ["Line 1", "Line 3"],
    });

    // List operators only fit list fields.
    const wrong = await s.createRule({
      name: "Bad",
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldId: torque.id,
            op: "contains_any",
            values: ["1"],
          },
        ],
      },
      actions: [{ type: "set_priority", priority: "high" }],
    });
    expect(wrong.status).toBe(400);
    expect(await wrong.text()).toContain("not available");

    const created = await s.createRule({
      name: "Line 3 joined",
      trigger: {
        type: "custom_field_changed",
        fieldId: lines.id,
        to: "Line 3",
      },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldId: lines.id,
            op: "contains_all",
            values: ["Line 1", "Line 3"],
          },
        ],
      },
      actions: [{ type: "set_priority", priority: "urgent" }],
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const rule = (await created.json()) as Rule;

    const target = await s.task({ title: "Changeover" });
    const set = (value: string) =>
      s.ok(s.owner, "PUT", "/custom-field/value", {
        taskId: target.id,
        fieldId: lines.id,
        value,
      });
    await set('["Line 1"]');
    await s.settle();
    const priorityOf = async () =>
      (
        await db
          .select({ priority: schema.taskTable.priority })
          .from(schema.taskTable)
          .where(eq(schema.taskTable.id, target.id))
      )[0]?.priority;
    expect(await priorityOf()).not.toBe("urgent");
    await set('["Line 1","Line 3"]');
    await s.settle();
    expect(await priorityOf()).toBe("urgent");

    // Renaming an option moves the rule's trigger and conditions with it.
    await s.ok(s.owner, "PATCH", `/custom-field/${lines.id}`, {
      options: ["Line 1", "Line 3 north"],
      renamedOptions: [{ from: "Line 3", to: "Line 3 north" }],
    });
    const [stored] = await db
      .select()
      .from(schema.automationRuleTable)
      .where(eq(schema.automationRuleTable.id, rule.id));
    expect(stored?.trigger).toMatchObject({ to: "Line 3 north" });
    expect(JSON.stringify(stored?.conditions)).toContain(
      '["Line 1","Line 3 north"]',
    );
  });

  it("fires on formula values and bulk edits", async () => {
    const s = await scene();
    const good = await numberField(s.projectId, "Good");
    const scrap = await numberField(s.projectId, "Scrap");
    const total = await s.ok<{ id: string }>(s.owner, "POST", "/custom-field", {
      projectId: s.projectId,
      name: "Total",
      type: "formula",
      formula: {
        expression: {
          type: "arithmetic",
          op: "add",
          left: { type: "field", fieldId: good.id },
          right: { type: "field", fieldId: scrap.id },
        },
      },
    });
    const overRule = await s.createRule({
      name: "Batch over 100",
      trigger: {
        type: "custom_field_changed",
        fieldId: total.id,
        crosses: { op: "gt", value: 100 },
      },
      conditions: {
        op: "and",
        conditions: [
          { field: "custom_field", fieldId: total.id, op: "gte", value: "100" },
        ],
      },
      actions: [{ type: "set_priority", priority: "urgent" }],
    });
    expect(overRule.status, await overRule.clone().text()).toBe(200);
    const scrapRule = await s.createRule({
      name: "Scrap logged",
      trigger: { type: "custom_field_changed", fieldId: scrap.id },
      actions: [
        {
          type: "add_comment",
          template: "{{change.field}} now {{change.to}}",
        },
      ],
    });
    expect(scrapRule.status).toBe(200);

    const target = await s.task({ title: "Batch 7" });
    await s.ok(s.owner, "PUT", "/custom-field/value", {
      taskId: target.id,
      fieldId: good.id,
      value: "60",
    });
    await s.settle();
    // A bulk edit fires its own field's rules and the formulas reading it.
    await s.ok(s.owner, "PUT", "/custom-field/value/bulk", {
      taskIds: [target.id],
      fieldId: scrap.id,
      value: "50",
    });
    await s.settle();

    const [row] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, target.id));
    expect(row?.priority).toBe("urgent");
    const comments = await db
      .select({ content: schema.activityTable.content })
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, target.id),
          eq(schema.activityTable.type, "comment"),
        ),
      );
    expect(comments.map((comment) => comment.content).join(" ")).toContain(
      "Scrap now 50",
    );
    const runs = await s.runs();
    expect(runs.map((run) => run.triggerType).sort()).toEqual([
      "custom_field_changed",
      "custom_field_changed",
    ]);
  });

  it("fires when an approval is decided, by outcome", async () => {
    const s = await scene();
    const rule = await s.createRule({
      name: "Rejected sign-off",
      trigger: { type: "approval_resolved", outcomes: ["rejected"] },
      actions: [{ type: "set_priority", priority: "urgent" }],
    });
    expect(rule.status, await rule.clone().text()).toBe(200);

    const target = await s.task({ title: "First article" });
    const request = await s.ok<{ current: { id: string } | null }>(
      s.owner,
      "POST",
      `/task-approval/task/${target.id}`,
      { approverIds: [s.ada.id], reason: "Sign off the first article" },
    );
    await s.settle();
    expect(await s.runs()).toHaveLength(0);
    await s.ok(s.ada, "POST", `/task-approval/task/${target.id}/decision`, {
      requestId: request.current?.id,
      decision: "rejected",
    });
    await s.settle();
    const [row] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, target.id));
    expect(row?.priority).toBe("urgent");
    expect((await s.runs()).map((run) => run.triggerType)).toEqual([
      "approval_resolved",
    ]);
  });
});
