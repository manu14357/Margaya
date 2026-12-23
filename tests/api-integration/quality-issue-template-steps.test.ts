import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// An NCR template's ordered, typed actions open as sub-tasks of a new NCR,
// and its reviewers are asked to approve the NCR's task. The creator and
// anyone who can't approve tasks in the project are left out.

beforeEach(async () => {
  await resetTestDatabase();
});

type User = Awaited<ReturnType<typeof createWorkspaceMember>>["user"];
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const admin = await addWorkspaceMember(workspaceId, "admin");
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const { project } = await createProjectFixture({ workspaceId });
  await db
    .insert(workspaceAppTable)
    .values({ workspaceId, appKey: "quality", enabled: true });
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const ok = async (...args: Parameters<typeof request>) => {
    const res = await request(...args);
    expect(res.status < 300, res.text).toBe(true);
    return res.json;
  };
  const w = `/quality/workspace/${workspaceId}`;
  return { owner, admin, member, viewer, project, request, ok, w };
}

const approvalOf = async (taskId: string) => {
  const [request] = await db
    .select()
    .from(taskApprovalRequestTable)
    .where(eq(taskApprovalRequestTable.taskId, taskId));
  if (!request) return null;
  const approvers = await db
    .select({ userId: taskApprovalApproverTable.userId })
    .from(taskApprovalApproverTable)
    .where(eq(taskApprovalApproverTable.requestId, request.id))
    .orderBy(asc(taskApprovalApproverTable.position));
  return { ...request, approverIds: approvers.map((row) => row.userId) };
};

describe("NCR template actions and reviewers", () => {
  it("keeps ordered actions and reviewers, and checks the reviewers", async () => {
    const s = await scene();
    const template = await s.ok(s.owner, "POST", `${s.w}/issue-templates`, {
      name: "Supplier burr",
      actions: [
        { kind: "containment", title: "Quarantine stock", dueInDays: 0 },
        { kind: "root_cause", title: "Find the cause", dueInDays: 7 },
        { kind: "verification", title: "Check the fix" },
      ],
      reviewerIds: [s.admin.id, s.member.id, s.admin.id],
      reviewersOrdered: true,
    });
    expect(template.actions).toEqual([
      { kind: "containment", title: "Quarantine stock", dueInDays: 0 },
      { kind: "root_cause", title: "Find the cause", dueInDays: 7 },
      { kind: "verification", title: "Check the fix", dueInDays: null },
    ]);
    // Repeats are dropped, the order is kept.
    expect(template.reviewerIds).toEqual([s.admin.id, s.member.id]);
    expect(template.reviewersOrdered).toBe(true);

    // Someone outside the workspace can't be a reviewer.
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const refused = await s.request(
      s.owner,
      "PATCH",
      `${s.w}/issue-templates/${template.id}`,
      { reviewerIds: [s.admin.id, stranger.id] },
    );
    expect(refused.status).toBe(400);

    // A member can't change templates.
    const memberTry = await s.request(
      s.member,
      "PATCH",
      `${s.w}/issue-templates/${template.id}`,
      { actions: [] },
    );
    expect(memberTry.status).toBe(403);

    const cleared = await s.ok(
      s.owner,
      "PATCH",
      `${s.w}/issue-templates/${template.id}`,
      { actions: [], reviewerIds: [] },
    );
    expect(cleared).toMatchObject({ actions: [], reviewerIds: [] });
  });

  it("opens the actions in order and asks the reviewers who may approve", async () => {
    const s = await scene();
    const template = await s.ok(s.owner, "POST", `${s.w}/issue-templates`, {
      name: "Supplier burr",
      title: "Burr from the supplier",
      actions: [
        { kind: "containment", title: "Quarantine stock", dueInDays: 0 },
        { kind: "root_cause", title: "Find the cause", dueInDays: 7 },
        { kind: "verification", title: "Check the fix" },
      ],
      // The viewer can't change tasks, and the member creates the NCR.
      reviewerIds: [s.viewer.id, s.admin.id, s.member.id, s.owner.id],
      reviewersOrdered: true,
    });
    const before = Date.now();
    const issue = await s.ok(s.member, "POST", `${s.w}/issues`, {
      projectId: s.project.id,
      templateId: template.id,
    });
    expect(issue.actions.map((a: Json) => [a.kind, a.title])).toEqual([
      ["containment", "Quarantine stock"],
      ["root_cause", "Find the cause"],
      ["verification", "Check the fix"],
    ]);
    const due = issue.actions.map((a: Json) =>
      a.dueDate ? new Date(a.dueDate).getTime() : null,
    );
    expect(Math.abs((due[0] ?? 0) - before)).toBeLessThan(60_000);
    expect(Math.abs((due[1] ?? 0) - before - 7 * 86_400_000)).toBeLessThan(
      60_000,
    );
    expect(due[2]).toBeNull();

    const approval = await approvalOf(issue.task.id);
    expect(approval).toMatchObject({
      status: "pending",
      ordered: true,
      requestedBy: s.member.id,
      reason: `${issue.number} Supplier burr`,
    });
    expect(approval?.approverIds).toEqual([s.admin.id, s.owner.id]);

    // Actions given in the body win over the template's.
    const own = await s.ok(s.member, "POST", `${s.w}/issues`, {
      projectId: s.project.id,
      templateId: template.id,
      actions: [{ kind: "correction", title: "Deburr by hand" }],
    });
    expect(own.actions.map((a: Json) => a.title)).toEqual(["Deburr by hand"]);
  });

  it("asks nobody when no reviewer may approve", async () => {
    const s = await scene();
    const template = await s.ok(s.owner, "POST", `${s.w}/issue-templates`, {
      name: "Own review",
      reviewerIds: [s.owner.id, s.viewer.id],
    });
    const issue = await s.ok(s.owner, "POST", `${s.w}/issues`, {
      projectId: s.project.id,
      title: "Scratch",
      templateId: template.id,
    });
    expect(await approvalOf(issue.task.id)).toBeNull();

    // A viewer still can't open an NCR from a template.
    const viewerTry = await s.request(s.viewer, "POST", `${s.w}/issues`, {
      projectId: s.project.id,
      title: "Scratch",
      templateId: template.id,
    });
    expect(viewerTry.status).toBe(403);
  });
});
