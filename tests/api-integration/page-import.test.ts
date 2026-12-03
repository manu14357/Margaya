import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { subscribeToEvent } from "../../apps/api/src/events";
import {
  IMPORT_INTERRUPTED,
  importRunsIdle,
  sweepImportRuns,
} from "../../apps/api/src/import-run/runs";
import type { ImportReport } from "../../apps/api/src/import-run/types";
import { resolveLocalPath } from "../../apps/api/src/storage/local";
import { buildZip, type FixtureFile } from "../api/page-import/zip-fixture";
import { auditRows } from "./helpers/audit-log";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  clearPageEvents,
  json,
  type PageScene,
  pageEvents,
  pageScene,
  recordPageEvents,
  setPagesEnabled,
} from "./helpers/pages";

// Importing pages from a Markdown or HTML export, end to end: the upload,
// the background run, the pages and files it writes, and who may do it.

type User = typeof schema.userTable.$inferSelect;
type RunJson = {
  id: string;
  projectId: string;
  kind: string;
  dryRun: boolean;
  status: "running" | "completed" | "failed";
  source: string;
  done: number;
  total: number | null;
  error: string | null;
  report: ImportReport | null;
};

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const EXPORT: FixtureFile[] = [
  {
    name: "handbook/Welcome.md",
    data: [
      "---",
      "title: Welcome aboard",
      "---",
      "# Welcome aboard",
      "",
      "Read the [rules](Welcome/Rules.html) and see ![logo](assets/logo.png).",
      "",
      "[The handbook](assets/handbook.pdf)",
      "",
      "- [x] Laptop",
      "- [ ] Badge",
      "",
      "![chart](https://cdn.example/chart.png)",
    ].join("\n"),
  },
  {
    name: "handbook/Welcome/Rules.html",
    data: `<html><head><title>House rules</title><script>steal()</script>
      <style>p { color: red }</style></head>
      <body onload="steal()"><h1>House rules</h1>
      <p onclick="steal()">Back to <a href="../Welcome.md">welcome</a>.
      <a href="javascript:steal()">click me</a></p>
      <table><tr><th>Rule</th></tr><tr><td>Be kind</td></tr></table>
      <iframe src="https://evil.example/frame"></iframe></body></html>`,
  },
  { name: "handbook/assets/logo.png", data: PNG },
  { name: "handbook/assets/handbook.pdf", data: "%PDF-1.4 a small test file" },
  { name: "handbook/assets/unused.txt", data: "no page links here" },
  { name: "../outside.md", data: "# Escaped" },
  { name: "handbook/link.md", data: "/etc/passwd", unixMode: 0o120777 },
];

let storageDir: string;
let s: PageScene;
const statuses: Array<{ runId: string; status: string; userId: string }> = [];
void subscribeToEvent<{ runId: string; status: string; userId: string }>(
  "import.status_changed",
  async (data) => {
    statuses.push(data);
  },
);

beforeEach(async () => {
  await resetTestDatabase();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-import-storage-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
  vi.stubEnv("S3_MAX_IMAGE_UPLOAD_BYTES", "");
  recordPageEvents("page.created");
  clearPageEvents();
  statuses.length = 0;
  s = await pageScene();
});

afterEach(async () => {
  await importRunsIdle();
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

function send(
  user: User,
  body: Buffer,
  { dryRun = false, projectId = s.project.id, fileName = "handbook.zip" } = {},
) {
  const query = new URLSearchParams({ dryRun: String(dryRun), fileName });
  return s.call(user, `/../import-run/pages/${projectId}?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/zip" },
    body,
  });
}

async function runOf(user: User, id: string) {
  const response = await s.call(user, `/../import-run/${id}`);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as RunJson;
}

/** Starts an import and waits for it to end. */
async function importAs(
  user: User,
  files: readonly FixtureFile[] | Buffer,
  options: { dryRun?: boolean; projectId?: string } = {},
) {
  const body = Buffer.isBuffer(files) ? files : buildZip(files);
  const response = await send(user, body, options);
  expect(response.status, await response.clone().text()).toBe(202);
  const started = (await response.json()) as RunJson;
  expect(started.status).toBe("running");
  await importRunsIdle();
  return runOf(user, started.id);
}

const pagesOf = (projectId: string) =>
  db
    .select()
    .from(schema.pageTable)
    .where(eq(schema.pageTable.projectId, projectId));
const assetsOf = (projectId: string) =>
  db
    .select()
    .from(schema.assetTable)
    .where(eq(schema.assetTable.projectId, projectId));

describe("API integration: page import", () => {
  it("previews an import without writing anything", async () => {
    const run = await importAs(s.ben, EXPORT, { dryRun: true });

    expect(run).toMatchObject({
      kind: "pages",
      dryRun: true,
      status: "completed",
      source: "handbook.zip",
      error: null,
    });
    expect(run.report).toMatchObject({
      total: 4,
      created: 2,
      skipped: 2,
      failed: 0,
      details: { pageLinks: 2, images: 1, attachments: 1, unusedFiles: 1 },
    });
    expect(
      run.report?.items.filter((item) => item.outcome === "skipped"),
    ).toEqual([
      expect.objectContaining({
        ref: "../outside.md",
        reason: "Paths that leave the archive aren't imported",
      }),
      expect.objectContaining({
        ref: "handbook/link.md",
        reason: "Symbolic links aren't imported",
      }),
    ]);
    const warnings = run.report?.warnings.map((warning) => warning.message);
    expect(warnings?.join("\n")).toMatch(/other websites are kept as links/);
    expect(warnings?.join("\n")).toMatch(/aren't web addresses were removed/);

    expect(await pagesOf(s.project.id)).toEqual([]);
    expect(await assetsOf(s.project.id)).toEqual([]);
    expect(pageEvents("page.created")).toEqual([]);
    expect(await auditRows(s.workspaceId, "import.run")).toEqual([]);
  });

  it("imports the pages, their tree, links and files", async () => {
    const run = await importAs(s.ben, EXPORT);
    expect(run.status, run.error ?? "").toBe("completed");
    expect(run.report).toMatchObject({ created: 2, skipped: 2, failed: 0 });

    const pages = await pagesOf(s.project.id);
    const welcome = pages.find((page) => page.title === "Welcome aboard");
    const rules = pages.find((page) => page.title === "House rules");
    expect(pages).toHaveLength(2);
    expect(welcome).toMatchObject({
      workspaceId: s.workspaceId,
      parentId: null,
      access: "public",
      ownerId: s.ben.id,
      createdById: s.ben.id,
    });
    expect(rules?.parentId).toBe(welcome?.id);

    const assets = await assetsOf(s.project.id);
    expect(assets).toHaveLength(2);
    const image = assets.find((asset) => asset.filename === "logo.png");
    const file = assets.find((asset) => asset.filename === "handbook.pdf");
    expect(image).toMatchObject({
      workspaceId: s.workspaceId,
      pageId: welcome?.id,
      taskId: null,
      mimeType: "image/png",
      size: PNG.length,
      kind: "image",
      surface: "page",
      createdBy: s.ben.id,
    });
    expect(file).toMatchObject({ kind: "attachment", pageId: welcome?.id });
    for (const asset of assets) {
      expect(existsSync(resolveLocalPath(asset.objectKey))).toBe(true);
    }

    // Read back through the page API, as another member.
    const read = await s.get(s.cara, welcome?.id ?? "");
    expect(read.contentMarkdown).toContain(
      `<margaya-page-link id="${rules?.id}"`,
    );
    expect(read.contentMarkdown).toContain(
      `![logo](http://localhost:1337/api/asset/${image?.id})`,
    );
    expect(read.contentMarkdown).toContain(
      `url="http://localhost:1337/api/asset/${file?.id}"`,
    );
    expect(read.contentMarkdown).toContain("- [x] Laptop");
    expect(read.contentMarkdown).toContain(
      "[chart](https://cdn.example/chart.png)",
    );
    expect(read.contentMarkdown).not.toContain("![chart]");
    // The title is the page's, not a repeated first heading.
    expect(read.contentMarkdown).not.toContain("# Welcome aboard");

    const rulesRead = await s.get(s.cara, rules?.id ?? "");
    expect(rulesRead.contentMarkdown).toContain(
      `<margaya-page-link id="${welcome?.id}"`,
    );
    expect(rulesRead.contentMarkdown).toContain("Be kind");
    expect(rulesRead.contentMarkdown).toContain("click me");
    expect(rulesRead.contentMarkdown).not.toMatch(
      /steal|javascript:|evil\.example|onclick|color: red/,
    );
    expect(JSON.stringify(rules)).not.toMatch(/steal|javascript:/);

    const references = await db
      .select()
      .from(schema.pageReferenceTable)
      .where(eq(schema.pageReferenceTable.pageId, welcome?.id ?? ""));
    expect(references.map((row) => row.entityId)).toContain(rules?.id);

    expect(
      pageEvents("page.created")
        .map((event) => event.data.pageId)
        .sort(),
    ).toEqual([welcome?.id, rules?.id].sort());
    expect(statuses.filter((entry) => entry.runId === run.id)).toContainEqual(
      expect.objectContaining({ status: "completed", userId: s.ben.id }),
    );

    const [audit] = await auditRows(s.workspaceId, "import.run");
    expect(audit).toMatchObject({
      actorUserId: s.ben.id,
      targetType: "project",
      targetId: s.project.id,
      metadata: { source: "pages", importId: run.id },
    });
  });

  it("imports again as new pages and never touches existing ones", async () => {
    const mine = await s.create(s.cara, { title: "Already here" });
    await importAs(s.ben, EXPORT);
    await importAs(s.ben, EXPORT);
    const titles = (await pagesOf(s.project.id)).map((page) => page.title);
    expect(titles.sort()).toEqual([
      "Already here",
      "House rules",
      "House rules",
      "Welcome aboard",
      "Welcome aboard",
    ]);
    expect((await s.get(s.cara, mine.id)).title).toBe("Already here");
  });

  it("keeps pages when files can't be stored", async () => {
    vi.stubEnv("MARGAYA_LOCAL_STORAGE", "false");
    const run = await importAs(s.ben, EXPORT);
    expect(run.report).toMatchObject({ created: 2, failed: 0 });
    expect(run.report?.details.images).toBeUndefined();
    expect(
      run.report?.warnings.map((warning) => warning.message).join("\n"),
    ).toMatch(/file uploads are turned off/);
    expect(await assetsOf(s.project.id)).toEqual([]);
    expect(await pagesOf(s.project.id)).toHaveLength(2);
  });

  it("reports a page that can't be read and imports the others", async () => {
    const run = await importAs(s.ben, [
      { name: "good.md", data: "# Good\n\ntext" },
      { name: "bad.md", data: "# Bad", crc: 1 },
      { name: "bad/child.md", data: "child of the bad page" },
    ]);
    expect(run.status).toBe("completed");
    expect(run.report).toMatchObject({ created: 2, failed: 1 });
    expect(
      run.report?.items.find((item) => item.outcome === "failed"),
    ).toMatchObject({
      ref: "bad.md",
      reason: '"bad.md" is damaged in the archive',
    });
    const pages = await pagesOf(s.project.id);
    // The failed page's sub-page moves up instead of being lost.
    expect(pages.find((page) => page.title === "child")?.parentId).toBeNull();
  });

  it("fails the run with a readable reason for a file that isn't a zip", async () => {
    const run = await importAs(s.ben, Buffer.from("not an archive at all"));
    expect(run).toMatchObject({
      status: "failed",
      error: "This file isn't a zip archive",
    });
    expect(await pagesOf(s.project.id)).toEqual([]);
    expect(statuses).toContainEqual(
      expect.objectContaining({ runId: run.id, status: "failed" }),
    );
  });

  it("fails the run when the archive has no pages", async () => {
    const run = await importAs(
      s.ben,
      buildZip([{ name: "only-pictures/a.png", data: PNG }]),
    );
    expect(run).toMatchObject({
      status: "failed",
      error: "The archive has no Markdown or HTML files to import",
    });
  });

  it("refuses uploads over the size limit and empty ones", async () => {
    const big = await send(s.ben, Buffer.alloc(26 * 1024 * 1024, 1));
    expect(big.status).toBe(413);
    const empty = await s.call(s.ben, `/../import-run/pages/${s.project.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/zip" },
    });
    expect(empty.status).toBe(400);
    expect(await db.select().from(schema.importRunTable)).toEqual([]);
  });

  describe("authorization", () => {
    it("needs a session", async () => {
      mockAnonymousSession();
      const response = await s.app.request(
        `/api/import-run/pages/${s.project.id}`,
        { method: "POST", body: buildZip(EXPORT) },
      );
      expect(response.status).toBe(401);
    });

    it("refuses members who may not create pages", async () => {
      const response = await send(s.viewer, buildZip(EXPORT));
      expect(response.status).toBe(403);
      const dry = await send(s.viewer, buildZip(EXPORT), { dryRun: true });
      expect(dry.status).toBe(403);
      expect(await db.select().from(schema.importRunTable)).toEqual([]);
    });

    it("answers 404 for a project of another workspace", async () => {
      const outsider = await createWorkspaceMember({ role: "owner" });
      for (const dryRun of [true, false]) {
        const response = await send(outsider.user, buildZip(EXPORT), {
          dryRun,
        });
        expect(response.status).toBe(404);
        expect(await response.text()).toBe("Project not found");
      }
      const unknown = await send(s.ben, buildZip(EXPORT), {
        projectId: "no-such-project",
      });
      expect(unknown.status).toBe(404);
      expect(await unknown.text()).toBe("Project not found");
      const list = await s.call(
        outsider.user,
        `/../import-run/project/${s.project.id}`,
      );
      expect(list.status).toBe(404);
      expect(await pagesOf(s.project.id)).toEqual([]);
    });

    it("answers 404 for a restricted project the caller isn't in", async () => {
      const restricted = await s.call(
        s.owner,
        `/../project/${s.project.id}/access/visibility`,
        json("PUT", { visibility: "restricted" }),
      );
      expect(restricted.status, await restricted.clone().text()).toBe(200);
      const response = await send(s.ben, buildZip(EXPORT));
      expect(response.status).toBe(404);
      expect(await pagesOf(s.project.id)).toEqual([]);
    });

    it("refuses when the project's Pages feature is off", async () => {
      await setPagesEnabled(s.project.id, false);
      const response = await send(s.ben, buildZip(EXPORT));
      expect(response.status).toBe(403);
    });

    it("shows a run only to the person who started it", async () => {
      const run = await importAs(s.ben, EXPORT, { dryRun: true });
      for (const user of [s.cara, s.admin, s.owner]) {
        const response = await s.call(user, `/../import-run/${run.id}`);
        expect(response.status).toBe(404);
        expect(await response.text()).toBe("Import not found");
      }
      const outsider = await createWorkspaceMember({ role: "owner" });
      const foreign = await s.call(outsider.user, `/../import-run/${run.id}`);
      expect(foreign.status).toBe(404);
      const unknown = await s.call(s.ben, "/../import-run/nope");
      expect(unknown.status).toBe(404);

      const mine = await s.call(
        s.ben,
        `/../import-run/project/${s.project.id}`,
      );
      const list = (await mine.json()) as Array<Record<string, unknown>>;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        id: run.id,
        counts: { total: 4, created: 2, skipped: 2 },
      });
      expect(list[0]).not.toHaveProperty("report");
      const theirs = await s.call(
        s.cara,
        `/../import-run/project/${s.project.id}`,
      );
      expect(await theirs.json()).toEqual([]);
    });

    it("hides a run from its requester once the project is closed to them", async () => {
      const run = await importAs(s.ben, EXPORT, { dryRun: true });
      const restricted = await s.call(
        s.owner,
        `/../project/${s.project.id}/access/visibility`,
        json("PUT", { visibility: "restricted" }),
      );
      expect(restricted.status).toBe(200);
      expect((await s.call(s.ben, `/../import-run/${run.id}`)).status).toBe(
        404,
      );
    });
  });

  describe("housekeeping", () => {
    it("fails runs whose process stopped and removes old history", async () => {
      const base = {
        workspaceId: s.workspaceId,
        projectId: s.project.id,
        requestedBy: s.ben.id,
        kind: "pages" as const,
      };
      const now = new Date();
      const minutesAgo = (minutes: number) =>
        new Date(now.getTime() - minutes * 60_000);
      const [stale, alive, old] = await db
        .insert(schema.importRunTable)
        .values([
          { ...base, heartbeatAt: minutesAgo(10) },
          { ...base, heartbeatAt: minutesAgo(1) },
          {
            ...base,
            status: "completed",
            createdAt: minutesAgo(91 * 24 * 60),
            heartbeatAt: minutesAgo(91 * 24 * 60),
          },
        ])
        .returning();

      expect(await sweepImportRuns(now)).toMatchObject({
        failed: 1,
        deleted: 1,
      });
      const rows = await db
        .select()
        .from(schema.importRunTable)
        .where(and(eq(schema.importRunTable.projectId, s.project.id)));
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(stale?.id ?? "")).toMatchObject({
        status: "failed",
        error: IMPORT_INTERRUPTED,
      });
      expect(byId.get(alive?.id ?? "")?.status).toBe("running");
      expect(byId.has(old?.id ?? "")).toBe(false);
      expect(statuses).toContainEqual(
        expect.objectContaining({ runId: stale?.id, status: "failed" }),
      );
    });
  });
});
