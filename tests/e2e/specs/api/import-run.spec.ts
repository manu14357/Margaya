import { buildZip } from "../../../api/page-import/zip-fixture";
import { expect, test } from "../../fixtures";
import {
  createProject,
  createWorld,
  eventually,
  expectJson,
  expectStatus,
  type Project,
  type World,
} from "../../helpers/api-kit";
import { covers } from "../../helpers/openapi";

// Page import: a zip of Markdown and HTML files is checked (dry run), then
// imported in the background; the run carries the report.

type Run = {
  id: string;
  kind: string;
  dryRun: boolean;
  status: "running" | "completed" | "failed";
  report: { created: number; skipped: number; failed: number } | null;
};
type Page = { id: string; title: string; parentId: string | null };

const ZIP = buildZip([
  {
    name: "guide/Start.md",
    data: "# Start\n\nSee [the rules](Start/Rules.html).",
  },
  {
    name: "guide/Start/Rules.html",
    data: "<h1>Rules</h1><p>Be kind.</p><script>alert(1)</script>",
  },
  { name: "../outside.md", data: "# Outside" },
]);

let world: World;
let project: Project;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  world = await createWorld("PageImport");
  project = await createProject(world.as("owner"), world.workspace.id);
});

test.afterAll(async () => {
  await world?.dispose();
});

test(
  "a Markdown and HTML export is checked, imported and reported",
  covers("importPages", "getImportRun", "listImportRuns"),
  async () => {
    const owner = world.as("owner");
    const send = (ctx: typeof owner, dryRun: boolean) =>
      ctx.post(
        `/api/import-run/pages/${project.id}?dryRun=${dryRun}&fileName=guide.zip`,
        { data: ZIP, headers: { "Content-Type": "application/zip" } },
      );
    const finished = (id: string) =>
      eventually(
        async () => {
          const run = await expectJson<Run>(
            await owner.get(`/api/import-run/${id}`),
          );
          return run.status === "running" ? null : run;
        },
        { what: "the import to finish" },
      );

    // Viewers cannot create pages, so they cannot import either.
    await expectStatus(await send(world.as("viewer"), true), 403);

    const check = await finished(
      (await expectJson<Run>(await send(owner, true), 202)).id,
    );
    expect(check).toMatchObject({ kind: "pages", dryRun: true });
    expect(check.status).toBe("completed");
    expect(check.report).toMatchObject({ created: 2, skipped: 1, failed: 0 });
    expect(
      await expectJson<Page[]>(
        await owner.get(`/api/page/project/${project.id}`),
      ),
    ).toEqual([]);

    const run = await finished(
      (await expectJson<Run>(await send(owner, false), 202)).id,
    );
    expect(run.status).toBe("completed");
    expect(run.report).toMatchObject({ created: 2, skipped: 1, failed: 0 });
    const pages = await expectJson<Page[]>(
      await owner.get(`/api/page/project/${project.id}`),
    );
    const start = pages.find((page) => page.title === "Start");
    const rules = pages.find((page) => page.title === "Rules");
    expect(pages).toHaveLength(2);
    expect(rules?.parentId).toBe(start?.id);

    // A run belongs to the person who started it.
    await expectStatus(
      await world.as("admin").get(`/api/import-run/${run.id}`),
      404,
    );
    const mine = await expectJson<Run[]>(
      await owner.get(`/api/import-run/project/${project.id}`),
    );
    expect(mine.map((entry) => entry.id)).toEqual([run.id, check.id]);
    expect(
      await expectJson<Run[]>(
        await world.as("admin").get(`/api/import-run/project/${project.id}`),
      ),
    ).toEqual([]);
  },
);

test(
  "a GitHub issue import needs a connection or a token, and task rights",
  covers("importGithubRepositoryIssues"),
  async () => {
    const send = (role: "owner" | "viewer", data: Record<string, unknown>) =>
      world.as(role).post(`/api/import-run/github/${project.id}`, { data });

    // Nothing to read from: the project has no connection and no token came.
    await expectStatus(await send("owner", { dryRun: true }), 400);
    // A token names its repository, and a repository needs a token.
    await expectStatus(await send("owner", { token: "not-a-real-token" }), 400);
    await expectStatus(await send("owner", { repository: "octo/site" }), 400);
    // Viewers cannot create tasks, so they cannot import either.
    await expectStatus(await send("viewer", { dryRun: true }), 403);
  },
);

test(
  "a JSON export of issues is checked and imported with its history",
  covers("importJiraExport"),
  async () => {
    const owner = world.as("owner");
    const file = JSON.stringify({
      issues: [
        {
          key: "E2E-1",
          fields: {
            summary: "Imported from an export",
            status: { name: "To Do" },
            created: "2024-01-15T10:00:00.000+0000",
          },
          changelog: {
            histories: [
              {
                author: { displayName: "Someone Else" },
                created: "2024-01-16T10:00:00.000+0000",
                items: [
                  { field: "status", fromString: "Open", toString: "To Do" },
                ],
              },
            ],
          },
        },
      ],
    });
    const send = (ctx: typeof owner, dryRun: boolean, body = file) =>
      ctx.post(
        `/api/import-run/jira/${project.id}?dryRun=${dryRun}&fileName=issues.json`,
        { data: body, headers: { "Content-Type": "application/octet-stream" } },
      );
    const finished = (id: string) =>
      eventually(
        async () => {
          const run = await expectJson<Run>(
            await owner.get(`/api/import-run/${id}`),
          );
          return run.status === "running" ? null : run;
        },
        { what: "the import to finish" },
      );

    await expectStatus(await send(world.as("viewer"), true), 403);

    const check = await expectJson<Run>(await send(owner, true), 202);
    expect(await finished(check.id)).toMatchObject({
      kind: "jira",
      dryRun: true,
      status: "completed",
      report: { created: 1, failed: 0 },
    });

    const started = await expectJson<Run>(await send(owner, false), 202);
    expect(await finished(started.id)).toMatchObject({
      status: "completed",
      report: { created: 1, details: { history: 1 } },
    });

    // An XML file with a document type is refused, whatever it declares.
    const refused = await expectJson<Run>(
      await send(owner, true, '<!DOCTYPE rss [<!ENTITY a "b">]><rss/>'),
      202,
    );
    expect(await finished(refused.id)).toMatchObject({ status: "failed" });
  },
);
