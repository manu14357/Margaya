import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  recordTaskLinkTable,
  workspaceAppTable,
  workspaceAutomationRunTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  forgetWorkspaceRules,
  settleWorkspaceRuleRuns,
} from "../../apps/api/src/workspace-rule/engine";
import { defaultRolePayloads } from "../../packages/permissions/src";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Workspace automation rules (D9): who may manage them, what a save
// checks, and runs that react to NCRs as the rule owner, only on records
// the owner may see, without touching project rules.

type User = typeof schema.userTable.$inferSelect;
type Rule = { id: string; enabled: boolean; updatedBy: string | null };
type Run = {
  ruleId: string;
  outcome: string;
  error: string | null;
  record: { id: string } | null;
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
  const openIssue = async (as: User = owner, projectId = project.id) => {
    const response = await request(
      as,
      "POST",
      `/quality/workspace/${workspace.id}/issues`,
      { projectId, title: "Burr on flange" },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const issue = (await response.json()) as { id: string; number: string };
    await settleWorkspaceRuleRuns();
    return issue;
  };
  const ruleBody = (projectId = followUps.id) => ({
    name: "Plan a fix",
    trigger: { type: "quality_issue_created" },
    actions: [
      {
        type: "create_task",
        projectId,
        title: "Fix {{record.number}}: {{record.title}}",
      },
    ],
  });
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
    ruleBody,
  };
}

async function tasksIn(projectId: string) {
  return db
    .select({ id: schema.taskTable.id, title: schema.taskTable.title })
    .from(schema.taskTable)
    .where(eq(schema.taskTable.projectId, projectId));
}

describe("workspace automation rules", () => {
  it("need workspace:manage_settings", async () => {
    const s = await scene();
    for (const [method, body] of [
      ["GET", undefined],
      ["POST", s.ruleBody()],
    ] as const) {
      const response = await s.request(s.member, method, s.rules, body);
      expect(response.status).toBe(403);
    }
    const created = await s.request(s.admin, "POST", s.rules, s.ruleBody());
    expect(created.status, await created.clone().text()).toBe(200);
  });

  it("refuse projects, people and variables outside the workspace", async () => {
    const s = await scene();
    const other = await createWorkspaceMember({ role: "owner" });
    const { project: foreign } = await createProjectFixture({
      workspaceId: other.workspace.id,
    });
    const foreignProject = await s.request(
      s.owner,
      "POST",
      s.rules,
      s.ruleBody(foreign.id),
    );
    expect(foreignProject.status).toBe(400);
    const foreignPerson = await s.request(s.owner, "POST", s.rules, {
      name: "Tell",
      trigger: { type: "quality_issue_closed" },
      actions: [{ type: "notify", userIds: [other.user.id] }],
    });
    expect(foreignPerson.status).toBe(400);
    const badVariable = await s.request(s.owner, "POST", s.rules, {
      ...s.ruleBody(),
      actions: [
        {
          type: "create_task",
          projectId: s.followUps.id,
          title: "{{task.secret}}",
        },
      ],
    });
    expect(badVariable.status).toBe(400);
  });

  it("create a linked task when an NCR is raised, and log the run", async () => {
    const s = await scene();
    const created = await s.request(s.owner, "POST", s.rules, s.ruleBody());
    const rule = (await created.json()) as Rule;
    expect(rule.updatedBy).toBe(s.owner.id);

    const issue = await s.openIssue();
    const followUps = await tasksIn(s.followUps.id);
    expect(followUps.map((task) => task.title)).toEqual([
      `Fix ${issue.number}: Burr on flange`,
    ]);
    const links = await db
      .select()
      .from(recordTaskLinkTable)
      .where(
        and(
          eq(recordTaskLinkTable.recordId, issue.id),
          eq(recordTaskLinkTable.taskId, followUps[0]?.id ?? ""),
        ),
      );
    expect(links).toHaveLength(1);

    const runs = await s.request(s.owner, "GET", `${s.rules}/runs`);
    const body = (await runs.json()) as { runs: Run[] };
    expect(body.runs[0]).toMatchObject({
      ruleId: rule.id,
      outcome: "success",
      record: { id: issue.id },
    });
  });

  it("run when a maintenance problem is reported, and not when an order is raised", async () => {
    const s = await scene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspace.id,
      appKey: "maintenance",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const created = await s.request(s.owner, "POST", s.rules, {
      ...s.ruleBody(),
      trigger: { type: "maintenance_request_created" },
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const maintenance = `/maintenance/workspace/${s.workspace.id}`;
    const set = await s.request(s.owner, "PUT", `${maintenance}/settings`, {
      requestProjectId: s.project.id,
    });
    expect(set.status, await set.clone().text()).toBe(200);
    const raised = await s.request(s.owner, "POST", "/maintenance/orders", {
      projectId: s.project.id,
      title: "Planned belt change",
    });
    expect(raised.status, await raised.clone().text()).toBe(200);
    await settleWorkspaceRuleRuns();
    expect(await tasksIn(s.followUps.id)).toHaveLength(0);
    const reported = await s.request(
      s.member,
      "POST",
      `${maintenance}/requests`,
      { title: "Belt slips" },
    );
    expect(reported.status, await reported.clone().text()).toBe(200);
    const { number } = (await reported.json()) as { number: string };
    await settleWorkspaceRuleRuns();
    expect((await tasksIn(s.followUps.id)).map((task) => task.title)).toEqual([
      `Fix ${number}: Belt slips`,
    ]);
  });

  it("do nothing while switched off, or while the app is off", async () => {
    const s = await scene();
    const created = await s.request(s.owner, "POST", s.rules, s.ruleBody());
    const rule = (await created.json()) as Rule;
    await s.request(s.owner, "PATCH", `${s.rules}/${rule.id}`, {
      enabled: false,
    });
    await s.openIssue();
    expect(await tasksIn(s.followUps.id)).toEqual([]);

    await s.request(s.owner, "PATCH", `${s.rules}/${rule.id}`, {
      enabled: true,
    });
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspace.id));
    // Events already in flight: the engine checks the app again.
    const { enqueueWorkspaceTrigger } = await import(
      "../../apps/api/src/workspace-rule/engine"
    );
    enqueueWorkspaceTrigger({
      type: "quality_issue_created",
      workspaceId: s.workspace.id,
      recordType: "quality_issue",
      recordId: "anything",
      projectId: s.project.id,
      taskId: null,
    });
    await settleWorkspaceRuleRuns();
    expect(await tasksIn(s.followUps.id)).toEqual([]);
  });

  it("skip a run once the rule's owner loses manage_settings", async () => {
    const s = await scene();
    const created = await s.request(s.admin, "POST", s.rules, s.ruleBody());
    const rule = (await created.json()) as Rule;
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "member" })
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, s.workspace.id),
          eq(schema.workspaceUserTable.userId, s.admin.id),
        ),
      );
    await s.openIssue();
    expect(await tasksIn(s.followUps.id)).toEqual([]);
    const [run] = await db
      .select()
      .from(workspaceAutomationRunTable)
      .where(eq(workspaceAutomationRunTable.ruleId, rule.id));
    expect(run).toMatchObject({ outcome: "skipped", error: "NO_RULE_OWNER" });
  });

  it("change the record's task only for an owner who may edit tasks", async () => {
    const s = await scene();
    const setPriority = {
      name: "Raise priority",
      trigger: { type: "quality_issue_created" },
      actions: [{ type: "set_task_priority", priority: "urgent" }],
    };
    const created = await s.request(s.admin, "POST", s.rules, setPriority);
    expect(created.status, await created.clone().text()).toBe(200);
    const rule = (await created.json()) as Rule;

    // Admins of this workspace lose task:update.
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "admin",
      permission: JSON.stringify({
        ...defaultRolePayloads.admin,
        task: (defaultRolePayloads.admin.task ?? []).filter(
          (action) => action !== "update",
        ),
      }),
    });
    const refused = await s.request(s.admin, "POST", s.rules, setPriority);
    expect(refused.status).toBe(403);

    await s.openIssue();
    const [run] = await db
      .select()
      .from(workspaceAutomationRunTable)
      .where(eq(workspaceAutomationRunTable.ruleId, rule.id));
    expect(run?.outcome).toBe("failed");
    expect(run?.actions).toEqual([
      expect.objectContaining({ status: "failed", error: "NOT_ALLOWED" }),
    ]);
  });

  it("delete a rule with its history", async () => {
    const s = await scene();
    const created = await s.request(s.owner, "POST", s.rules, s.ruleBody());
    const rule = (await created.json()) as Rule;
    await s.openIssue();
    const removed = await s.request(s.owner, "DELETE", `${s.rules}/${rule.id}`);
    expect(removed.status).toBe(200);
    const runs = await db
      .select()
      .from(workspaceAutomationRunTable)
      .where(eq(workspaceAutomationRunTable.ruleId, rule.id));
    expect(runs).toEqual([]);
    const again = await s.request(s.owner, "DELETE", `${s.rules}/${rule.id}`);
    expect(again.status).toBe(404);
  });

  it("never reach another workspace's rules", async () => {
    const s = await scene();
    const created = await s.request(s.owner, "POST", s.rules, s.ruleBody());
    const rule = (await created.json()) as Rule;
    const other = await createWorkspaceMember({ role: "owner" });
    const response = await s.request(
      other.user,
      "PATCH",
      `${s.rules}/${rule.id}`,
      { enabled: false },
    );
    expect(response.status).toBeGreaterThanOrEqual(403);
    const crossPath = await s.request(
      other.user,
      "DELETE",
      `/workspace-automation/${other.workspace.id}/${rule.id}`,
    );
    expect(crossPath.status).toBe(404);
  });
});
