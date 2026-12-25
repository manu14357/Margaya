import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  assetTable,
  itemTable,
  projectMemberTable,
  projectTable,
  registerItemTable,
  rolePermissionBackfillTable,
  suggestionTable,
  taskItemTable,
  taskRegisterItemTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { backfillDerivedRights } from "../../apps/api/src/migrations/role-action-backfill";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { APP_KEYS } from "../../packages/apps/src";
import {
  defaultRolePayloads,
  roleTemplates,
  statement,
} from "../../packages/permissions/src";
import { createApiKey } from "./helpers/api-keys";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: async () => ({
    body: new Uint8Array([1, 2, 3]),
    contentType: "image/png",
    contentLength: 3,
  }),
}));

// The Read switches of projects, tasks and labels. Everything a workspace
// answers is read with roles that have one of them off, and none of it may
// name what is behind the switch.

const TASK = "Zebrafish calibration";
const COMMENT = "Quokka remark";
const PROJECT = "Narwhal programme";
const LABEL = "Axolotl tag";

type Statements = Record<string, string[]>;

/** Every read right there is, less the resources named. */
function allReadsBut(...off: string[]): Statements {
  const role: Statements = {};
  for (const [resource, actions] of Object.entries(statement)) {
    const reads = (actions as readonly string[]).filter((a) => a === "read");
    if (reads.length > 0 && !off.includes(resource)) role[resource] = reads;
  }
  return role;
}

async function scene() {
  const owner = await createWorkspaceMember({ role: "owner" });
  const workspaceId = owner.workspace.id;
  const probe = await addWorkspaceMember(workspaceId, "member");
  await db
    .insert(workspaceAppTable)
    .values(APP_KEYS.map((appKey) => ({ workspaceId, appKey, enabled: true })))
    .onConflictDoNothing();
  const { project } = await createProjectFixture({
    workspaceId,
    name: PROJECT,
    slug: "NRW",
  });
  const { app } = createApp();

  const as = async (
    user: typeof probe,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(user);
    const response = await app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: response.status, text, json };
  };
  const make = async (method: string, path: string, body?: unknown) => {
    const made = await as(owner.user, method, path, body);
    if (made.status >= 300) {
      throw new Error(`${method} ${path}: ${made.status} ${made.text}`);
    }
    return made.json as { id: string };
  };

  const task = await make("POST", `/task/${project.id}`, {
    title: TASK,
    description: `About ${TASK}`,
    priority: "high",
    status: "to-do",
    dueDate: new Date().toISOString(),
    userId: probe.id,
  });
  const second = await make("POST", `/task/${project.id}`, {
    title: `${TASK} two`,
    description: "",
    priority: "low",
    status: "to-do",
  });
  await make("POST", `/comment/${task.id}`, { content: COMMENT });
  await make("POST", "/label", {
    name: LABEL,
    color: "red",
    workspaceId,
  });
  await make("POST", "/label", {
    name: LABEL,
    color: "red",
    workspaceId,
    taskId: task.id,
  });
  await make("POST", "/task-relation", {
    sourceTaskId: task.id,
    targetTaskId: second.id,
    relationType: "blocks",
  });
  const cycle = await make("POST", `/cycle/project/${project.id}`, {
    name: "Cycle one",
    startDate: "2027-01-04",
    endDate: "2027-01-15",
  });
  await make("POST", `/cycle/${cycle.id}/tasks`, { taskIds: [task.id] });
  const module = await make("POST", `/module/project/${project.id}`, {
    name: "Module one",
  });
  await make("POST", `/module/${module.id}/tasks`, { taskIds: [task.id] });
  // An app record's title is its own, read with the record's right.
  const issue = await make("POST", `/quality/workspace/${workspaceId}/issues`, {
    projectId: project.id,
    title: "Scratched housing",
  });

  await make("POST", "/time-entry", {
    taskId: task.id,
    startTime: new Date(Date.now() - 7_200_000).toISOString(),
    endTime: new Date(Date.now() - 3_600_000).toISOString(),
    description: COMMENT,
  });

  // What the person kept while they could still read it.
  for (const [entityType, entityId] of [
    ["project", project.id],
    ["task", task.id],
  ]) {
    await as(probe, "POST", "/recent-visit", {
      workspaceId,
      entityType,
      entityId,
    });
  }
  await as(probe, "POST", "/favorite", {
    workspaceId,
    entityType: "project",
    entityId: project.id,
  });
  await new Promise((resolve) => setTimeout(resolve, 300));

  const hold = async (permission: Statements, role = "probe role") => {
    await db
      .delete(workspaceRoleTable)
      .where(eq(workspaceRoleTable.workspaceId, workspaceId));
    await db
      .insert(workspaceRoleTable)
      .values({ workspaceId, role, permission: JSON.stringify(permission) });
    await db
      .update(workspaceUserTable)
      .set({ role })
      .where(
        and(
          eq(workspaceUserTable.workspaceId, workspaceId),
          eq(workspaceUserTable.userId, probe.id),
        ),
      );
    resetRateLimitMemory();
  };

  const ids: Record<string, string> = {
    workspaceId,
    projectId: project.id,
    taskId: task.id,
    cycleId: cycle.id,
    moduleId: module.id,
    issueId: issue.id,
    userId: probe.id,
    memberId: probe.id,
    key: "NRW-1",
  };
  return { owner, probe, workspaceId, project, task, cycle, as, hold, ids };
}

type Operation = {
  parameters?: { name?: string; in?: string; required?: boolean }[];
};

/** Every GET the API documents, with this workspace's ids filled in. */
function reads(ids: Record<string, string>): string[] {
  const { paths } = JSON.parse(
    readFileSync(
      new URL("../../apps/docs/openapi.json", import.meta.url),
      "utf8",
    ),
  ) as { paths: Record<string, { get?: Operation }> };
  const urls: string[] = [];
  for (const [path, { get }] of Object.entries(paths)) {
    if (!get || /^\/(auth|instance-admin|public-|health|metrics)/.test(path)) {
      continue;
    }
    const byId = path.startsWith("/project/")
      ? ids.projectId
      : path.startsWith("/task/")
        ? ids.taskId
        : path.startsWith("/cycle/")
          ? ids.cycleId
          : path.startsWith("/module/")
            ? ids.moduleId
            : undefined;
    let known = true;
    const url = path.replace(/\{(\w+)\}/g, (_match, name: string) => {
      const value = name === "id" ? byId : ids[name];
      if (!value) known = false;
      return value ?? "";
    });
    if (!known) continue;
    const query = new URLSearchParams();
    for (const { name, in: place, required } of get.parameters ?? []) {
      if (place !== "query" || !name) continue;
      if (ids[name]) query.set(name, ids[name]);
      else if (name === "q" || name === "search") query.set(name, "Zebrafish");
      else if (required) known = false;
    }
    if (known)
      urls.push(query.size > 0 ? `${path === url ? path : url}?${query}` : url);
  }
  return urls;
}

describe("the Read switches", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    resetRateLimitMemory();
  });

  it("answers nothing about what is behind them, on any documented read", async () => {
    const s = await scene();
    const urls = [
      ...reads(s.ids),
      `/search?workspaceId=${s.workspaceId}&q=Quokka`,
      `/search?workspaceId=${s.workspaceId}&q=Narwhal`,
      `/search?workspaceId=${s.workspaceId}&q=NRW-1`,
    ];
    const sweep = async (words: string[]) => {
      const found: string[] = [];
      const broken: string[] = [];
      for (const url of urls) {
        resetRateLimitMemory();
        const { status, text } = await s.as(s.probe, "GET", url);
        if (status >= 500) broken.push(`${status} ${url}`);
        const word = words.find((entry) => text.includes(entry));
        if (word)
          found.push(
            `${word} in ${url.replace(s.workspaceId, "WS").replace(s.project.id, "PROJ").replace(s.task.id, "TASK")}`,
          );
      }
      expect(broken).toEqual([]);
      return found;
    };

    await s.hold(allReadsBut());
    const everything = await sweep([TASK, COMMENT, PROJECT, LABEL]);
    // The sweep finds them for someone who may read everything.
    expect(everything.length).toBeGreaterThan(25);

    await s.hold(allReadsBut("task"));
    const noTasks = await sweep([TASK, COMMENT]);

    // Without projects they are not listed, opened, found or remembered. The
    // name of one still stands on a task or record the role may read.
    await s.hold(allReadsBut("project"));
    const noProjects = (await sweep([PROJECT])).filter((entry) =>
      / in \/(project|favorite|estimate)/.test(entry),
    );
    const visits = await s.as(
      s.probe,
      "GET",
      `/recent-visit?workspaceId=${s.workspaceId}`,
    );
    const visited = visits.json as unknown as { entityType: string }[];
    expect(visited.map((visit) => visit.entityType)).toEqual(["task"]);
    const search = await s.as(
      s.probe,
      "GET",
      `/search?workspaceId=${s.workspaceId}&q=Narwhal&type=projects`,
    );
    expect(search.json.results).toEqual([]);
    await s.hold(allReadsBut("label"));
    const labels = await s.as(
      s.probe,
      "GET",
      `/label/workspace/${s.workspaceId}`,
    );
    expect(labels.status).toBe(403);
    expect({ noTasks, noProjects }).toEqual({ noTasks: [], noProjects: [] });
  }, 300_000);

  /** What the board, a task and the search show of the project. */
  const core = (s: Awaited<ReturnType<typeof scene>>) =>
    [
      [`/project?workspaceId=${s.workspaceId}`, PROJECT],
      [`/project/${s.project.id}`, PROJECT],
      [`/task/tasks/${s.project.id}`, TASK],
      [`/task/${s.task.id}`, TASK],
      [`/comment/${s.task.id}`, COMMENT],
      [`/label/task/${s.task.id}`, LABEL],
      [`/column/${s.project.id}`, "to-do"],
      [`/search?workspaceId=${s.workspaceId}&q=Zebrafish`, TASK],
    ] as const;

  async function unread(s: Awaited<ReturnType<typeof scene>>) {
    const missing: string[] = [];
    for (const [url, word] of core(s)) {
      const { status, text } = await s.as(s.probe, "GET", url);
      if (status !== 200 || !text.includes(word)) {
        missing.push(`${status} ${url}`);
      }
    }
    return missing;
  }

  it("takes nothing from a built-in role, a template or several roles at once", async () => {
    const s = await scene();
    for (const [role, permission] of Object.entries(defaultRolePayloads)) {
      await s.hold(permission, role);
      expect(await unread(s), role).toEqual([]);
    }
    for (const { roleName, permissions } of roleTemplates) {
      await s.hold(permissions, roleName);
      expect(await unread(s), roleName).toEqual([]);
    }
    // Any one of someone's roles is enough, and so is a role with no row.
    await s.hold(allReadsBut("task", "project"), "narrow");
    expect((await unread(s)).length).toBeGreaterThan(0);
    for (const role of ["narrow, member", "owner", "viewer"]) {
      await db
        .update(workspaceUserTable)
        .set({ role })
        .where(eq(workspaceUserTable.userId, s.probe.id));
      expect(await unread(s), role).toEqual([]);
    }
  }, 180_000);

  it("takes nothing from guests and members of a restricted project", async () => {
    const s = await scene();
    await s.hold(allReadsBut("task"), "no tasks");
    const inProject = (role: string) =>
      db
        .insert(projectMemberTable)
        .values({ projectId: s.project.id, userId: s.probe.id, role })
        .onConflictDoUpdate({
          target: [projectMemberTable.projectId, projectMemberTable.userId],
          set: { role },
        });
    const holding = (role: string) =>
      db
        .update(workspaceUserTable)
        .set({ role })
        .where(eq(workspaceUserTable.userId, s.probe.id));

    await inProject("viewer");
    await holding("guest");
    expect(await unread(s), "guest").toEqual([]);

    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    expect(await unread(s), "guest, restricted").toEqual([]);
    await holding("member");
    expect(await unread(s), "member, restricted").toEqual([]);

    // The project role's own switch caps the workspace role there.
    await inProject("no tasks");
    const board = await s.as(s.probe, "GET", `/task/tasks/${s.project.id}`);
    expect(board.status).toBe(403);
    const project = await s.as(s.probe, "GET", `/project/${s.project.id}`);
    expect(project.status).toBe(200);
    const found = await s.as(
      s.probe,
      "GET",
      `/search?workspaceId=${s.workspaceId}&q=Zebrafish`,
    );
    expect(found.text).not.toContain(TASK);
  }, 120_000);

  it("holds for the person's API keys too", async () => {
    const s = await scene();
    await s.hold(allReadsBut("task"));
    const { headers } = await createApiKey(s.probe);
    const { app } = createApp();
    const status = async (path: string) =>
      (await app.request(`/api${path}`, { headers })).status;
    expect(await status(`/project/${s.project.id}`)).toBe(200);
    expect(await status(`/task/tasks/${s.project.id}`)).toBe(403);
    expect(await status(`/task/${s.task.id}`)).toBe(403);
    await s.hold(allReadsBut("project"));
    expect(await status(`/project/${s.project.id}`)).toBe(403);
    expect(await status(`/task/${s.task.id}`)).toBe(200);
  }, 60_000);

  it("names no task on the records it is linked to", async () => {
    const s = await scene();
    const { workspaceId } = s;
    const [unit] = await db
      .insert(unitTable)
      .values({ workspaceId, code: "ea2", name: "Each", dimension: "count" })
      .returning();
    const [item] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number: "IT-1",
        kind: "part",
        name: "Bracket",
        unitId: unit?.id ?? "",
      })
      .returning();
    const [asset] = await db
      .insert(registerItemTable)
      .values({ workspaceId, name: "Press", code: "PR-1" })
      .returning();
    if (!item || !asset) throw new Error("no records");
    await db
      .insert(taskItemTable)
      .values({ workspaceId, taskId: s.task.id, itemId: item.id });
    await db
      .insert(taskRegisterItemTable)
      .values({ taskId: s.task.id, registerItemId: asset.id });
    const link = await s.as(
      s.owner.user,
      "POST",
      `/workspace/${workspaceId}/records/item/${item.id}/tasks`,
      { taskId: s.task.id },
    );
    expect(link.status, link.text).toBe(200);
    const [idea] = await db
      .insert(suggestionTable)
      .values({
        workspaceId,
        title: "Quieter fans",
        createdBy: s.probe.id,
        taskId: s.task.id,
      })
      .returning();
    const record = `/workspace/${workspaceId}/records/item/${item.id}`;
    const places = [
      `${record}/tasks`,
      `${record}/history`,
      `/items/item/${item.id}/tasks`,
      `/items/item/${item.id}/used-in`,
      `/asset-register/${asset.id}/history`,
      `/people/${workspaceId}/suggestions/${idea?.id}`,
      `/workspace/${workspaceId}/scan/NRW-1`,
    ];
    const naming = async () => {
      const found: string[] = [];
      for (const url of places) {
        const { status, text } = await s.as(s.probe, "GET", url);
        // A code that matches nothing the person may read is not found.
        expect([200, 404], `${status} ${url} ${text}`).toContain(status);
        if (text.includes(TASK)) found.push(url);
      }
      return found;
    };
    await s.hold(allReadsBut());
    expect(await naming()).toEqual(places);
    await s.hold(allReadsBut("task"));
    expect(await naming()).toEqual([]);
  }, 120_000);

  it("holds for a task's files and its estimate totals", async () => {
    const s = await scene();
    const [file] = await db
      .insert(assetTable)
      .values({
        workspaceId: s.workspaceId,
        projectId: s.project.id,
        taskId: s.task.id,
        objectKey: randomUUID(),
        filename: "image.png",
        mimeType: "image/png",
        size: 3,
        surface: "comment",
        createdBy: s.owner.user.id,
      })
      .returning();
    await db
      .update(projectTable)
      .set({ estimatesEnabled: true })
      .where(eq(projectTable.id, s.project.id));
    const open = async () => [
      (await s.as(s.probe, "GET", `/asset/${file?.id}`)).status,
      (
        await s.as(s.probe, "POST", `/estimate/${s.project.id}/totals`, {
          taskIds: [s.task.id],
        })
      ).status,
    ];
    await s.hold(allReadsBut());
    expect(await open()).toEqual([200, 200]);
    await s.hold(allReadsBut("task"));
    const [asset, totals] = await open();
    expect([403, 404]).toContain(asset);
    expect(totals).toBe(403);
  }, 60_000);

  it("obeys a role as it was saved, and gives none of them the reads", async () => {
    const { workspace } = await createWorkspaceMember({ role: "owner" });
    const permission = JSON.stringify({
      quality_issue: ["read"],
      task: ["update"],
    });
    await db
      .insert(workspaceRoleTable)
      .values({ workspaceId: workspace.id, role: "old hand", permission });
    await db.delete(rolePermissionBackfillTable);
    await backfillDerivedRights();
    const [row] = await db
      .select()
      .from(workspaceRoleTable)
      .where(eq(workspaceRoleTable.workspaceId, workspace.id));
    expect(row?.permission).toBe(permission);
  });
});
