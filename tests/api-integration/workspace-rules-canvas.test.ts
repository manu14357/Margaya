import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { encodeScope } from "../../apps/api/src/api-key/scope";
import { currentAutomation } from "../../apps/api/src/automation-rule/context";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  notificationTable,
  qualityIssueTable,
  taskAssigneeTable,
  workspaceAppTable,
  workspaceAutomationRuleTable,
  workspaceAutomationRunTable,
  workspaceAutomationWaitTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { eventContext, subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import {
  enqueueWorkspaceTrigger,
  forgetWorkspaceRules,
  RULE_FAILURE_LIMIT,
  resumeWorkspaceWaits,
  settleWorkspaceRuleRuns,
  sweepWorkspaceRuleRuns,
} from "../../apps/api/src/workspace-rule/engine";
import { defaultRolePayloads } from "../../packages/permissions/src";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Automation: canvas rules (conditions, branches, waits), the run
// history with every step, retries, rules that turn themselves off after
// failing, and ready-made automations.

type User = typeof schema.userTable.$inferSelect;
type Rule = {
  id: string;
  enabled: boolean;
  flow: unknown;
  templateKey: string | null;
  turnedOffReason: string | null;
};
type Run = {
  id: string;
  ruleId: string;
  outcome: string;
  retryOf: string | null;
  steps: { node: string; status: string }[];
};

beforeEach(async () => {
  await resetTestDatabase();
  forgetWorkspaceRules();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const { project } = await createProjectFixture({
    workspaceId: workspace.id,
    slug: "plant",
  });
  const { project: followUps } = await createProjectFixture({
    workspaceId: workspace.id,
    slug: "capa",
  });
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "quality",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const rules = `/workspace-automation/${workspace.id}`;
  const openIssue = async (title = "Burr on flange") => {
    const response = await request(
      owner,
      "POST",
      `/quality/workspace/${workspace.id}/issues`,
      { projectId: project.id, title },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const issue = (await response.json()) as { id: string };
    await settleWorkspaceRuleRuns();
    return issue;
  };
  const createRule = async (body: unknown, as: User = owner) => {
    const response = await request(as, "POST", rules, body);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Rule;
  };
  const runsOf = async (ruleId: string) => {
    const response = await request(
      owner,
      "GET",
      `${rules}/runs?ruleId=${ruleId}`,
    );
    expect(response.status).toBe(200);
    return ((await response.json()) as { runs: Run[] }).runs;
  };
  return {
    owner,
    admin,
    member,
    workspace,
    project,
    followUps,
    request,
    rules,
    openIssue,
    createRule,
    runsOf,
  };
}

async function taskTitles(projectId: string) {
  return (
    await db
      .select({ title: schema.taskTable.title })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.projectId, projectId))
  ).map((row) => row.title);
}

const createTask = (projectId: string, title: string) => ({
  type: "create_task",
  projectId,
  title,
  linkRecord: false,
});

describe("canvas rules", () => {
  it("refuse a canvas that loops, and accept a tree", async () => {
    const s = await scene();
    const loop = await s.request(s.owner, "POST", s.rules, {
      name: "Loop",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "a",
        nodes: [
          {
            kind: "action",
            id: "a",
            action: createTask(s.followUps.id, "x"),
            next: "b",
          },
          {
            kind: "action",
            id: "b",
            action: createTask(s.followUps.id, "y"),
            next: "a",
          },
        ],
      },
    });
    expect(loop.status).toBe(400);
    expect(await loop.text()).toContain("first step");
    const neither = await s.request(s.owner, "POST", s.rules, {
      name: "Empty",
      trigger: { type: "quality_issue_created" },
    });
    expect(neither.status).toBe(400);
  });

  it("follow the yes or no path of a condition and keep each step", async () => {
    const s = await scene();
    const rule = await s.createRule({
      name: "Sort NCRs",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "c",
        nodes: [
          {
            kind: "condition",
            id: "c",
            condition: { type: "title_contains", text: "burr" },
            yes: "y",
            no: "n",
          },
          {
            kind: "action",
            id: "y",
            action: createTask(s.followUps.id, "Deburr"),
            next: null,
          },
          {
            kind: "action",
            id: "n",
            action: createTask(s.followUps.id, "Look"),
            next: null,
          },
        ],
      },
    });
    expect(rule.flow).toBeTruthy();
    await s.openIssue("BURR on flange");
    await s.openIssue("Scratch");
    expect((await taskTitles(s.followUps.id)).sort()).toEqual([
      "Deburr",
      "Look",
    ]);
    const runs = await s.runsOf(rule.id);
    expect(runs.map((run) => run.steps.map((step) => step.status))).toEqual(
      expect.arrayContaining([
        ["yes", "applied"],
        ["no", "applied"],
      ]),
    );
  });

  it("pause at a wait and go on once, after it is over", async () => {
    const s = await scene();
    const rule = await s.createRule({
      name: "Later",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "w",
        nodes: [
          { kind: "wait", id: "w", minutes: 30, next: "a" },
          {
            kind: "action",
            id: "a",
            action: createTask(s.followUps.id, "Check later"),
            next: null,
          },
        ],
      },
    });
    await s.openIssue();
    let [run] = await s.runsOf(rule.id);
    expect(run?.outcome).toBe("waiting");
    expect(await taskTitles(s.followUps.id)).toEqual([]);
    expect(await resumeWorkspaceWaits(new Date())).toBe(0);

    const later = new Date(Date.now() + 31 * 60_000);
    expect(await resumeWorkspaceWaits(later)).toBe(1);
    expect(await resumeWorkspaceWaits(later)).toBe(0);
    expect(await taskTitles(s.followUps.id)).toEqual(["Check later"]);
    [run] = await s.runsOf(rule.id);
    expect(run?.outcome).toBe("success");
    expect(run?.steps.map((step) => step.status)).toEqual([
      "waiting",
      "applied",
    ]);
  });

  it("don't go on at another step that got the id of the next one", async () => {
    const s = await scene();
    const later = createTask(s.followUps.id, "Check later");
    const rule = await s.createRule({
      name: "Later",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "w",
        nodes: [
          { kind: "wait", id: "w", minutes: 30, next: "a" },
          { kind: "action", id: "a", action: later, next: null },
        ],
      },
    });
    await s.openIssue();
    // Wait and task were deleted, and a new step got the task's id.
    const changed = await s.request(s.owner, "PATCH", `${s.rules}/${rule.id}`, {
      flow: {
        start: "b",
        nodes: [
          { kind: "action", id: "b", action: later, next: "a" },
          {
            kind: "action",
            id: "a",
            action: createTask(s.followUps.id, "Wrong step"),
            next: null,
          },
        ],
      },
    });
    expect(changed.status, await changed.clone().text()).toBe(200);
    await resumeWorkspaceWaits(new Date(Date.now() + 31 * 60_000));
    expect(await taskTitles(s.followUps.id)).toEqual([]);
    const [run] = await s.runsOf(rule.id);
    expect(run).toMatchObject({ outcome: "skipped", error: "FLOW_CHANGED" });
  });

  it("remember over a wait, and on a retry, that an agent started it", async () => {
    const s = await scene();
    const rule = await s.createRule({
      name: "Later",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "w",
        nodes: [
          { kind: "wait", id: "w", minutes: 30, next: "a" },
          {
            kind: "action",
            id: "a",
            action: createTask(s.followUps.id, "Check later"),
            next: null,
          },
        ],
      },
    });
    const seen: (boolean | undefined)[] = [];
    subscribeToEvent<{ projectId?: string }>("task.created", async (data) => {
      if (data.projectId !== s.followUps.id) return;
      seen.push(currentAutomation()?.causedByAgent);
    });
    const issue = await s.openIssue();
    expect(
      (await db.select().from(workspaceAutomationWaitTable)).map(
        (wait) => wait.causedByAgent,
      ),
    ).toEqual([false]);
    await db.delete(workspaceAutomationWaitTable);

    // The same trigger, from an agent's change.
    const agent = await addWorkspaceMember(s.workspace.id, "member");
    await db
      .update(schema.userTable)
      .set({ kind: "agent" })
      .where(eq(schema.userTable.id, agent.id));
    await eventContext.run({ initiatorId: `${agent.id}:window` }, async () => {
      enqueueWorkspaceTrigger({
        type: "quality_issue_created",
        workspaceId: s.workspace.id,
        recordType: "quality_issue",
        recordId: issue.id,
        projectId: s.project.id,
        taskId: null,
      });
    });
    await settleWorkspaceRuleRuns();
    const [wait] = await db.select().from(workspaceAutomationWaitTable);
    expect(wait?.causedByAgent).toBe(true);
    const later = new Date(Date.now() + 31 * 60_000);
    expect(await resumeWorkspaceWaits(later)).toBe(1);
    await expect.poll(() => seen).toEqual([true]);

    const [run] = await db
      .update(workspaceAutomationRunTable)
      .set({ outcome: "failed" })
      .where(eq(workspaceAutomationRunTable.id, wait?.runId ?? ""))
      .returning();
    expect(run?.ruleId).toBe(rule.id);
    const retried = await s.request(
      s.owner,
      "POST",
      `${s.rules}/runs/${run?.id}/retry`,
    );
    expect(retried.status, await retried.clone().text()).toBe(200);
    const [again] = await db.select().from(workspaceAutomationWaitTable);
    expect(again?.causedByAgent).toBe(true);
  });

  it("drop a paused run when its rule is turned off", async () => {
    const s = await scene();
    const rule = await s.createRule({
      name: "Later",
      trigger: { type: "quality_issue_created" },
      flow: {
        start: "w",
        nodes: [
          { kind: "wait", id: "w", minutes: 5, next: "a" },
          {
            kind: "action",
            id: "a",
            action: createTask(s.followUps.id, "Never"),
            next: null,
          },
        ],
      },
    });
    await s.openIssue();
    await s.request(s.owner, "PATCH", `${s.rules}/${rule.id}`, {
      enabled: false,
    });
    await resumeWorkspaceWaits(new Date(Date.now() + 10 * 60_000));
    const [run] = await db
      .select()
      .from(workspaceAutomationRunTable)
      .where(eq(workspaceAutomationRunTable.ruleId, rule.id));
    expect(run).toMatchObject({ outcome: "skipped", error: "RULE_OFF" });
    expect(await taskTitles(s.followUps.id)).toEqual([]);
    expect(await db.select().from(workspaceAutomationWaitTable)).toEqual([]);
  });
});

describe("the runtime", () => {
  const failing = {
    name: "Broken",
    trigger: { type: "quality_issue_created" },
    actions: [{ type: "set_task_status", columnName: "No such column" }],
  };

  it("turns a rule off after failing in a row and tells its owner", async () => {
    const s = await scene();
    const rule = await s.createRule(failing, s.admin);
    for (let index = 0; index < RULE_FAILURE_LIMIT; index++) {
      await s.openIssue(`NCR ${index}`);
    }
    const [row] = await db
      .select()
      .from(workspaceAutomationRuleTable)
      .where(eq(workspaceAutomationRuleTable.id, rule.id));
    expect(row).toMatchObject({
      enabled: false,
      turnedOffReason: "failing",
      failureStreak: RULE_FAILURE_LIMIT,
    });
    const notices = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.userId, s.admin.id));
    expect(notices.some((notice) => notice.title?.includes("Broken"))).toBe(
      true,
    );
    const audits = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "automation.rule_turned_off"));
    expect(audits).toHaveLength(1);

    // Turning it on clears the reason and starts the count again.
    const on = await s.request(s.admin, "PATCH", `${s.rules}/${rule.id}`, {
      enabled: true,
    });
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({
      enabled: true,
      turnedOffReason: null,
      failureStreak: 0,
    });
  });

  it("retries a failed run with the rule as it is now", async () => {
    const s = await scene();
    const rule = await s.createRule(failing);
    await s.openIssue();
    const [failed] = await s.runsOf(rule.id);
    expect(failed?.outcome).toBe("failed");

    // A member may not retry, nor another workspace reach the run.
    const asMember = await s.request(
      s.member,
      "POST",
      `${s.rules}/runs/${failed?.id}/retry`,
    );
    expect(asMember.status).toBe(403);
    const other = await createWorkspaceMember({ role: "owner" });
    const cross = await s.request(
      other.user,
      "POST",
      `/workspace-automation/${other.workspace.id}/runs/${failed?.id}/retry`,
    );
    expect(cross.status).toBe(404);

    // Fix the rule, then retry.
    await s.request(s.owner, "PATCH", `${s.rules}/${rule.id}`, {
      actions: [createTask(s.followUps.id, "Fixed")],
    });
    const retried = await s.request(
      s.owner,
      "POST",
      `${s.rules}/runs/${failed?.id}/retry`,
    );
    expect(retried.status, await retried.clone().text()).toBe(200);
    const run = (await retried.json()) as Run;
    expect(run).toMatchObject({ outcome: "success", retryOf: failed?.id });
    expect(await taskTitles(s.followUps.id)).toEqual(["Fixed"]);

    const again = await s.request(
      s.owner,
      "POST",
      `${s.rules}/runs/${run.id}/retry`,
    );
    expect(again.status).toBe(409);

    // The first run is swept after 30 days; the retry stays as it was.
    await db
      .update(workspaceAutomationRunTable)
      .set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) })
      .where(eq(workspaceAutomationRunTable.id, failed?.id ?? ""));
    expect(await sweepWorkspaceRuleRuns()).toBe(1);
    expect(await s.runsOf(rule.id)).toEqual([run]);
  });
});

describe("trying a rule on a record", () => {
  it("answers not found to an API key without the record's area", async () => {
    const s = await scene();
    const issue = await s.openIssue("Crack in weld");
    const { app } = createApp();
    const tryWith = async (
      areas: Parameters<typeof encodeScope>[0]["areas"],
    ) => {
      const key = await createApiKey(
        s.owner,
        encodeScope({ access: "custom", areas }) ?? undefined,
      );
      mockAnonymousSession();
      const response = await app.request(`/api${s.rules}/test`, {
        method: "POST",
        headers: { ...key.headers, "content-type": "application/json" },
        body: JSON.stringify({
          trigger: { type: "quality_issue_created" },
          actions: [createTask(s.followUps.id, "Check {{record.title}}")],
          record: issue.id,
        }),
      });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      return { text, json: JSON.parse(text) };
    };
    const without = await tryWith({ workspace: "write" });
    expect(without.json).toEqual({
      record: null,
      blocked: "RECORD_NOT_FOUND",
      steps: [],
    });
    expect(without.text).not.toContain("Crack in weld");
    const allowed = await tryWith({
      workspace: "write",
      quality_issue: "read",
    });
    expect(allowed.json).toMatchObject({
      blocked: null,
      record: { id: issue.id, title: "Crack in weld" },
    });
  });
});

describe("the run history through an API key", () => {
  it("keeps the run but not its record without the record's area", async () => {
    const s = await scene();
    const rule = await s.createRule({
      name: "Follow up",
      trigger: { type: "quality_issue_created" },
      actions: [createTask(s.followUps.id, "Check it")],
    });
    const issue = await s.openIssue("Crack in weld");
    const { app } = createApp();
    const callWith = async (
      areas: Parameters<typeof encodeScope>[0]["areas"],
      method: string,
      path: string,
    ) => {
      const key = await createApiKey(
        s.owner,
        encodeScope({ access: "custom", areas }) ?? undefined,
      );
      mockAnonymousSession();
      const response = await app.request(`/api${s.rules}${path}`, {
        method,
        headers: key.headers,
      });
      const text = await response.text();
      expect(response.status, text).toBe(200);
      return { text, json: JSON.parse(text) };
    };
    const narrow = { workspace: "write" } as const;
    const wide = { workspace: "write", quality_issue: "read" } as const;
    const runs = `/runs?ruleId=${rule.id}`;
    const without = await callWith(narrow, "GET", runs);
    expect(without.json.runs).toEqual([
      expect.objectContaining({ ruleId: rule.id, record: null }),
    ]);
    expect(without.text).not.toContain("Crack in weld");
    const shown = { id: issue.id, title: "Crack in weld" };
    const allowed = await callWith(wide, "GET", runs);
    expect(allowed.json.runs[0].record).toMatchObject(shown);

    for (const [areas, record] of [
      [narrow, null],
      [wide, expect.objectContaining(shown)],
    ] as const) {
      const [run] = await db
        .update(workspaceAutomationRunTable)
        .set({ outcome: "failed" })
        .where(eq(workspaceAutomationRunTable.ruleId, rule.id))
        .returning();
      const retried = await callWith(areas, "POST", `/runs/${run?.id}/retry`);
      expect(retried.json).toMatchObject({ ruleId: rule.id, record });
    }
  });
});

describe("ready-made automations", () => {
  it("list what fits the apps and need workspace:manage_settings", async () => {
    const s = await scene();
    const asMember = await s.request(s.member, "GET", `${s.rules}/templates`);
    expect(asMember.status).toBe(403);
    const response = await s.request(s.owner, "GET", `${s.rules}/templates`);
    expect(response.status).toBe(200);
    const { templates } = (await response.json()) as {
      templates: { key: string; available: boolean }[];
    };
    const byKey = new Map(templates.map((entry) => [entry.key, entry]));
    expect(byKey.get("ncr_assign_lead")?.available).toBe(true);
    expect(byKey.get("sales_order_late_tell")?.available).toBe(false);
  });

  it("switch one on as a normal rule that assigns the NCR's task", async () => {
    const s = await scene();
    const missing = await s.request(
      s.owner,
      "POST",
      `${s.rules}/templates/ncr_assign_lead`,
      {},
    );
    expect(missing.status).toBe(400);
    const appOff = await s.request(
      s.owner,
      "POST",
      `${s.rules}/templates/sales_order_late_tell`,
      { userIds: [s.admin.id] },
    );
    expect(appOff.status).toBe(409);
    const unknown = await s.request(
      s.owner,
      "POST",
      `${s.rules}/templates/nope`,
      {},
    );
    expect(unknown.status).toBe(404);
    const memberTry = await s.request(
      s.member,
      "POST",
      `${s.rules}/templates/ncr_assign_lead`,
      { userIds: [s.admin.id] },
    );
    expect(memberTry.status).toBe(403);

    const created = await s.request(
      s.owner,
      "POST",
      `${s.rules}/templates/ncr_assign_lead`,
      { userIds: [s.admin.id], name: "Lead on NCRs" },
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const rule = (await created.json()) as Rule;
    expect(rule).toMatchObject({
      templateKey: "ncr_assign_lead",
      enabled: true,
    });

    const issue = await s.openIssue();
    const [row] = await db
      .select({ taskId: qualityIssueTable.taskId })
      .from(qualityIssueTable)
      .where(eq(qualityIssueTable.id, issue.id));
    const assignees = await db
      .select({ userId: taskAssigneeTable.userId })
      .from(taskAssigneeTable)
      .where(
        and(
          eq(taskAssigneeTable.taskId, row?.taskId ?? ""),
          eq(taskAssigneeTable.userId, s.admin.id),
        ),
      );
    expect(assignees).toHaveLength(1);
    const listed = await s.request(s.owner, "GET", `${s.rules}/templates`);
    const { templates } = (await listed.json()) as {
      templates: { key: string; ruleIds: string[] }[];
    };
    expect(
      templates.find((entry) => entry.key === "ncr_assign_lead")?.ruleIds,
    ).toEqual([rule.id]);
  });

  it("assign only for someone who may assign tasks, at save and at each run", async () => {
    const s = await scene();
    const adminMay = async (task: string[]) => {
      await db.delete(workspaceRoleTable);
      await db.insert(workspaceRoleTable).values({
        workspaceId: s.workspace.id,
        role: "admin",
        permission: JSON.stringify({ ...defaultRolePayloads.admin, task }),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    };
    const body = {
      name: "Lead on NCRs",
      trigger: { type: "quality_issue_created" },
      actions: [{ type: "assign_task", userIds: [s.member.id] }],
    };
    // Editing tasks is not assigning them.
    await adminMay(["read", "create", "update"]);
    const refused = await s.request(s.admin, "POST", s.rules, body);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("permission to assign tasks");
    const template = await s.request(
      s.admin,
      "POST",
      `${s.rules}/templates/ncr_assign_lead`,
      { userIds: [s.member.id] },
    );
    expect(template.status).toBe(403);

    // Nor through a key that may only edit them.
    const { app } = createApp();
    const withKey = async (task: string[]) => {
      const key = await createApiKey(s.owner, {
        workspace: ["read", "manage_settings"],
        task,
      });
      return app.request(`/api${s.rules}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...key.headers },
        body: JSON.stringify(body),
      });
    };
    expect((await withKey(["read", "update"])).status).toBe(403);
    const keyed = await withKey(["read", "assign"]);
    expect(keyed.status, await keyed.clone().text()).toBe(200);
    await db.delete(workspaceAutomationRuleTable);

    await adminMay(["read", "create", "assign"]);
    const rule = await s.createRule(body, s.admin);
    await s.openIssue("First");
    expect((await s.runsOf(rule.id))[0]?.outcome).toBe("success");

    await adminMay(["read", "create", "update"]);
    await s.openIssue("Second");
    const [run] = await s.runsOf(rule.id);
    expect(run?.outcome).toBe("failed");
    expect((run as { error?: string } | undefined)?.error).toBe("NOT_ALLOWED");
  });

  it("refuse assigning people from outside the workspace", async () => {
    const s = await scene();
    const stranger = await createWorkspaceMember({ role: "owner" });
    const response = await s.request(
      s.owner,
      "POST",
      `${s.rules}/templates/ncr_assign_lead`,
      { userIds: [stranger.user.id] },
    );
    expect(response.status).toBe(400);
  });
});
