import { and, desc, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import db from "../database";
import { importRunTable } from "../database/schema";
import { runGithubIssueImport } from "../github-issue-import/run";
import { githubImportBody } from "../github-issue-import/schema";
import { openGithubSource } from "../github-issue-import/source";
import { EXPORT_FILE_BYTES } from "../jira-export-import/read";
import { runJiraExportImport } from "../jira-export-import/run";
import {
  jiraExportQuery,
  readJiraExportOptions,
} from "../jira-export-import/schema";
import { assertJiraOptionsAllowed } from "../jira-import/run";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { PAGE_IMPORT_LIMITS } from "../page-import/limits";
import { runPageImport } from "../page-import/run";
import { requireProjectFeature } from "../project/features";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import {
  importAccessGuard,
  importProjectAccess,
  importRunAccess,
} from "./access";
import { importRunListSchema, importRunSchema } from "./response";
import { type ImportRunRow, startImportRun } from "./runs";
import {
  binaryBody,
  importFileQuery,
  importProjectParam,
  importRunParam,
} from "./schema";
import { toImportRun, toImportRunSummary } from "./serialize";
import { IMPORT_RUN_KINDS } from "./types";
import "./subscribers";
import { receiveUpload } from "./upload";

// Imports that run in the background. Starting one answers at once with a
// run; the work goes on in this process and the run carries its progress and
// its report. A run belongs to the person who started it: anyone else gets
// 404. Every import can be a dry run, which writes nothing.

const TAGS = ["Imports"];
const HISTORY_LIMIT = 20;
/** Options, a repository name and a token: nothing large. */
const GITHUB_BODY_BYTES = 64 * 1024;
const project = importProjectAccess();
const runNotFound = errorResponse(
  "No import with this id, or it belongs to someone else",
);
const busy = errorResponse(
  "Too many imports are running on this server, or the caller has one running",
);

const importPagesRoute = createRoute({
  method: "post",
  operationId: "importPages",
  path: "/pages/{projectId}",
  tags: TAGS,
  summary: "Import pages from a Markdown or HTML export",
  description:
    "Send a zip of Markdown (.md) and HTML (.html) files as the request body. Folders become the page tree: a folder's pages go under the file with the folder's name, or its index or readme file. Markdown and HTML are converted to the page format (headings, lists, task lists, tables, code blocks, quotes, links and inline marks); scripts, styles, frames and event handlers are dropped. Links between the files become page links. Pictures and other files of the zip that a page uses are stored as page files, within the upload size limit; pictures on other sites stay links and are never fetched. At most 25 MiB, 2,000 files, 200 MiB unpacked and 1,000 pages. Answers at once with a run: read it with getImportRun, or wait for IMPORT_UPDATED on the user socket. Needs page:create and the project's Pages feature.",
  middleware: [
    project,
    requireWorkspacePermission({ page: ["create"] }),
    requireProjectFeature("pages", { resource: "project", key: "projectId" }),
    requireEntitlement,
  ] as const,
  request: {
    params: importProjectParam,
    query: importFileQuery,
    body: {
      required: true,
      content: { "application/zip": { schema: binaryBody } },
    },
  },
  responses: {
    202: jsonResponse("The import, running", importRunSchema),
    400: errorResponse("No file, or an empty one"),
    403: errorResponse("Missing page:create, or the Pages feature is off"),
    404: errorResponse("No project with this id that the caller can reach"),
    413: errorResponse("The file is larger than 25 MiB"),
    429: busy,
  },
});

const importGithubRoute = createRoute({
  method: "post",
  operationId: "importGithubRepositoryIssues",
  path: "/github/{projectId}",
  tags: TAGS,
  summary: "Import the issues of a GitHub repository",
  description:
    "Reads a repository's issues (never its pull requests) through the project's GitHub connection, or with a personal access token sent in `token` for a repository named in `repository`. The token is used for this import only and is never stored, logged or returned. Each issue becomes a task: title, Markdown body, labels, created and closed times, open and closed mapped to columns through `statusMap`, assignees and the author matched to workspace members by their GitHub account, public email or name (unmatched people are named in the description), comments with their author and time, and milestones as cycles. Each task records its repository and issue number, so a re-run skips issues imported before, or updates them with mode `update`. Issues of the connected repository are linked to their tasks like the sync does. At most 5,000 tasks are written per run. GitHub's request limits are respected: a short wait is sat out, a long one ends the run with the time to try again. Answers at once with a run: read it with getImportRun, or wait for IMPORT_UPDATED on the user socket. Needs task:create.",
  middleware: [
    boundedRequestBody(GITHUB_BODY_BYTES),
    project,
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: importProjectParam,
    body: {
      required: true,
      content: { "application/json": { schema: githubImportBody } },
    },
  },
  responses: {
    202: jsonResponse("The import, running", importRunSchema),
    400: errorResponse(
      "No working GitHub connection, a token GitHub refuses, or a repository it can't read",
    ),
    403: errorResponse(
      "Missing task:create, or mode update without task:update",
    ),
    404: errorResponse("No project with this id that the caller can reach"),
    413: errorResponse("The request body is larger than 64 KiB"),
    429: busy,
    502: errorResponse("The connected repository could not be verified"),
  },
});

async function taskImportPermissions(c: Context) {
  const [update, comments, cycles, modules] = await Promise.all([
    hasWorkspacePermission(c, { task: ["update"] }),
    // Comments and history carry their original author, like the file
    // imports' comments.
    hasWorkspacePermission(c, { workspace: ["manage_settings"] }),
    hasWorkspacePermission(c, { cycle: ["create"] }),
    hasWorkspacePermission(c, { module: ["create"] }),
  ]);
  return { update, comments, cycles, modules };
}

const importJiraRoute = createRoute({
  method: "post",
  operationId: "importJiraExport",
  path: "/jira/{projectId}",
  tags: TAGS,
  summary: "Import issues from a Jira JSON or XML export",
  description:
    "Send the export file as the request body: a JSON file of issues (with a `fields` object and a `changelog` each, or the flat layout with `comments`, `attachments` and `history` lists, alone or under `projects`), or the XML view of an issue list. Each issue becomes a task like the CSV import's: summary, description, status through `statusMap`, priority through `priorityMap`, assignee and reporter matched to members by email or name, labels, dates, estimate, sub-tasks, issue links, sprints and components. Comments keep their author and time. A JSON export's change history is written as activity marked as imported, each entry with its original author and time; the XML view carries no history. Attachments are listed by name and link in the description: the files are not fetched. The file is read in pieces and is never held in memory whole; an XML file with a document type declaration is refused, and no entity other than the five built-in ones is expanded. Each task records its issue key, so a re-run skips issues imported before, or updates them with mode `update`, and adds only the comments and history entries it has not written. At most 30 MiB per file and 5,000 tasks written per run. Answers at once with a run: read it with getImportRun, or wait for IMPORT_UPDATED on the user socket. A dry run's report lists the file's statuses and priorities with a suggested match. Needs task:create.",
  middleware: [
    project,
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: importProjectParam,
    query: jiraExportQuery,
    body: {
      required: true,
      content: { "application/octet-stream": { schema: binaryBody } },
    },
  },
  responses: {
    202: jsonResponse("The import, running", importRunSchema),
    400: errorResponse("No file, an empty one, or options that can't be read"),
    403: errorResponse("Missing task:create, or an option's permission"),
    404: errorResponse("No project with this id that the caller can reach"),
    413: errorResponse("The file is larger than 30 MiB"),
    429: busy,
  },
});

const getImportRunRoute = createRoute({
  method: "get",
  operationId: "getImportRun",
  path: "/{id}",
  tags: TAGS,
  summary: "Get import",
  description:
    "One import the caller started: its status, progress and, once it has finished, its report (what was created, updated, skipped and failed, with reasons). Imports are kept for 90 days. Needs page:read for a page import and task:read for the others; 404 otherwise.",
  middleware: [importRunAccess()] as const,
  request: { params: importRunParam },
  responses: {
    200: jsonResponse("The import", importRunSchema),
    404: runNotFound,
  },
});

const listImportRunsRoute = createRoute({
  method: "get",
  operationId: "listImportRuns",
  path: "/project/{projectId}",
  tags: TAGS,
  summary: "List imports",
  description:
    "The caller's last 20 imports into a project, newest first, without their item lists. Page imports are listed with page:read, the others with task:read.",
  middleware: [project] as const,
  request: { params: importProjectParam },
  responses: {
    200: jsonResponse("The caller's imports", importRunListSchema),
    404: errorResponse("No project with this id that the caller can reach"),
  },
});

type Variables = BaseVariables & {
  workspaceId: string;
  importRun: ImportRunRow;
};

const importRun = apiRouter<Variables>()
  .openapi(importPagesRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { dryRun, fileName } = c.req.valid("query");
    const upload = await receiveUpload(c, PAGE_IMPORT_LIMITS.archiveBytes);
    const target = {
      workspaceId: c.get("workspaceId"),
      projectId,
      userId: c.get("userId"),
      apiBaseUrl: normalizeApiServerUrl(
        process.env.MARGAYA_API_URL || new URL(c.req.url).origin,
      ),
    };
    const row = await startImportRun(
      {
        workspaceId: target.workspaceId,
        projectId,
        userId: target.userId,
        kind: "pages",
        dryRun: dryRun === "true",
        source: fileName ?? "",
      },
      (run) => runPageImport({ run, upload, target }),
      upload.dispose,
      importAccessGuard(c, { page: ["create"] }),
    );
    return c.json(toImportRun(row), 202);
  })
  .openapi(importGithubRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { token, repository, dryRun, options } = c.req.valid("json");
    const permissions = await taskImportPermissions(c);
    if (options.mode === "update" && !permissions.update) {
      throw new HTTPException(403, {
        message: "Updating existing tasks requires task:update permission",
      });
    }
    const source = await openGithubSource(projectId, { token, repository });
    const userId = c.get("userId");
    const row = await startImportRun(
      {
        workspaceId: c.get("workspaceId"),
        projectId,
        userId,
        kind: "github",
        dryRun,
        source: source.nameWithOwner,
      },
      (run) =>
        runGithubIssueImport({
          run,
          projectId,
          userId,
          source,
          options,
          permissions,
        }),
      undefined,
      importAccessGuard(c, { task: ["create"] }),
    );
    return c.json(toImportRun(row), 202);
  })
  .openapi(importJiraRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const query = c.req.valid("query");
    const options = readJiraExportOptions(query.options);
    if (!options) {
      throw new HTTPException(400, {
        message: "The import options can't be read",
      });
    }
    const permissions = await taskImportPermissions(c);
    assertJiraOptionsAllowed(options, permissions);
    const upload = await receiveUpload(c, EXPORT_FILE_BYTES);
    const userId = c.get("userId");
    const row = await startImportRun(
      {
        workspaceId: c.get("workspaceId"),
        projectId,
        userId,
        kind: "jira",
        dryRun: query.dryRun === "true",
        source: query.fileName ?? "",
      },
      (run) =>
        runJiraExportImport({
          run,
          upload,
          projectId,
          userId,
          options,
          permissions,
        }),
      upload.dispose,
      importAccessGuard(c, { task: ["create"] }),
    );
    return c.json(toImportRun(row), 202);
  })
  .openapi(listImportRunsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    // A run names pages or tasks: each kind takes the right to read them.
    const [pages, tasks] = await Promise.all([
      hasWorkspacePermission(c, { page: ["read"] }),
      hasWorkspacePermission(c, { task: ["read"] }),
    ]);
    const kinds = IMPORT_RUN_KINDS.filter((kind) =>
      kind === "pages" ? pages : tasks,
    );
    const rows =
      kinds.length === 0
        ? []
        : await db
            .select()
            .from(importRunTable)
            .where(
              and(
                eq(importRunTable.projectId, projectId),
                eq(importRunTable.requestedBy, c.get("userId")),
                inArray(importRunTable.kind, kinds),
              ),
            )
            .orderBy(desc(importRunTable.createdAt))
            .limit(HISTORY_LIMIT);
    return c.json(rows.map(toImportRunSummary), 200);
  })
  .openapi(getImportRunRoute, (c) =>
    c.json(toImportRun(c.get("importRun")), 200),
  );

export default importRun;
