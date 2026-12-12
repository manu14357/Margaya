import { and, eq, isNotNull, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  gaugeTable,
  inspectionChecklistTable,
  inspectionRunTable,
  itemTable,
  jobLeaseTable,
  notificationTable,
  projectMemberTable,
  qualityActionTable,
  qualityIssueLinkTable,
  qualityIssueTable,
  registerItemTable,
  taskTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { runGaugeDueAlerts } from "../../apps/api/src/quality/jobs";
import {
  GAUGE_FAILED_TYPE,
  notifyGaugeOwner,
} from "../../apps/api/src/quality/notify";
import { claimTaskNumber } from "../../apps/api/src/task/controllers/claim-task-numbers";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The Quality app end to end: the app gate, roles, workspace boundaries,
// the NCR life cycle with its close rules (blocks, acknowledged warnings,
// the closed column's lock) and reverse states, gauges with calibration,
// and the gauge gate on a measured inspection answer.

type User = typeof schema.userTable.$inferSelect;
type Problem = { code: string; severity: "warn" | "block" };
type Issue = {
  id: string;
  number: string;
  task: { id: string; status: string };
  containment: string;
  lines: { total: number; pending: number };
  lineItems: { id: string; disposition: string }[];
  links: { id: string; targetType: string; referenceText: string | null }[];
  actions: { taskId: string; kind: string }[];
  closedAt: string | null;
};
type Gauge = {
  registerItemId: string;
  number: string;
  status: string;
  lastResult: string | null;
  nextCalibrationDue: string | null;
  records: { id: string; result: string }[];
};

beforeEach(async () => {
  await resetTestDatabase();
});

async function ok<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
  });
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "quality",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { app } = createApp();
  const request = async (
    prefix: string,
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/${prefix}${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const call = (as: User, method: string, path: string, body?: unknown) =>
    request("quality", as, method, path, body);
  const inspection = (as: User, method: string, path: string, body?: unknown) =>
    request("inspection", as, method, path, body);
  // The cross-app record routes (history, linked tasks).
  const records = (as: User, method: string, path: string) =>
    request("workspace", as, method, `/${workspace.id}/records${path}`);
  const w = `/workspace/${workspace.id}`;
  const open = async (title = "Bore out of tolerance", as: User = owner) =>
    ok<Issue>(
      await call(as, "POST", `${w}/issues`, { projectId: project.id, title }),
    );
  const addAsset = async (
    code: string,
    kind: "asset" | "location" = "asset",
  ) => {
    const [item] = await db
      .insert(registerItemTable)
      .values({ workspaceId: workspace.id, kind, name: `Item ${code}`, code })
      .returning();
    if (!item) throw new Error("register item");
    return item;
  };
  return {
    owner,
    member,
    viewer,
    workspace,
    project,
    columns,
    call,
    inspection,
    records,
    w,
    open,
    addAsset,
  };
}

async function taskColumn(taskId: string) {
  const [row] = await db
    .select({ slug: schema.columnTable.slug })
    .from(schema.taskTable)
    .innerJoin(
      schema.columnTable,
      eq(schema.columnTable.id, schema.taskTable.columnId),
    )
    .where(eq(schema.taskTable.id, taskId));
  return row?.slug ?? null;
}

describe("app gate and permissions", () => {
  it("answers 403 APP_DISABLED while Quality is off", async () => {
    const s = await scene({ appOn: false });
    const res = await s.call(s.owner, "GET", `${s.w}/issues`);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("APP_DISABLED");
    expect((await s.call(s.owner, "GET", `${s.w}/gauges`)).status).toBe(403);
  });

  it("lets members open and work NCRs, keeps closing and gauges to admins, viewers only read", async () => {
    const s = await scene();
    const issue = await s.open("Scratched housing", s.member);
    expect(issue.number).toMatch(/^QI-0*1$/);
    const line = await ok<Issue>(
      await s.call(s.member, "POST", `/issue/${issue.id}/lines`, {
        description: "Housing 12-A",
        quantity: 4,
      }),
    );
    const lineId = line.lineItems[0]?.id;
    expect(
      (
        await s.call(
          s.member,
          "PUT",
          `/issue/${issue.id}/lines/${lineId}/disposition`,
          {
            disposition: "scrap",
          },
        )
      ).status,
    ).toBe(403);
    expect(
      (await s.call(s.member, "POST", `/issue/${issue.id}/close`, {})).status,
    ).toBe(403);

    expect(
      (
        await s.call(s.viewer, "POST", `${s.w}/issues`, {
          projectId: s.project.id,
          title: "X",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await s.call(s.viewer, "PATCH", `/issue/${issue.id}`, {
          severity: "major",
        })
      ).status,
    ).toBe(403);
    expect((await s.call(s.viewer, "GET", `${s.w}/issues`)).status).toBe(200);
    expect((await s.call(s.viewer, "GET", `/issue/${issue.id}`)).status).toBe(
      200,
    );

    const asset = await s.addAsset("CAL-1");
    expect(
      (await s.call(s.member, "PUT", `/gauge/${asset.id}`, {})).status,
    ).toBe(403);
    expect(
      (
        await s.call(s.member, "PATCH", `${s.w}/settings`, {
          gaugeGate: "warn",
        })
      ).status,
    ).toBe(403);
    expect((await s.call(s.member, "GET", `${s.w}/gauges`)).status).toBe(200);
  });

  it("hides another workspace's NCRs and gauges", async () => {
    const s = await scene();
    const issue = await s.open();
    const asset = await s.addAsset("CAL-1");
    await ok(await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {}));
    const other = await createWorkspaceMember({ role: "owner" });
    expect((await s.call(other.user, "GET", `/issue/${issue.id}`)).status).toBe(
      404,
    );
    expect(
      (await s.call(other.user, "POST", `/issue/${issue.id}/close`, {})).status,
    ).toBe(404);
    expect([403, 404]).toContain(
      (await s.call(other.user, "GET", `/gauge/${asset.id}`)).status,
    );
    expect([403, 404]).toContain(
      (await s.call(other.user, "GET", `${s.w}/issues`)).status,
    );
  });
});

describe("NCR life cycle", () => {
  it("refuses undecided material, asks to acknowledge open actions, then closes and reopens", async () => {
    const s = await scene();
    const issue = await s.open();
    expect(issue.containment).toBe("not_needed");

    let detail = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/lines`, {
        description: "Shaft 40 mm",
        lotOrSerial: "LOT-7",
        quantity: 12,
      }),
    );
    const lineId = detail.lineItems[0]?.id ?? "";
    expect(detail.lines).toEqual({ total: 1, pending: 1 });

    // Undecided material blocks; a block is never acknowledged away.
    let res = await s.call(s.owner, "POST", `/issue/${issue.id}/close`, {
      acknowledgedWarnings: ["pending_lines"],
    });
    expect(res.status).toBe(422);
    let body = (await res.json()) as { code: string; problems: Problem[] };
    expect(body.code).toBe("PREFLIGHT_BLOCKED");
    expect(body.problems.map((p) => p.code)).toContain("pending_lines");

    detail = await ok<Issue>(
      await s.call(
        s.owner,
        "PUT",
        `/issue/${issue.id}/lines/${lineId}/disposition`,
        {
          disposition: "rework",
        },
      ),
    );
    expect(detail.lines.pending).toBe(0);

    // An open containment action is a warning to acknowledge.
    detail = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/actions`, {
        kind: "containment",
        title: "Quarantine the lot",
      }),
    );
    expect(detail.containment).toBe("uncontained");
    res = await s.call(s.owner, "POST", `/issue/${issue.id}/close`, {});
    expect(res.status).toBe(409);
    body = (await res.json()) as { code: string; problems: Problem[] };
    expect(body.code).toBe("PREFLIGHT_WARNINGS");
    expect(body.problems.map((p) => p.code)).toEqual(["open_actions"]);
    expect(
      (await ok<Issue>(await s.call(s.owner, "GET", `/issue/${issue.id}`)))
        .closedAt,
    ).toBeNull();

    const closed = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/close`, {
        acknowledgedWarnings: ["open_actions"],
      }),
    );
    expect(closed.closedAt).not.toBeNull();
    expect(await taskColumn(issue.task.id)).toBe("done");
    // A repeated close changes nothing.
    const again = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/close`, {
        acknowledgedWarnings: ["open_actions"],
      }),
    );
    expect(again.closedAt).toBe(closed.closedAt);

    await settleAuditWrites();
    const audit = await db
      .select({
        action: auditLogTable.action,
        label: auditLogTable.targetLabel,
      })
      .from(auditLogTable)
      .where(
        and(
          eq(auditLogTable.workspaceId, s.workspace.id),
          eq(auditLogTable.targetId, issue.id),
        ),
      );
    expect(
      audit.filter((row) => row.action === "quality.issue_closed"),
    ).toEqual([{ action: "quality.issue_closed", label: issue.number }]);

    expect(
      (await s.call(s.owner, "POST", `/issue/${issue.id}/reopen`, {})).status,
    ).toBe(400);
    const reopened = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/reopen`, {
        reason: "Customer found more parts",
      }),
    );
    expect(reopened.closedAt).toBeNull();
    expect(await taskColumn(issue.task.id)).toBe("in-progress");
    expect(
      (
        await s.call(s.owner, "POST", `/issue/${issue.id}/reopen`, {
          reason: "Twice",
        })
      ).status,
    ).toBe(409);
  });

  it("closes into a locking column and reopens through the locked-task path", async () => {
    const s = await scene();
    await db
      .update(schema.columnTable)
      .set({ locksTasks: true })
      .where(eq(schema.columnTable.id, s.columns.done.id));
    const issue = await s.open();
    await ok(
      await s.call(s.owner, "POST", `/issue/${issue.id}/close`, {
        acknowledgedWarnings: ["no_lines"],
      }),
    );
    expect(await taskColumn(issue.task.id)).toBe("done");
    // The locked task refuses NCR edits until it is reopened.
    expect(
      (
        await s.call(s.owner, "POST", `/issue/${issue.id}/lines`, {
          description: "Late part",
        })
      ).status,
    ).toBe(409);
    const reopened = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/reopen`, {
        reason: "Wrong lot recorded",
      }),
    );
    expect(reopened.closedAt).toBeNull();
    expect(await taskColumn(issue.task.id)).toBe("in-progress");
  });

  it("undoes lines, dispositions, links and actions, keeps one NCR per task, and deletes", async () => {
    const s = await scene();
    const issue = await s.open();
    expect(
      (
        await s.call(s.owner, "POST", `${s.w}/issues`, {
          taskId: issue.task.id,
        })
      ).status,
    ).toBe(409);

    let detail = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/lines`, {
        description: "Bracket",
      }),
    );
    const lineId = detail.lineItems[0]?.id ?? "";
    await ok(
      await s.call(
        s.owner,
        "PUT",
        `/issue/${issue.id}/lines/${lineId}/disposition`,
        {
          disposition: "concession",
        },
      ),
    );
    detail = await ok<Issue>(
      await s.call(
        s.owner,
        "PUT",
        `/issue/${issue.id}/lines/${lineId}/disposition`,
        {
          disposition: "pending",
        },
      ),
    );
    expect(detail.lines.pending).toBe(1);
    detail = await ok<Issue>(
      await s.call(s.owner, "DELETE", `/issue/${issue.id}/lines/${lineId}`),
    );
    expect(detail.lines.total).toBe(0);

    const asset = await s.addAsset("PRESS-4");
    await ok(
      await s.call(s.owner, "POST", `/issue/${issue.id}/links`, {
        targetType: "asset",
        registerItemId: asset.id,
      }),
    );
    detail = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/links`, {
        targetType: "reference",
        referenceKind: "supplier",
        referenceText: "Acme Castings",
      }),
    );
    expect(detail.links.map((link) => link.targetType).sort()).toEqual([
      "asset",
      "reference",
    ]);
    for (const link of detail.links) {
      detail = await ok<Issue>(
        await s.call(s.owner, "DELETE", `/issue/${issue.id}/links/${link.id}`),
      );
    }
    expect(detail.links).toEqual([]);

    detail = await ok<Issue>(
      await s.call(s.member, "POST", `/issue/${issue.id}/actions`, {
        kind: "corrective",
        title: "Change the fixture",
      }),
    );
    const action = detail.actions[0];
    expect(action?.kind).toBe("corrective");
    detail = await ok<Issue>(
      await s.call(
        s.member,
        "PATCH",
        `/issue/${issue.id}/actions/${action?.taskId}`,
        {
          kind: "preventive",
        },
      ),
    );
    expect(detail.actions[0]?.kind).toBe("preventive");
    detail = await ok<Issue>(
      await s.call(
        s.member,
        "DELETE",
        `/issue/${issue.id}/actions/${action?.taskId}`,
      ),
    );
    expect(detail.actions).toEqual([]);
    // Untyping keeps the sub-task itself.
    const [subTask] = await db
      .select({ id: schema.taskTable.id })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, action?.taskId ?? ""));
    expect(subTask).toBeDefined();

    expect(
      (await s.call(s.viewer, "DELETE", `/issue/${issue.id}`)).status,
    ).toBe(403);
    await ok(await s.call(s.member, "DELETE", `/issue/${issue.id}`));
    expect((await s.call(s.owner, "GET", `/issue/${issue.id}`)).status).toBe(
      404,
    );
    const taskIssue = await ok<{ issue: Issue | null }>(
      await s.call(s.owner, "GET", `/task/${issue.task.id}/issue`),
    );
    expect(taskIssue.issue).toBeNull();
  });
});

describe("an NCR with its material and actions", () => {
  it("opens whole, counts its type and lists the actions by owner", async () => {
    const s = await scene();
    const [unit] = await db
      .insert(unitTable)
      .values({
        workspaceId: s.workspace.id,
        code: "pcs",
        name: "Pieces",
        dimension: "count",
      })
      .returning();
    const [item] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspace.id,
        number: "FLG-010",
        kind: "part",
        name: "Flange",
        unitId: unit?.id ?? "",
      })
      .returning();
    const type = await ok<{ id: string }>(
      await s.call(s.owner, "POST", `${s.w}/issue-types`, {
        name: "Dimensional",
      }),
    );
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const create = (itemId?: string) =>
      s.call(s.owner, "POST", `${s.w}/issues`, {
        projectId: s.project.id,
        title: "Burrs on the flange",
        issueTypeId: type.id,
        assigneeIds: [s.member.id],
        dueDate: yesterday,
        lines: [{ itemId, description: "Flange FLG-010", quantity: 6.5 }],
        actions: [
          { kind: "containment", title: "Quarantine the lot" },
          { kind: "verification", title: "Check the next lot" },
        ],
      });
    const other = await scene();
    // A line may name an item only where the Items app is on.
    const off = await create(item?.id);
    expect(off.status).toBe(403);
    expect(await off.json()).toMatchObject({ code: "APP_DISABLED" });
    for (const { workspace, owner } of [s, other]) {
      await db.insert(workspaceAppTable).values({
        workspaceId: workspace.id,
        appKey: "items",
        enabled: true,
        enabledBy: owner.id,
      });
    }
    const missing = await create(`${item?.id}-x`);
    expect(missing.status, await missing.text()).toBe(404);
    const issue = await ok<Issue>(await create(item?.id));
    expect(issue).toMatchObject({
      containment: "uncontained",
      lines: { total: 1, pending: 1 },
      task: { assignees: [{ id: s.member.id }] },
      lineItems: [{ itemId: item?.id, quantity: 6.5 }],
    });
    expect(issue.actions.map((action) => action.kind).sort()).toEqual([
      "containment",
      "verification",
    ]);
    // An item of another workspace is as good as none.
    expect(
      (
        await other.call(other.owner, "POST", `${other.w}/issues`, {
          projectId: other.project.id,
          title: "Not mine",
          lines: [{ itemId: item?.id, description: "Flange" }],
        })
      ).status,
    ).toBe(404);

    const types = await ok<{ types: { id: string; issueCount: number }[] }>(
      await s.call(s.owner, "GET", `${s.w}/issue-types`),
    );
    expect(types.types.find((row) => row.id === type.id)?.issueCount).toBe(1);

    const added = await ok<Issue>(
      await s.call(s.owner, "POST", `/issue/${issue.id}/actions`, {
        kind: "root_cause",
        title: "Find the cause",
        assigneeIds: [s.member.id],
        dueDate: yesterday,
      }),
    );
    expect(added.actions).toHaveLength(3);
    const mine = async (as: User) =>
      (
        await ok<{ actions: { title: string }[] }>(
          await s.call(as, "GET", `${s.w}/actions?assigneeId=me`),
        )
      ).actions.map((action) => action.title);
    expect(await mine(s.member)).toEqual(["Find the cause"]);
    expect(await mine(s.owner)).toEqual([]);
    expect(
      await ok(await s.call(s.owner, "GET", `${s.w}/dashboard`)),
    ).toMatchObject({ uncontained: 1, overdueActions: 1 });
  });
});

describe("the NCR list's dates", () => {
  it("includes the whole of the last day", async () => {
    const s = await scene();
    const issue = await s.open();
    const list = async (query: string) =>
      (
        await ok<{ issues: { id: string }[] }>(
          await s.call(s.owner, "GET", `${s.w}/issues?${query}`),
        )
      ).issues.map((row) => row.id);
    const today = new Date().toISOString().slice(0, 10);
    expect(await list(`from=${today}&to=${today}`)).toEqual([issue.id]);
    expect(await list("to=2020-01-01")).toEqual([]);
  });
});

describe("restricted projects", () => {
  it("hides an NCR of a restricted project from members outside it, on the record routes too", async () => {
    const s = await scene();
    const insider = await addWorkspaceMember(s.workspace.id, "member");
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    await db.insert(projectMemberTable).values({
      projectId: s.project.id,
      userId: insider.id,
      role: "member",
    });
    const issue = await s.open("Secret supplier defect");
    const asset = await s.addAsset("CAL-9");
    await ok(await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {}));

    for (const path of [
      `/quality_issue/${issue.id}/history`,
      `/quality_issue/${issue.id}/tasks`,
    ]) {
      expect((await s.records(insider, "GET", path)).status).toBe(200);
      const hidden = await s.records(s.member, "GET", path);
      expect(hidden.status).toBe(404);
      expect(await hidden.text()).not.toContain("Secret supplier defect");
    }
    expect((await s.call(s.member, "GET", `/issue/${issue.id}`)).status).toBe(
      404,
    );
    const list = await ok<{ issues: { id: string }[] }>(
      await s.call(s.member, "GET", `${s.w}/issues`),
    );
    expect(list.issues).toEqual([]);

    // A gauge is a workspace-level register item: every reader sees it.
    expect(
      (await s.records(s.member, "GET", `/gauge/${asset.id}/history`)).status,
    ).toBe(200);
  });

  it("follows the NCR's task into a restricted project, even before the stored project catches up", async () => {
    const s = await scene();
    const insider = await addWorkspaceMember(s.workspace.id, "member");
    const { project: secret, columns: secretColumns } =
      await createProjectFixture({ workspaceId: s.workspace.id });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, secret.id));
    await db.insert(projectMemberTable).values({
      projectId: secret.id,
      userId: insider.id,
      role: "member",
    });

    const issue = await s.open("Moved supplier defect");
    await ok(
      await s.call(s.owner, "POST", `/issue/${issue.id}/actions`, {
        kind: "containment",
        title: "Quarantine the lot",
      }),
    );
    // Visible to the member while the task is in the open project.
    const before = await ok<{ issues: { id: string }[] }>(
      await s.call(s.member, "GET", `${s.w}/issues`),
    );
    expect(before.issues.map((row) => row.id)).toContain(issue.id);

    // The task moves; quality_issue.project_id still names the open project
    // (the state before the task.moved subscriber runs).
    await db
      .update(schema.taskTable)
      .set({
        projectId: secret.id,
        columnId: secretColumns.todo.id,
        number: await claimTaskNumber(secret.id),
      })
      .where(eq(schema.taskTable.id, issue.task.id));

    const list = await ok<{ issues: { id: string }[] }>(
      await s.call(s.member, "GET", `${s.w}/issues`),
    );
    expect(list.issues).toEqual([]);
    const search = await s.call(
      s.member,
      "GET",
      `${s.w}/issues?q=${encodeURIComponent("Moved supplier")}`,
    );
    const found = await ok<{ issues: { id: string }[] }>(search);
    expect(found.issues).toEqual([]);
    const detail = await s.call(s.member, "GET", `/issue/${issue.id}`);
    expect(detail.status).toBe(404);
    expect(await detail.text()).not.toContain("Moved supplier defect");
    const dashboard = await ok<{ open: number }>(
      await s.call(s.member, "GET", `${s.w}/dashboard`),
    );
    expect(dashboard.open).toBe(0);
    const actions = await ok<{ actions: { issue: { id: string } }[] }>(
      await s.call(s.member, "GET", `${s.w}/actions?state=all`),
    );
    expect(actions.actions).toEqual([]);

    // The insider sees it, and a new CAPA sub-task opens next to its parent.
    const seen = await ok<Issue & { projectId: string }>(
      await s.call(insider, "GET", `/issue/${issue.id}`),
    );
    expect(seen.projectId).toBe(secret.id);
    const withAction = await ok<Issue>(
      await s.call(insider, "POST", `/issue/${issue.id}/actions`, {
        kind: "correction",
        title: "Rework the lot",
      }),
    );
    const correction = withAction.actions.find(
      (action) => action.kind === "correction",
    );
    const [subTask] = await db
      .select({ projectId: schema.taskTable.projectId })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, correction?.taskId ?? ""));
    expect(subTask?.projectId).toBe(secret.id);
  });

  it("keeps a hidden project's actions and an inspection's hidden NCR from other members", async () => {
    const s = await scene();
    const { project: secret, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, secret.id));
    const secretTask = async (title: string) => {
      const [task] = await db
        .insert(taskTable)
        .values({
          projectId: secret.id,
          title,
          number: await claimTaskNumber(secret.id),
          status: columns[0]?.slug ?? "to-do",
          createdBy: s.owner.id,
        })
        .returning();
      if (!task) throw new Error("no task");
      return task;
    };

    // An action in the hidden project: its state still counts, its row and
    // title stay with those who can see the project.
    const issue = await s.open("Scratched housing");
    const action = await secretTask("Secret containment");
    await db.insert(qualityActionTable).values({
      taskId: action.id,
      issueId: issue.id,
      workspaceId: s.workspace.id,
      kind: "containment",
    });
    const asOwner = await ok<Issue>(
      await s.call(s.owner, "GET", `/issue/${issue.id}`),
    );
    expect(asOwner.actions.map((row) => row.taskId)).toEqual([action.id]);
    const response = await s.call(s.member, "GET", `/issue/${issue.id}`);
    expect(await response.clone().text()).not.toContain("Secret containment");
    const asMember = await ok<Issue>(response);
    expect(asMember.actions).toEqual([]);
    expect(asMember.containment).toBe(asOwner.containment);

    // An open project's inspection whose NCR was opened in the hidden one.
    const [inspected] = await db
      .insert(taskTable)
      .values({
        projectId: s.project.id,
        title: "Incoming check",
        number: await claimTaskNumber(s.project.id),
        status: "to-do",
        createdBy: s.owner.id,
      })
      .returning();
    const [checklist] = await db
      .insert(inspectionChecklistTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: s.project.id,
        name: "Incoming",
      })
      .returning();
    if (!inspected || !checklist) throw new Error("no inspection");
    const [run] = await db
      .insert(inspectionRunTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: s.project.id,
        taskId: inspected.id,
        checklistId: checklist.id,
        status: "completed",
        failedCount: 1,
      })
      .returning();
    if (!run) throw new Error("no run");
    const hiddenIssue = await ok<Issue>(
      await s.call(s.owner, "POST", `${s.w}/issues`, {
        projectId: secret.id,
        title: "Secret supplier defect",
      }),
    );
    await db.insert(qualityIssueLinkTable).values({
      issueId: hiddenIssue.id,
      workspaceId: s.workspace.id,
      targetType: "inspection_run",
      inspectionRunId: run.id,
    });
    const raise = (as: User) =>
      s.call(as, "POST", `${s.w}/issues/from-inspection`, { runId: run.id });
    const refused = await raise(s.member);
    expect(refused.status).toBe(409);
    const text = await refused.text();
    expect(text).not.toContain(hiddenIssue.id);
    expect(text).not.toContain(hiddenIssue.number);
    expect(text).not.toContain("Secret supplier defect");
    expect((await raise(s.owner)).status).toBe(200);
  });

  it("moves the NCR's stored project along with its task", async () => {
    const s = await scene();
    const { project: other } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const issue = await s.open("Moving NCR");
    const { app } = createApp();
    mockAuthenticatedSession(s.owner);
    const moved = await app.request(`/api/task/move/${issue.task.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destinationProjectId: other.id }),
    });
    expect(moved.status, await moved.clone().text()).toBe(200);
    // The subscriber is fire-and-forget; give it a moment.
    let stored: string | undefined;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const [row] = await db
        .select({ projectId: qualityIssueTable.projectId })
        .from(qualityIssueTable)
        .where(eq(qualityIssueTable.id, issue.id));
      stored = row?.projectId;
      if (stored === other.id) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(stored).toBe(other.id);
  });
});

describe("gauges and calibration", () => {
  it("alerts once for each gauge due within the workspace's window", async () => {
    const s = await scene();
    await ok(
      await s.call(s.owner, "PATCH", `${s.w}/settings`, {
        calibrationProjectId: s.project.id,
      }),
    );
    const day = 24 * 60 * 60 * 1000;
    const now = new Date();
    const add = async (code: string, dueInDays: number) => {
      const asset = await s.addAsset(code);
      await ok(await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {}));
      await db
        .update(gaugeTable)
        .set({
          nextCalibrationDue: new Date(now.getTime() + dueInDays * day),
        })
        .where(eq(gaugeTable.registerItemId, asset.id));
      return asset;
    };
    const overdue = await add("CAL-1", -1);
    const soon = await add("CAL-2", 3);
    const later = await add("CAL-3", 400);

    await db.delete(jobLeaseTable);
    expect(await runGaugeDueAlerts(now)).toMatchObject({
      alerted: 2,
      tasks: 2,
    });
    // The task is opened in their name, so only this notice tells them.
    await expect
      .poll(async () =>
        db.$count(
          notificationTable,
          and(
            eq(notificationTable.userId, s.owner.id),
            eq(notificationTable.type, "gauge_due"),
          ),
        ),
      )
      .toBe(2);
    const alertedIds = (
      await db
        .select({ id: gaugeTable.registerItemId })
        .from(gaugeTable)
        .where(isNotNull(gaugeTable.alertedDueAt))
    ).map((row) => row.id);
    expect(alertedIds.sort()).toEqual([overdue.id, soon.id].sort());
    expect(alertedIds).not.toContain(later.id);

    // The same due date is alerted once only.
    await db.delete(jobLeaseTable);
    expect(await runGaugeDueAlerts(now)).toMatchObject({ alerted: 0 });
  });

  it("tells nobody about a gauge they may not read", async () => {
    const s = await scene();
    const asset = await s.addAsset("CAL-7");
    await ok(
      await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {
        ownerId: s.member.id,
      }),
    );
    // The member looks after it, but their role lost the gauges since.
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "no_gauges",
      permission: JSON.stringify({
        workspace: ["read"],
        quality_issue: ["read"],
      }),
    });
    await db
      .update(workspaceUserTable)
      .set({ role: "no_gauges" })
      .where(eq(workspaceUserTable.userId, s.member.id));
    const notices = () =>
      db
        .select({
          userId: notificationTable.userId,
          type: notificationTable.type,
        })
        .from(notificationTable)
        .where(like(notificationTable.type, "gauge_%"));
    await notifyGaugeOwner({
      type: GAUGE_FAILED_TYPE,
      workspaceId: s.workspace.id,
      registerItemId: asset.id,
    });
    // Whoever made it a gauge hears instead, so it does not pass unseen.
    expect(await notices()).toEqual([
      { userId: s.owner.id, type: "gauge_failed" },
    ]);
  });

  it("tells the owner about a failed gauge and finishes the calibration task on a pass", async () => {
    const s = await scene();
    const asset = await s.addAsset("CAL-9");
    await ok(
      await s.call(s.owner, "PATCH", `${s.w}/settings`, {
        calibrationProjectId: s.project.id,
      }),
    );
    await ok(
      await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {
        ownerId: s.member.id,
      }),
    );
    const calibrate = async (result: "pass" | "fail") =>
      ok<Gauge & { dueTask: { id: string } | null }>(
        await s.call(s.owner, "POST", `/gauge/${asset.id}/calibrations`, {
          calibratedAt: new Date().toISOString(),
          result,
        }),
      );
    await calibrate("fail");
    await expect
      .poll(async () =>
        db
          .select({ type: notificationTable.type })
          .from(notificationTable)
          .where(eq(notificationTable.userId, s.member.id)),
      )
      .toContainEqual({ type: "gauge_failed" });

    await db.delete(jobLeaseTable);
    expect(await runGaugeDueAlerts()).toMatchObject({ alerted: 1, tasks: 1 });
    const [row] = await db
      .select({ taskId: gaugeTable.dueTaskId })
      .from(gaugeTable)
      .where(eq(gaugeTable.registerItemId, asset.id));
    expect(row?.taskId).toBeTruthy();

    expect((await calibrate("pass")).dueTask).toBeNull();
    const [task] = await db
      .select({ completedAt: taskTable.completedAt })
      .from(taskTable)
      .where(eq(taskTable.id, row?.taskId ?? ""));
    expect(task?.completedAt).not.toBeNull();
  });

  it("makes an asset a gauge, records calibrations, removes and restores it", async () => {
    const s = await scene();
    const location = await s.addAsset("BAY-1", "location");
    expect(
      (await s.call(s.owner, "PUT", `/gauge/${location.id}`, {})).status,
    ).toBe(400);

    const asset = await s.addAsset("MIC-25");
    let gauge = await ok<Gauge>(
      await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {
        calibrationIntervalDays: 180,
      }),
    );
    expect(gauge.number).toMatch(/^GA-0*1$/);
    expect(gauge.status).toBe("pending");

    const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect(
      (
        await s.call(s.owner, "POST", `/gauge/${asset.id}/calibrations`, {
          calibratedAt: future,
          result: "pass",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.call(s.member, "POST", `/gauge/${asset.id}/calibrations`, {
          calibratedAt: new Date().toISOString(),
          result: "pass",
        })
      ).status,
    ).toBe(403);

    gauge = await ok<Gauge>(
      await s.call(s.owner, "POST", `/gauge/${asset.id}/calibrations`, {
        calibratedAt: new Date(Date.now() - 86_400_000).toISOString(),
        result: "fail",
        asFound: [{ label: "25 mm", nominal: 25, reading: 25.02, unit: "mm" }],
      }),
    );
    expect(gauge.status).toBe("failed");
    gauge = await ok<Gauge>(
      await s.call(s.owner, "POST", `/gauge/${asset.id}/calibrations`, {
        calibratedAt: new Date().toISOString(),
        result: "pass",
      }),
    );
    expect(gauge.status).toBe("in_calibration");
    expect(gauge.nextCalibrationDue).not.toBeNull();
    expect(gauge.records.map((record) => record.result)).toEqual([
      "pass",
      "fail",
    ]);

    await ok(await s.call(s.owner, "DELETE", `/gauge/${asset.id}`));
    expect((await s.call(s.owner, "GET", `/gauge/${asset.id}`)).status).toBe(
      404,
    );
    expect((await s.call(s.owner, "DELETE", `/gauge/${asset.id}`)).status).toBe(
      404,
    );

    // Making it a gauge again brings its calibration history back, under a
    // new number (numbers are never reused).
    gauge = await ok<Gauge>(
      await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {}),
    );
    expect(gauge.number).toMatch(/^GA-0*2$/);
    const history = await ok<{ records: { result: string }[] }>(
      await s.call(s.owner, "GET", `/gauge/${asset.id}/calibrations`),
    );
    expect(history.records).toHaveLength(2);
  });

  it("gates a measured inspection answer on the gauge's calibration", async () => {
    const s = await scene();
    await db
      .update(schema.projectTable)
      .set({ inspectionsEnabled: true })
      .where(eq(schema.projectTable.id, s.project.id));
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: s.project.id,
        title: "Lot 7 first-article",
        number: await claimTaskNumber(s.project.id),
        status: "to-do",
        createdBy: s.owner.id,
      })
      .returning();
    const checklist = await ok<{ id: string }>(
      await s.inspection(
        s.owner,
        "POST",
        `/project/${s.project.id}/checklists`,
        {
          name: "First article",
          sections: [
            {
              id: "dims",
              title: "Dimensions",
              items: [
                {
                  id: "bore",
                  kind: "number",
                  label: "Bore",
                  nominal: 25,
                  tolMinus: 0.05,
                  tolPlus: 0.05,
                  unit: "mm",
                },
              ],
            },
          ],
        },
      ),
    );
    const run = await ok<{ id: string }>(
      await s.inspection(s.owner, "POST", `/task/${task?.id}`, {
        checklistId: checklist.id,
        start: true,
      }),
    );
    const answer = (body: Record<string, unknown>) =>
      s.inspection(s.owner, "PUT", `/run/${run.id}/items/bore`, {
        numberValue: 25.01,
        ...body,
      });

    const asset = await s.addAsset("BORE-GAUGE");
    // Not a gauge yet.
    expect((await answer({ gaugeId: asset.id })).status).toBe(400);
    await ok(await s.call(s.owner, "PUT", `/gauge/${asset.id}`, {}));

    // Never calibrated: blocked by default.
    let res = await answer({ gaugeId: asset.id });
    expect(res.status).toBe(422);
    let body = (await res.json()) as { code: string; problems: Problem[] };
    expect(body).toMatchObject({
      code: "PREFLIGHT_BLOCKED",
      problems: [{ code: "gauge_pending", severity: "block" }],
    });

    // With the gate set to warn, the warning must be acknowledged.
    await ok(
      await s.call(s.owner, "PATCH", `${s.w}/settings`, { gaugeGate: "warn" }),
    );
    res = await answer({ gaugeId: asset.id });
    expect(res.status).toBe(409);
    body = (await res.json()) as { code: string; problems: Problem[] };
    expect(body.code).toBe("PREFLIGHT_WARNINGS");
    let detail = await ok<{
      answers: {
        itemId: string;
        gaugeId: string | null;
        gaugeStatus: string | null;
      }[];
    }>(
      await answer({
        gaugeId: asset.id,
        acknowledgedWarnings: ["gauge_pending"],
      }),
    );
    expect(detail.answers.find((a) => a.itemId === "bore")).toMatchObject({
      gaugeId: asset.id,
      gaugeStatus: "pending",
    });

    // Calibrated: accepted without a question.
    await ok(
      await s.call(s.owner, "POST", `/gauge/${asset.id}/calibrations`, {
        calibratedAt: new Date().toISOString(),
        result: "pass",
      }),
    );
    detail = await ok(await answer({ gaugeId: asset.id }));
    expect(detail.answers.find((a) => a.itemId === "bore")?.gaugeStatus).toBe(
      "in_calibration",
    );

    // A retired gauge never measures, even with the gate set to warn.
    const retire = (status: "retired" | "in_service") =>
      db
        .update(registerItemTable)
        .set({ status })
        .where(eq(registerItemTable.id, asset.id));
    await retire("retired");
    res = await answer({
      gaugeId: asset.id,
      acknowledgedWarnings: ["gauge_retired"],
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      problems: [{ code: "gauge_retired", severity: "block" }],
    });
    expect(
      await ok(await s.call(s.owner, "GET", `${s.w}/gauges`)),
    ).toMatchObject({ gauges: [], retiredCount: 1 });
    await retire("in_service");

    // Clearing the gauge with null, and no gauges once Quality is off.
    detail = await ok(await answer({ gaugeId: null }));
    expect(detail.answers.find((a) => a.itemId === "bore")?.gaugeId).toBeNull();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspace.id));
    expect((await answer({ gaugeId: asset.id })).status).toBe(400);
  });
});
