import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { handleGiteaIssueEdited } from "../../apps/api/src/plugins/gitea/webhooks/issue-edited";
import { handleGiteaIssueLabeled } from "../../apps/api/src/plugins/gitea/webhooks/issue-labeled";
import { handleIssueEdited } from "../../apps/api/src/plugins/github/webhooks/issue-edited";
import { handleIssueLabeled } from "../../apps/api/src/plugins/github/webhooks/issue-labeled";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Lock-on-close holds for the GitHub and Gitea webhooks that write a task
// directly: edits and label changes on a locked task are skipped.

const m = vi.hoisted(() => ({
  find: vi.fn(),
  update: vi.fn(async () => undefined),
  status: vi.fn(async () => ({ applied: false })),
}));
vi.mock("../../apps/api/src/plugins/github/services/task-service", () => ({
  findAllIntegrationsByRepo: async () => [{ id: "integration" }],
  updateTaskStatus: m.status,
}));
vi.mock("../../apps/api/src/plugins/gitea/services/integration-lookup", () => ({
  findAllIntegrationsByGiteaRepo: async () => [{ id: "integration" }],
  repoOwnerLogin: () => "example",
}));
vi.mock("../../apps/api/src/plugins/github/services/link-manager", () => ({
  findExternalLink: m.find,
  updateExternalLink: m.update,
}));

beforeEach(async () => {
  await resetTestDatabase();
  vi.clearAllMocks();
});

async function scene() {
  const { workspace } = await createWorkspaceMember();
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
  });
  await db
    .update(schema.columnTable)
    .set({ locksTasks: true })
    .where(eq(schema.columnTable.id, columns.done.id));
  const [closed, open] = await db
    .insert(schema.taskTable)
    .values([
      {
        projectId: project.id,
        title: "Closed",
        description: "As closed",
        status: "done",
        columnId: columns.done.id,
        priority: "low",
        number: 1,
      },
      {
        projectId: project.id,
        title: "Open",
        description: "Open description",
        status: "to-do",
        columnId: columns.todo.id,
        priority: "low",
        number: 2,
      },
    ])
    .returning();
  if (!closed || !open) throw new Error("no tasks");
  return { workspace, project, closed, open };
}

function linkTo(taskId: string) {
  m.find.mockResolvedValue({ id: "link", taskId, metadata: null });
}

async function stored(taskId: string) {
  const task = await db.query.taskTable.findFirst({
    where: eq(schema.taskTable.id, taskId),
  });
  const labels = await db
    .select({ name: schema.labelTable.name })
    .from(schema.labelTable)
    .where(eq(schema.labelTable.taskId, taskId));
  return { ...task, labels: labels.map((label) => label.name) };
}

const githubRepo = {
  id: 20,
  owner: { login: "example" },
  name: "repo",
  full_name: "example/repo",
};
const giteaRepo = {
  owner: { login: "example" },
  name: "repo",
  html_url: "https://gitea.example.com/example/repo",
};

function githubEdit() {
  return handleIssueEdited({
    action: "edited",
    issue: {
      number: 1,
      title: "Renamed on GitHub",
      body: "Edited on GitHub",
      html_url: "https://github.com/example/repo/issues/1",
    },
    changes: { title: { from: "Closed" }, body: { from: "As closed" } },
    repository: githubRepo,
  });
}

function giteaEdit() {
  return handleGiteaIssueEdited({
    action: "edited",
    issue: {
      number: 1,
      title: "Renamed on Gitea",
      body: "Edited on Gitea",
      html_url: "https://gitea.example.com/example/repo/issues/1",
    },
    changes: { title: { from: "Closed" }, body: { from: "As closed" } },
    repository: giteaRepo,
  });
}

function githubLabel() {
  return handleIssueLabeled({
    action: "labeled",
    issue: { number: 1, labels: [{ name: "priority:urgent" }, "customer"] },
    label: { name: "customer", color: "ff0000" },
    repository: githubRepo,
  });
}

function giteaLabel() {
  return handleGiteaIssueLabeled({
    action: "labeled",
    issue: { number: 1, labels: [{ name: "priority:urgent" }, "customer"] },
    label: { name: "customer", color: "ff0000" },
    repository: giteaRepo,
  });
}

describe("API integration: locked tasks and repository webhooks", () => {
  it("skips GitHub and Gitea title and description edits on a locked task", async () => {
    const s = await scene();
    linkTo(s.closed.id);
    await githubEdit();
    await giteaEdit();
    const closed = await stored(s.closed.id);
    expect(closed.title).toBe("Closed");
    expect(closed.description).toBe("As closed");
    expect(m.update).not.toHaveBeenCalled();

    // The same edits still reach an open task.
    linkTo(s.open.id);
    await githubEdit();
    expect((await stored(s.open.id)).title).toBe("Renamed on GitHub");
    await giteaEdit();
    expect((await stored(s.open.id)).title).toBe("Renamed on Gitea");
  });

  it("skips GitHub and Gitea priority and label changes on a locked task", async () => {
    const s = await scene();
    linkTo(s.closed.id);
    await githubLabel();
    await giteaLabel();
    const closed = await stored(s.closed.id);
    expect(closed.priority).toBe("low");
    expect(closed.labels).toEqual([]);
    expect(m.status).not.toHaveBeenCalled();

    linkTo(s.open.id);
    await githubLabel();
    const open = await stored(s.open.id);
    expect(open.priority).toBe("urgent");
    expect(open.labels).toEqual(["customer"]);
  });
});
