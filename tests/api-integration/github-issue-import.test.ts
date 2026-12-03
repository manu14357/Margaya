import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { ImportReportBuilder } from "../../apps/api/src/import-run/report";
import {
  IMPORT_ACCESS_LOST,
  IMPORT_ALREADY_RUNNING,
  importRunsIdle,
  startImportRun,
} from "../../apps/api/src/import-run/runs";
import type { ImportReport } from "../../apps/api/src/import-run/types";
import { refreshInstanceSettings } from "../../apps/api/src/instance-settings/snapshot";
import { initializePlugins } from "../../apps/api/src/plugins";
import { createApiKey } from "./helpers/api-keys";
import { auditRows } from "./helpers/audit-log";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createFakeGithub,
  type FakeGithub,
  GITHUB_PRIVATE_KEY,
  WEBHOOK_SECRET,
} from "./helpers/fake-github";
import { createWorkspaceMember } from "./helpers/fixtures";
import { json, type PageScene, pageScene } from "./helpers/pages";

// Importing a repository's issues in the background, end to end against a
// fake GitHub: with a token typed in for the import and through the
// project's connection, the tasks it writes, and who may do it.

type User = typeof schema.userTable.$inferSelect;
type RunJson = {
  id: string;
  kind: string;
  dryRun: boolean;
  status: "running" | "completed" | "failed";
  source: string;
  error: string | null;
  report: ImportReport | null;
};

const TOKEN = "ghp_integrationTestToken0000000000000001";
const REPOSITORY = "studio-north/website";

let github: FakeGithub;
let s: PageScene;

beforeAll(() => {
  initializePlugins();
});

beforeEach(async () => {
  await resetTestDatabase();
  github = createFakeGithub();
  github.install();
  s = await pageScene();
});

afterEach(async () => {
  await importRunsIdle();
  vi.restoreAllMocks();
});

function send(user: User, body: Record<string, unknown>, projectId?: string) {
  return s.call(
    user,
    `/../import-run/github/${projectId ?? s.project.id}`,
    json("POST", body),
  );
}

/** Starts an import and waits for it to end. */
async function importAs(user: User, body: Record<string, unknown>) {
  const response = await send(user, body);
  expect(response.status, await response.clone().text()).toBe(202);
  const started = (await response.json()) as RunJson;
  expect(started).toMatchObject({ kind: "github", status: "running" });
  await importRunsIdle();
  const read = await s.call(user, `/../import-run/${started.id}`);
  expect(read.status).toBe(200);
  return (await read.json()) as RunJson;
}

const withToken = (extra: Record<string, unknown> = {}) => ({
  token: TOKEN,
  repository: REPOSITORY,
  ...extra,
});

function tasksOf(projectId = s.project.id) {
  return db
    .select()
    .from(schema.taskTable)
    .where(eq(schema.taskTable.projectId, projectId))
    .orderBy(asc(schema.taskTable.number));
}

function activityOf(taskId: string, type: string) {
  return db
    .select()
    .from(schema.activityTable)
    .where(
      and(
        eq(schema.activityTable.taskId, taskId),
        eq(schema.activityTable.type, type),
      ),
    )
    .orderBy(asc(schema.activityTable.createdAt));
}

/** Three issues and two pull requests, like a small real repository. */
function seedRepository() {
  github.state.users.set("cara-gh", { id: 777, name: "Someone Else" });
  github.state.users.set("ben-author", { id: 778, email: s.ben.email });
  github.state.users.set("stranger", { id: 779, name: "A Stranger" });
  github.openIssue({
    title: "Slow images",
    body: "Images take **seconds** to load.",
    author: "ben-author",
    labels: ["bug", "priority:high"],
    assignees: ["cara-gh", "stranger"],
    milestone: "Launch",
    comments: Array.from({ length: 35 }, (_, index) => `Comment ${index + 1}`),
    commentAuthors: ["a-reviewer", "release[bot]"],
  });
  github.openIssue({
    title: "Typo in footer",
    state: "closed",
    author: "stranger",
  });
  github.openIssue({
    title: "Rewrite in another language",
    state: "closed",
    stateReason: "NOT_PLANNED",
  });
  github.state.pulls.push(
    {
      number: 90,
      title: "Fix images",
      body: null,
      headRefName: "fix-images",
      author: "ben-author",
    },
    {
      number: 91,
      title: "Fix typo",
      body: null,
      headRefName: "fix-typo",
      author: "ben-author",
    },
  );
}

async function linkGithubAccount(user: User, githubId: number) {
  await db.insert(schema.accountTable).values({
    id: randomUUID(),
    accountId: String(githubId),
    providerId: "github",
    userId: user.id,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

/** Sets the GitHub App up and connects the project as the owner. */
async function connect() {
  await db.insert(schema.instanceSettingTable).values([
    { key: "githubApp.appId", value: "123456" },
    { key: "githubApp.appName", value: "margaya-e2e" },
    { key: "githubApp.privateKey", value: GITHUB_PRIVATE_KEY },
    { key: "githubApp.webhookSecret", value: WEBHOOK_SECRET },
  ]);
  await refreshInstanceSettings();
  await linkGithubAccount(s.owner, github.state.account.id);
  const response = await s.call(
    s.owner,
    `/../github-integration/project/${s.project.id}`,
    json("POST", {
      repositoryOwner: "studio-north",
      repositoryName: "website",
    }),
  );
  expect(response.status, await response.clone().text()).toBe(200);
}

const issuesOpenedByMargaya = () =>
  github.state.calls.filter(
    (call) => call === "POST /repos/studio-north/website/issues",
  ).length;

describe("API integration: GitHub issue import", () => {
  it("checks a repository with a token and writes nothing", async () => {
    seedRepository();
    const run = await importAs(s.owner, withToken({ dryRun: true }));
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run).toMatchObject({ dryRun: true, source: REPOSITORY });
    expect(run.report).toMatchObject({
      total: 3,
      created: 3,
      updated: 0,
      skipped: 0,
      failed: 0,
      // Nobody has connected the account cara-gh yet.
      unmatchedPeople: ["@cara-gh", "@stranger"],
    });
    expect(run.report?.details).toMatchObject({
      pullRequestsSkipped: 2,
      comments: 35,
      milestones: 1,
      labels: 1,
    });
    expect(run.report?.mapping).toMatchObject({
      statuses: [
        { name: "Open", count: 1, suggestedStatus: "to-do" },
        { name: "Closed", count: 1, suggestedStatus: "done" },
        { name: "Closed as not planned", count: 1, suggestedStatus: "done" },
      ],
      available: { update: true, comments: true, cycles: true },
    });
    expect(run.report?.items.map((item) => item.ref)).toEqual([
      "#1",
      "#2",
      "#3",
    ]);

    expect(await tasksOf()).toEqual([]);
    expect(await db.select().from(schema.cycleTable)).toEqual([]);
    expect(await auditRows(s.workspaceId, "import.run")).toEqual([]);
    // The token went to GitHub and nowhere else.
    expect(
      github.state.authorizations.some((value) => value.endsWith(TOKEN)),
    ).toBe(true);
    const rows = await db.select().from(schema.importRunTable);
    expect(JSON.stringify(rows)).not.toContain(TOKEN);
    expect(JSON.stringify(run)).not.toContain(TOKEN);
  });

  it("imports issues as tasks with people, labels, comments and milestones", async () => {
    seedRepository();
    await linkGithubAccount(s.cara, 777);
    const run = await importAs(s.owner, withToken());
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({
      created: 3,
      failed: 0,
      unmatchedPeople: ["@stranger"],
    });
    // 35 comments, one of them a bot's.
    expect(run.report?.details).toMatchObject({ comments: 34, milestones: 1 });

    const [slow, typo, rewrite] = await tasksOf();
    expect(slow).toMatchObject({
      title: "Slow images",
      status: "to-do",
      priority: "high",
      createdBy: s.ben.id,
      completedAt: null,
    });
    expect(slow?.createdAt.toISOString()).toBe("2026-10-01T08:00:00.000Z");
    expect(slow?.description).toContain("Images take **seconds** to load.");
    expect(slow?.description).toContain(
      "_Assigned on GitHub to @stranger (no matching workspace member)._",
    );
    expect(slow?.description).toContain(
      "_Imported from [studio-north/website#1](https://github.com/studio-north/website/issues/1)._",
    );
    expect(slow?.description).not.toContain("Opened on GitHub");
    expect(typo).toMatchObject({ title: "Typo in footer", status: "done" });
    expect(typo?.completedAt?.toISOString()).toBe("2026-10-04T08:00:00.000Z");
    expect(typo?.description).toContain("_Opened on GitHub by @stranger._");
    expect(rewrite).toMatchObject({ status: "done" });

    const assignees = await db
      .select({ userId: schema.taskAssigneeTable.userId })
      .from(schema.taskAssigneeTable)
      .where(eq(schema.taskAssigneeTable.taskId, slow?.id ?? ""));
    expect(assignees).toEqual([{ userId: s.cara.id }]);

    const labels = await db
      .select({ name: schema.labelTable.name })
      .from(schema.labelTable)
      .where(eq(schema.labelTable.taskId, slow?.id ?? ""));
    expect(labels).toEqual([{ name: "bug" }]);

    const [origin] = await activityOf(slow?.id ?? "", "imported");
    expect(origin).toMatchObject({
      externalSource: "github",
      externalUrl: "studio-north/website#1",
      userId: s.owner.id,
    });
    const comments = await activityOf(slow?.id ?? "", "comment");
    expect(comments).toHaveLength(34);
    expect(comments[0]).toMatchObject({
      content: "Comment 1",
      externalUserName: "a-reviewer",
      externalSource: "github",
    });
    expect(comments[0]?.createdAt.toISOString()).toBe(
      "2026-11-02T10:00:00.000Z",
    );
    expect(comments.map((row) => row.content)).not.toContain("Comment 2");
    expect(comments.map((row) => row.content)).toContain("Comment 35");

    const cycles = await db
      .select({ id: schema.cycleTable.id, name: schema.cycleTable.name })
      .from(schema.cycleTable)
      .where(eq(schema.cycleTable.projectId, s.project.id));
    expect(cycles.map((cycle) => cycle.name)).toEqual(["Launch"]);
    const inCycle = await db
      .select({ taskId: schema.cycleTaskTable.taskId })
      .from(schema.cycleTaskTable)
      .where(eq(schema.cycleTaskTable.cycleId, cycles[0]?.id ?? ""));
    expect(inCycle).toEqual([{ taskId: slow?.id }]);

    const [audit] = await auditRows(s.workspaceId, "import.run");
    expect(audit).toMatchObject({
      actorUserId: s.owner.id,
      targetId: s.project.id,
      metadata: { source: "github", importId: run.id },
    });
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    // Not connected: nothing is written back to GitHub.
    expect(issuesOpenedByMargaya()).toBe(0);
    expect(await db.select().from(schema.externalLinkTable)).toEqual([]);
  });

  it("skips what was imported before, or updates it when asked", async () => {
    seedRepository();
    const first = await importAs(s.owner, withToken());
    expect(first.report).toMatchObject({ created: 3 });

    github.openIssue({ title: "A new one" });
    const again = await importAs(s.owner, withToken());
    expect(again.report).toMatchObject({ created: 1, skipped: 3, failed: 0 });
    expect(
      again.report?.items.filter((item) => item.outcome === "skipped")[0],
    ).toMatchObject({ ref: "#1", reason: "Imported before" });
    expect(await tasksOf()).toHaveLength(4);

    const issue = github.state.issues.get(1);
    if (!issue) throw new Error("issue #1 missing");
    issue.title = "Slow images on mobile";
    issue.state = "closed";
    issue.comments.push("A late comment");
    const updated = await importAs(
      s.owner,
      withToken({ options: { mode: "update" } }),
    );
    expect(updated.report).toMatchObject({
      created: 0,
      updated: 4,
      skipped: 0,
    });
    expect(updated.report?.details.comments).toBe(1);
    const tasks = await tasksOf();
    expect(tasks).toHaveLength(4);
    expect(tasks[0]).toMatchObject({
      title: "Slow images on mobile",
      status: "done",
    });
    expect(await activityOf(tasks[0]?.id ?? "", "comment")).toHaveLength(35);
    expect(await activityOf(tasks[0]?.id ?? "", "imported")).toHaveLength(1);
  });

  it("reads only the asked state and follows the status map", async () => {
    seedRepository();
    const run = await importAs(
      s.owner,
      withToken({
        options: { state: "closed", statusMap: { closed: "in-review" } },
      }),
    );
    expect(run.report).toMatchObject({ created: 2 });
    const tasks = await tasksOf();
    expect(tasks.map((task) => [task.title, task.status])).toEqual([
      ["Typo in footer", "in-review"],
      // Not planned keeps its suggested column.
      ["Rewrite in another language", "done"],
    ]);
  });

  it("imports more issues than fit one page", async () => {
    for (let index = 1; index <= 60; index++) {
      github.openIssue({ title: `Issue ${index}` });
    }
    const run = await importAs(s.owner, withToken());
    expect(run.report).toMatchObject({ created: 60, failed: 0 });
    const tasks = await tasksOf();
    expect(tasks).toHaveLength(60);
    expect(tasks[59]?.title).toBe("Issue 60");
    expect(
      github.state.calls.filter((call) => call === "POST /graphql").length,
    ).toBe(4);
  });

  it("leaves comments out for someone who may not name their authors", async () => {
    seedRepository();
    const run = await importAs(s.ben, withToken());
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({ created: 3 });
    expect(run.report?.mapping?.available).toMatchObject({ comments: false });
    expect(run.report?.warnings.map((warning) => warning.message)).toContain(
      "Comments skipped: importing comment authors needs the Manage workspace settings permission",
    );
    const comments = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.type, "comment"));
    expect(comments).toEqual([]);
  });

  it("uses the project's connection, links tasks and opens no second issue", async () => {
    await connect();
    seedRepository();
    // A task made in Margaya first: the sync opens issue #4 for it.
    const made = await s.call(
      s.owner,
      `/../task/${s.project.id}`,
      json("POST", {
        title: "Made here",
        description: "",
        priority: "medium",
        status: "to-do",
      }),
    );
    expect(made.status, await made.clone().text()).toBe(200);
    await vi.waitFor(() => expect(issuesOpenedByMargaya()).toBe(1), {
      timeout: 15_000,
      interval: 50,
    });
    await vi.waitFor(
      async () => {
        expect(await db.select().from(schema.externalLinkTable)).toHaveLength(
          1,
        );
      },
      { timeout: 15_000, interval: 50 },
    );

    const run = await importAs(s.owner, {});
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.source).toBe(REPOSITORY);
    expect(run.report).toMatchObject({ created: 3, skipped: 1, failed: 0 });
    expect(
      run.report?.items.find((item) => item.outcome === "skipped"),
    ).toMatchObject({ ref: "#4", reason: "Imported before" });

    const tasks = await tasksOf();
    expect(tasks.map((task) => task.title)).toEqual([
      "Made here",
      "Slow images",
      "Typo in footer",
      "Rewrite in another language",
    ]);
    const links = await db
      .select({
        taskId: schema.externalLinkTable.taskId,
        externalId: schema.externalLinkTable.externalId,
      })
      .from(schema.externalLinkTable)
      .where(isNotNull(schema.externalLinkTable.taskId))
      .orderBy(asc(schema.externalLinkTable.externalId));
    expect(links).toEqual([
      { taskId: tasks[1]?.id, externalId: "1" },
      { taskId: tasks[2]?.id, externalId: "2" },
      { taskId: tasks[3]?.id, externalId: "3" },
      { taskId: tasks[0]?.id, externalId: "4" },
    ]);
    // A linked task needs no link in its text.
    expect(tasks[1]?.description).not.toContain("Imported from");

    // Give the sync time to (wrongly) open issues for the imported tasks.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(issuesOpenedByMargaya()).toBe(1);
    expect(github.state.issues.size).toBe(4);

    const again = await importAs(s.owner, {});
    expect(again.report).toMatchObject({ created: 0, skipped: 4 });
    expect(await tasksOf()).toHaveLength(4);
  });

  it("leaves an issue alone whose task was moved to another project", async () => {
    await connect();
    github.openIssue({ title: "Stays linked" });
    const first = await importAs(s.owner, {});
    expect(first.report).toMatchObject({ created: 1 });
    const [task] = await tasksOf();
    const other = await s.project2();
    await db
      .update(schema.taskTable)
      .set({ projectId: other.id })
      .where(eq(schema.taskTable.id, task?.id ?? ""));

    const again = await importAs(s.owner, { options: { mode: "update" } });
    expect(again.report).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    expect(again.report?.items[0]).toMatchObject({
      ref: "#1",
      outcome: "skipped",
      reason: "Its task was moved to another project",
    });
    expect(await tasksOf()).toEqual([]);
    expect(await tasksOf(other.id)).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(issuesOpenedByMargaya()).toBe(0);
  });

  it("names a member as creator only when GitHub vouches for the match", async () => {
    // Anyone can call their GitHub profile like a member.
    github.state.users.set("mallory", { id: 800, name: s.cara.name });
    github.openIssue({ title: "Not Cara's words", author: "mallory" });
    const run = await importAs(s.owner, withToken());
    expect(run.report).toMatchObject({ created: 1 });
    const [task] = await tasksOf();
    expect(task?.createdBy).toBe(s.owner.id);
    expect(task?.description).toContain("_Opened on GitHub by @mallory._");
  });

  describe("authorization and refusals", () => {
    it("needs a session", async () => {
      mockAnonymousSession();
      const response = await s.app.request(
        `/api/import-run/github/${s.project.id}`,
        json("POST", withToken()),
      );
      expect(response.status).toBe(401);
    });

    it("refuses people who may not create tasks", async () => {
      seedRepository();
      const response = await send(s.viewer, withToken({ dryRun: true }));
      expect(response.status).toBe(403);
      expect(github.state.calls).toEqual([]);
    });

    it("answers 404 for a project of another workspace or a restricted one", async () => {
      const outsider = await createWorkspaceMember({ role: "owner" });
      const outside = await send(outsider.user, withToken());
      expect(outside.status).toBe(404);
      expect(await outside.text()).toBe("Project not found");

      const restricted = await s.call(
        s.owner,
        `/../project/${s.project.id}/access/visibility`,
        json("PUT", { visibility: "restricted" }),
      );
      expect(restricted.status, await restricted.clone().text()).toBe(200);
      const hidden = await send(s.ben, withToken());
      expect(hidden.status).toBe(404);
      expect(github.state.calls).toEqual([]);
      expect(await tasksOf()).toEqual([]);
    });

    it("says so when there is neither a connection nor a token", async () => {
      const response = await send(s.owner, {});
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("no working GitHub connection");
    });

    it("refuses a token GitHub rejects and a repository it can't see", async () => {
      github.state.unauthorized = true;
      const rejected = await send(s.owner, withToken());
      expect(rejected.status).toBe(400);
      const message = await rejected.text();
      expect(message).toContain("GitHub didn't accept this access");
      expect(message).not.toContain(TOKEN);

      github.state.unauthorized = false;
      const missing = await send(
        s.owner,
        withToken({ repository: "studio-north/secret" }),
      );
      expect(missing.status).toBe(400);
      expect(await missing.text()).toContain("wasn't found");
      expect(await db.select().from(schema.importRunTable)).toEqual([]);
    });

    it("validates the repository and its pairing with a token", async () => {
      for (const body of [
        { token: TOKEN },
        { repository: REPOSITORY },
        { token: TOKEN, repository: "https://github.com/a/b" },
        { token: TOKEN, repository: "a/b/c" },
      ]) {
        const response = await send(s.owner, body);
        expect(response.status, JSON.stringify(body)).toBe(400);
      }
      expect(github.state.calls).toEqual([]);
    });

    it("shows the run only to the person who started it", async () => {
      seedRepository();
      const run = await importAs(s.ben, withToken({ dryRun: true }));
      const other = await s.call(s.owner, `/../import-run/${run.id}`);
      expect(other.status).toBe(404);
    });

    it("hides runs from a key that may not read tasks, and of a trashed project", async () => {
      seedRepository();
      const run = await importAs(s.owner, withToken({ dryRun: true }));
      const full = await createApiKey(s.owner);
      const labelsOnly = await createApiKey(s.owner, { label: ["read"] });
      const read = (headers: Record<string, string>, path: string) => {
        mockAnonymousSession();
        return s.app.request(`/api/import-run/${path}`, { headers });
      };
      expect((await read(full.headers, run.id)).status).toBe(200);
      const listed = await read(full.headers, `project/${s.project.id}`);
      expect(((await listed.json()) as unknown[]).length).toBe(1);

      const hidden = await read(labelsOnly.headers, run.id);
      expect(hidden.status).toBe(404);
      const none = await read(labelsOnly.headers, `project/${s.project.id}`);
      expect(none.status).toBe(200);
      expect(await none.json()).toEqual([]);

      await db
        .update(schema.projectTable)
        .set({ deletedAt: new Date() })
        .where(eq(schema.projectTable.id, s.project.id));
      const trashed = await s.call(s.owner, `/../import-run/${run.id}`);
      expect(trashed.status).toBe(404);
    });

    it("runs one import per person at a time", async () => {
      seedRepository();
      const [first, second] = await Promise.all([
        send(s.owner, withToken({ dryRun: true })),
        send(s.owner, withToken({ dryRun: true })),
      ]);
      expect([first.status, second.status].sort()).toEqual([202, 429]);
      const refused = first.status === 429 ? first : second;
      expect(await refused.text()).toBe(IMPORT_ALREADY_RUNNING);
      await importRunsIdle();
      // Someone else is not held up by it, and the first person can go on.
      expect((await send(s.owner, withToken({ dryRun: true }))).status).toBe(
        202,
      );
    });

    it("stops a run once its requester may no longer import", async () => {
      let allowed = true;
      let now = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => now);
      const row = await startImportRun(
        {
          workspaceId: s.workspaceId,
          projectId: s.project.id,
          userId: s.ben.id,
          kind: "github",
          dryRun: false,
          source: REPOSITORY,
        },
        async (run) => {
          const report = new ImportReportBuilder();
          run.keepReport(() => report.build());
          for (const ref of ["#1", "#2", "#3"]) {
            await run.checkAccess();
            report.add("created", ref, `Issue ${ref}`);
            now += 20_000;
            if (ref === "#2") allowed = false;
          }
          return report.build();
        },
        undefined,
        async () => {
          if (!allowed) throw new HTTPException(403, { message: "Forbidden" });
        },
      );
      await importRunsIdle();
      vi.restoreAllMocks();
      github.install();
      const read = await s.call(s.ben, `/../import-run/${row.id}`);
      const run = (await read.json()) as RunJson;
      expect(run).toMatchObject({
        status: "failed",
        error: IMPORT_ACCESS_LOST,
      });
      // What was written before the rights went away stays in the report.
      expect(run.report).toMatchObject({ created: 2 });
    });
  });
});
