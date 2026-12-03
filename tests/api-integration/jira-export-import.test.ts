import { and, asc, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { importRunsIdle } from "../../apps/api/src/import-run/runs";
import type { ImportReport } from "../../apps/api/src/import-run/types";
import { READ_MESSAGES } from "../../apps/api/src/jira-export-import/read";
import { XML_MESSAGES } from "../../apps/api/src/jira-export-import/xml";
import {
  API_JSON,
  FLAT_JSON,
  LIST_XML,
} from "../api/jira-export-import/fixtures";
import { createApiKey } from "./helpers/api-keys";
import { auditRows } from "./helpers/audit-log";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { json, type PageScene, pageScene } from "./helpers/pages";

// Importing a JSON or XML export in the background, end to end: the upload,
// the run, the tasks, comments and history it writes, and who may do it.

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

let s: PageScene;

beforeEach(async () => {
  await resetTestDatabase();
  s = await pageScene();
});

afterEach(async () => {
  await importRunsIdle();
});

/** The JSON export with its people pointed at members of the scene. */
function apiExport() {
  const file = structuredClone(API_JSON);
  const [first, second] = file.issues;
  if (first?.fields.assignee)
    first.fields.assignee.emailAddress = s.admin.email;
  if (second?.fields.reporter)
    second.fields.reporter.emailAddress = s.ben.email;
  return JSON.stringify(file);
}

function send(
  user: User,
  body: string | Buffer,
  {
    dryRun = false,
    projectId = s.project.id,
    fileName = "issues.json",
    options,
    headers = {},
  }: {
    dryRun?: boolean;
    projectId?: string;
    fileName?: string;
    options?: Record<string, unknown> | string;
    headers?: Record<string, string>;
  } = {},
) {
  const query = new URLSearchParams({ dryRun: String(dryRun), fileName });
  if (options !== undefined) {
    query.set(
      "options",
      typeof options === "string" ? options : JSON.stringify(options),
    );
  }
  return s.call(user, `/../import-run/jira/${projectId}?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", ...headers },
    body,
  });
}

/** Starts an import and waits for it to end. */
async function importAs(
  user: User,
  body: string,
  settings: Parameters<typeof send>[2] = {},
) {
  const response = await send(user, body, settings);
  expect(response.status, await response.clone().text()).toBe(202);
  const started = (await response.json()) as RunJson;
  expect(started).toMatchObject({ kind: "jira", status: "running" });
  await importRunsIdle();
  const read = await s.call(user, `/../import-run/${started.id}`);
  expect(read.status).toBe(200);
  return (await read.json()) as RunJson;
}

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

/** The imported history of a task: imported rows that are not its origin. */
function historyOf(taskId: string) {
  return db
    .select()
    .from(schema.activityTable)
    .where(
      and(
        eq(schema.activityTable.taskId, taskId),
        eq(schema.activityTable.type, "imported"),
        isNull(schema.activityTable.externalUrl),
      ),
    )
    .orderBy(
      asc(schema.activityTable.createdAt),
      asc(schema.activityTable.content),
    );
}

async function relationsOf() {
  const tasks = await tasksOf();
  const title = new Map(tasks.map((task) => [task.id, task.title]));
  const rows = await db.select().from(schema.taskRelationTable);
  return rows
    .map(
      (row) =>
        `${title.get(row.sourceTaskId)} -${row.relationType}-> ${title.get(row.targetTaskId)}`,
    )
    .sort();
}

describe("API integration: JSON and XML export import", () => {
  it("checks a JSON export and writes nothing", async () => {
    const run = await importAs(s.owner, apiExport(), { dryRun: true });
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run).toMatchObject({ dryRun: true, source: "issues.json" });
    expect(run.report).toMatchObject({
      total: 3,
      created: 2,
      failed: 1,
      unmatchedPeople: ["sam@elsewhere.example"],
    });
    expect(run.report?.details).toMatchObject({
      comments: 1,
      history: 3,
      attachments: 2,
      relations: 2,
    });
    expect(run.report?.items).toContainEqual({
      ref: "OPS-3",
      name: "OPS-3",
      outcome: "failed",
      reason: "It has no title",
    });
    expect(run.report?.mapping?.statuses).toEqual([
      { name: "Done", category: "Done", count: 1, suggestedStatus: "done" },
      {
        name: "In Review",
        category: "In Progress",
        count: 1,
        suggestedStatus: "in-review",
      },
      { name: "To Do", category: null, count: 1, suggestedStatus: "to-do" },
    ]);
    expect(run.report?.mapping?.priorities).toEqual([
      { name: "High", count: 1, suggestedPriority: "high" },
      { name: "Low", count: 1, suggestedPriority: "low" },
    ]);
    expect(run.report?.warnings.map((warning) => warning.message)).toContain(
      "Unreadable dates are skipped (e.g. created)",
    );
    expect(await tasksOf()).toEqual([]);
    expect(await db.select().from(schema.activityTable)).toEqual([]);
  });

  it("imports a JSON export with comments, history and links", async () => {
    const run = await importAs(s.owner, apiExport());
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({ created: 2, failed: 1, skipped: 0 });
    expect(run.report?.details).toMatchObject({
      comments: 1,
      history: 3,
      attachments: 2,
      relations: 2,
    });

    const [login, rotate] = await tasksOf();
    expect(login).toMatchObject({
      title: "Login page times out",
      status: "in-review",
      priority: "high",
      userId: s.admin.id,
      // The reporter is no member: the importer stands in.
      createdBy: s.owner.id,
    });
    expect(login?.createdAt.toISOString()).toBe("2024-01-15T10:00:00.000Z");
    expect(login?.dueDate?.toISOString()).toBe("2024-03-01T00:00:00.000Z");
    expect(login?.description).toContain("## Steps");
    expect(login?.description).toContain(
      "**Attachments in Jira (not imported)**",
    );
    expect(login?.description).toContain(
      "- [trace.log](https://tracker.example/secure/attachment/1/trace.log)",
    );
    // A link that is no web address is listed by name only.
    expect(login?.description).toContain("- local.png");
    expect(login?.description).not.toContain("file:///");
    expect(rotate).toMatchObject({
      title: "Rotate the signing key",
      status: "done",
      createdBy: s.ben.id,
      description: "First part.\n\nSecond part.",
    });
    expect(rotate?.completedAt?.toISOString()).toBe("2024-01-12T10:00:00.000Z");

    const labels = await db
      .select({ name: schema.labelTable.name })
      .from(schema.labelTable)
      .where(eq(schema.labelTable.taskId, login?.id ?? ""));
    expect(labels.map((label) => label.name).sort()).toEqual([
      "Bug",
      "auth",
      "urgent",
    ]);

    const comments = await activityOf(login?.id ?? "", "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({
      content: "Seen on **staging** too.",
      externalUserName: "Sam Outside",
      externalSource: "jira",
      userId: s.owner.id,
    });
    expect(comments[0]?.createdAt.toISOString()).toBe(
      "2024-01-16T09:00:00.000Z",
    );
    // Not the import time, which would mark the comment as edited.
    expect(comments[0]?.updatedAt?.toISOString()).toBe(
      "2024-01-16T09:00:00.000Z",
    );

    // History is marked as imported: never a built-in change kind.
    const history = await historyOf(login?.id ?? "");
    expect(
      history.map((row) => ({
        type: row.type,
        by: row.externalUserName,
        source: row.externalSource,
        importer: row.userId,
        at: row.createdAt.toISOString(),
        content: row.content,
        change: (row.eventData as { history?: unknown } | null)?.history,
      })),
    ).toEqual([
      {
        type: "imported",
        by: "Sam Outside",
        source: "jira",
        importer: s.owner.id,
        at: "2024-01-15T11:00:00.000Z",
        content: "assignee: — → Ada Lovelace",
        change: { field: "assignee", from: "", to: "Ada Lovelace" },
      },
      {
        type: "imported",
        by: "Sam Outside",
        source: "jira",
        importer: s.owner.id,
        at: "2024-01-15T11:00:00.000Z",
        content: "status: To Do → In Progress",
        change: { field: "status", from: "To Do", to: "In Progress" },
      },
      {
        type: "imported",
        by: "Ada Lovelace",
        source: "jira",
        importer: s.owner.id,
        at: "2024-01-20T12:00:00.000Z",
        content: "status: In Progress → In Review",
        change: { field: "status", from: "In Progress", to: "In Review" },
      },
    ]);
    const builtIn = await activityOf(login?.id ?? "", "status_changed");
    expect(builtIn).toEqual([]);
    expect(await historyOf(rotate?.id ?? "")).toEqual([]);

    const [origin] = (await activityOf(login?.id ?? "", "imported")).filter(
      (row) => row.externalUrl,
    );
    expect(origin).toMatchObject({
      externalSource: "jira",
      externalUrl: "OPS-1",
      userId: s.owner.id,
    });

    expect(await relationsOf()).toEqual([
      "Login page times out -blocks-> Rotate the signing key",
      "Login page times out -subtask-> Rotate the signing key",
    ]);

    const [audit] = await auditRows(s.workspaceId, "import.run");
    expect(audit).toMatchObject({
      actorUserId: s.owner.id,
      targetId: s.project.id,
      metadata: { source: "jira", importId: run.id },
    });
  });

  it("skips what was imported before, and adds nothing twice on an update", async () => {
    await importAs(s.owner, apiExport());
    const [login] = await tasksOf();

    const again = await importAs(s.owner, apiExport());
    expect(again.report).toMatchObject({ created: 0, skipped: 2, failed: 1 });
    expect(again.report?.items).toContainEqual({
      ref: "OPS-1",
      name: "Login page times out",
      outcome: "skipped",
      reason: "Imported before",
    });

    // One more history entry in the file, and a changed summary.
    const file = JSON.parse(apiExport()) as typeof API_JSON;
    const first = file.issues[0];
    if (first) {
      first.fields.summary = "Login page times out (again)";
      first.changelog?.histories.push({
        author: { displayName: "Sam Outside" },
        created: "2024-02-02T09:00:00.000+0000",
        items: [{ field: "priority", fromString: "Low", toString: "High" }],
      });
    }
    const updated = await importAs(s.owner, JSON.stringify(file), {
      options: { mode: "update" },
    });
    expect(updated.status, updated.error ?? "").toBe("completed");
    expect(updated.report).toMatchObject({ created: 0, updated: 2, failed: 1 });
    expect(updated.report?.details).toMatchObject({ history: 1 });
    expect(updated.report?.details.comments ?? 0).toBe(0);

    const tasks = await tasksOf();
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({
      id: login?.id,
      title: "Login page times out (again)",
    });
    expect(await historyOf(login?.id ?? "")).toHaveLength(4);
    expect(await activityOf(login?.id ?? "", "comment")).toHaveLength(1);
    expect(await relationsOf()).toHaveLength(2);
  });

  it("follows the status and priority maps and the switches", async () => {
    const run = await importAs(s.owner, apiExport(), {
      options: {
        statusMap: { "In Review": "in-progress", Done: "planned" },
        priorityMap: { High: "urgent" },
        issueTypeAsLabel: false,
        importComments: false,
        importHistory: false,
      },
    });
    expect(run.status, run.error ?? "").toBe("completed");
    const [login, rotate] = await tasksOf();
    expect(login).toMatchObject({ status: "in-progress", priority: "urgent" });
    expect(rotate).toMatchObject({ status: "planned" });
    expect(await activityOf(login?.id ?? "", "comment")).toEqual([]);
    expect(await historyOf(login?.id ?? "")).toEqual([]);
    expect(run.report?.details.history ?? 0).toBe(0);
    const labels = await db
      .select({ name: schema.labelTable.name })
      .from(schema.labelTable)
      .where(eq(schema.labelTable.taskId, login?.id ?? ""));
    expect(labels.map((label) => label.name).sort()).toEqual([
      "auth",
      "urgent",
    ]);
  });

  it("leaves authors' words and history out for someone who may not name them", async () => {
    const run = await importAs(s.ben, apiExport());
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({ created: 2 });
    const warnings = run.report?.warnings.map((warning) => warning.message);
    expect(warnings).toContain(
      "Comments skipped: importing comment authors needs the Manage workspace settings permission",
    );
    expect(warnings).toContain(
      "History skipped: importing its authors needs the Manage workspace settings permission",
    );
    expect(run.report?.mapping?.available).toMatchObject({ comments: false });
    const [login] = await tasksOf();
    expect(await activityOf(login?.id ?? "", "comment")).toEqual([]);
    expect(await historyOf(login?.id ?? "")).toEqual([]);
  });

  it("imports a flat JSON export with its users and loose links", async () => {
    const file = structuredClone(FLAT_JSON);
    const ada = file.users[0];
    if (ada) ada.email = s.admin.email;
    const run = await importAs(s.owner, JSON.stringify(file));
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({
      created: 3,
      failed: 0,
      unmatchedPeople: ["Sam Outside"],
    });
    expect(run.report?.details).toMatchObject({
      comments: 1,
      history: 1,
      attachments: 1,
      relations: 2,
    });
    const [parent, child] = await tasksOf();
    expect(parent).toMatchObject({
      title: "Parent task",
      status: "to-do",
      priority: "high",
      userId: s.admin.id,
    });
    expect(child).toMatchObject({ title: "Child task", createdBy: s.admin.id });
    const [entry] = await historyOf(parent?.id ?? "");
    expect(entry).toMatchObject({
      externalUserName: "Ada Lovelace",
      content: "status: Open → Closed",
    });
    expect(await relationsOf()).toEqual([
      "Parent task -subtask-> Child task",
      "Same as the parent -duplicate-> Parent task",
    ]);
  });

  it("imports the XML view of an issue list", async () => {
    const run = await importAs(s.owner, LIST_XML, { fileName: "issues.xml" });
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run).toMatchObject({ source: "issues.xml" });
    expect(run.report).toMatchObject({ created: 2, failed: 0 });
    expect(run.report?.details).toMatchObject({
      comments: 2,
      attachments: 1,
      relations: 2,
    });
    expect(run.report?.details.history ?? 0).toBe(0);

    const [first, second] = await tasksOf();
    expect(first).toMatchObject({
      title: "Export fails & hangs",
      status: "in-progress",
      priority: "urgent",
    });
    expect(first?.description).toContain(
      "Run the **export** twice.\n\n- first\n- second",
    );
    expect(first?.description).not.toContain("alert(1)");
    expect(first?.description).toContain("- dump.zip");
    expect(first?.createdAt.toISOString()).toBe("2024-01-15T10:00:00.000Z");
    expect(second).toMatchObject({ title: "Second issue", status: "to-do" });

    const comments = await activityOf(first?.id ?? "", "comment");
    expect(comments.map((row) => [row.externalUserName, row.content])).toEqual([
      ["Sam Outside", "Also on _staging_."],
      ["Ada Lovelace", "Fixed in [this change](https://example.com/c/1)."],
    ]);
    expect(await relationsOf()).toEqual([
      "Export fails & hangs -related-> Second issue",
      "Export fails & hangs -subtask-> Second issue",
    ]);

    // A second run of the same file changes nothing.
    const again = await importAs(s.owner, LIST_XML, { fileName: "issues.xml" });
    expect(again.report).toMatchObject({ created: 0, skipped: 2 });
    expect(await tasksOf()).toHaveLength(2);
  });

  it("imports more issues than one batch holds", async () => {
    const issues = Array.from({ length: 130 }, (_, index) => ({
      key: `BULK-${index + 1}`,
      fields: {
        summary: `Bulk issue ${index + 1}`,
        status: { name: "To Do" },
        parent: index > 0 ? { key: "BULK-1" } : undefined,
      },
    }));
    const run = await importAs(s.owner, JSON.stringify({ issues }));
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({ created: 130, failed: 0 });
    expect(run.report?.details).toMatchObject({ relations: 129 });
    expect(await tasksOf()).toHaveLength(130);
  });

  describe("files that are refused", () => {
    it("fails the run for an XML file with a document type, writing nothing", async () => {
      const bomb = `<?xml version="1.0"?>
<!DOCTYPE rss [
  <!ENTITY a "aaaaaaaaaaaaaaaaaaaa">
  <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">
  <!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">
  <!ENTITY x SYSTEM "file:///etc/passwd">
]>
<rss><channel><item><key id="1">X-1</key><summary>&c;&x;</summary></item></channel></rss>`;
      const run = await importAs(s.owner, bomb, { fileName: "bomb.xml" });
      expect(run).toMatchObject({
        status: "failed",
        error: XML_MESSAGES.doctype,
      });
      expect(await tasksOf()).toEqual([]);
    });

    it("fails the run with a readable reason for other files", async () => {
      const csv = await importAs(s.owner, "Summary,Status\nA,B\n");
      expect(csv).toMatchObject({
        status: "failed",
        error: READ_MESSAGES.unknown,
      });
      const backup = await importAs(
        s.owner,
        "<entity-engine-xml><Issue id='1'/></entity-engine-xml>",
      );
      expect(backup).toMatchObject({
        status: "failed",
        error: READ_MESSAGES.notIssues,
      });
      const broken = await importAs(
        s.owner,
        '{"issues":[{"key":"A-1","fields":{',
      );
      expect(broken.status).toBe("failed");
      expect(broken.error).toBe("This file can't be read as JSON");
      expect(await tasksOf()).toEqual([]);
    });

    it("refuses empty uploads, oversized ones and unreadable options", async () => {
      expect((await send(s.owner, "")).status).toBe(400);
      const large = await send(s.owner, Buffer.alloc(31 * 1024 * 1024, 32));
      expect(large.status).toBe(413);
      for (const options of [
        "{not json",
        '{"mode":"replace"}',
        '{"statusMap":[1]}',
      ]) {
        const response = await send(s.owner, apiExport(), { options });
        expect(response.status, options).toBe(400);
      }
      expect(await db.select().from(schema.importRunTable)).toEqual([]);
    });
  });

  describe("authorization", () => {
    it("needs a session", async () => {
      mockAnonymousSession();
      const response = await s.app.request(
        `/api/import-run/jira/${s.project.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: apiExport(),
        },
      );
      expect(response.status).toBe(401);
    });

    it("refuses people who may not create tasks", async () => {
      const response = await send(s.viewer, apiExport(), { dryRun: true });
      expect(response.status).toBe(403);
      expect(await db.select().from(schema.importRunTable)).toEqual([]);
    });

    it("refuses an option the caller has no right to", async () => {
      // A key that may create tasks and nothing else of its owner's rights.
      const key = await createApiKey(s.owner, {
        task: ["create", "read"],
        project: ["read"],
      });
      const post = (options: Record<string, unknown>) => {
        mockAnonymousSession();
        const query = new URLSearchParams({ options: JSON.stringify(options) });
        return s.app.request(`/api/import-run/jira/${s.project.id}?${query}`, {
          method: "POST",
          headers: {
            ...key.headers,
            "Content-Type": "application/octet-stream",
          },
          body: apiExport(),
        });
      };
      for (const [options, right] of [
        [{ mode: "update" }, "task:update"],
        [{ sprintsAsCycles: true }, "cycle:create"],
        [{ componentsAsModules: true }, "module:create"],
      ] as const) {
        const response = await post(options);
        expect(response.status, right).toBe(403);
        expect(await response.text()).toContain(right);
      }
      expect(await db.select().from(schema.importRunTable)).toEqual([]);
      // Without them the key imports, and names no authors.
      const allowed = await post({});
      expect(allowed.status, await allowed.clone().text()).toBe(202);
      await importRunsIdle();
      const [login] = await tasksOf();
      expect(login).toMatchObject({ title: "Login page times out" });
      expect(await historyOf(login?.id ?? "")).toEqual([]);
    });

    it("answers 404 for a project of another workspace or a restricted one", async () => {
      const outsider = await createWorkspaceMember({ role: "owner" });
      const outside = await send(outsider.user, apiExport());
      expect(outside.status).toBe(404);
      expect(await outside.text()).toBe("Project not found");

      const restricted = await s.call(
        s.owner,
        `/../project/${s.project.id}/access/visibility`,
        json("PUT", { visibility: "restricted" }),
      );
      expect(restricted.status, await restricted.clone().text()).toBe(200);
      const hidden = await send(s.ben, apiExport());
      expect(hidden.status).toBe(404);
      expect(await tasksOf()).toEqual([]);
    });

    it("shows the run only to the person who started it", async () => {
      const run = await importAs(s.ben, apiExport(), { dryRun: true });
      const other = await s.call(s.owner, `/../import-run/${run.id}`);
      expect(other.status).toBe(404);
      const listed = await s.call(
        s.owner,
        `/../import-run/project/${s.project.id}`,
      );
      expect(await listed.json()).toEqual([]);
    });
  });
});
