import { and, desc, eq } from "drizzle-orm";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import db from "../database";
import { importRunTable } from "../database/schema";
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
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { importProjectAccess, importRunAccess } from "./access";
import { importRunListSchema, importRunSchema } from "./response";
import { type ImportRunRow, startImportRun } from "./runs";
import {
  binaryBody,
  importFileQuery,
  importProjectParam,
  importRunParam,
} from "./schema";
import { toImportRun, toImportRunSummary } from "./serialize";
import "./subscribers";
import { receiveUpload } from "./upload";

// Imports that run in the background. Starting one answers at once with a
// run; the work goes on in this process and the run carries its progress and
// its report. A run belongs to the person who started it: anyone else gets
// 404. Every import can be a dry run, which writes nothing.

const TAGS = ["Imports"];
const HISTORY_LIMIT = 20;
const project = importProjectAccess();
const runNotFound = errorResponse(
  "No import with this id, or it belongs to someone else",
);
const busy = errorResponse("Too many imports are running on this server");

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

const getImportRunRoute = createRoute({
  method: "get",
  operationId: "getImportRun",
  path: "/{id}",
  tags: TAGS,
  summary: "Get import",
  description:
    "One import the caller started: its status, progress and, once it has finished, its report (what was created, updated, skipped and failed, with reasons). Imports are kept for 90 days.",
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
    "The caller's last 20 imports into a project, newest first, without their item lists.",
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
    );
    return c.json(toImportRun(row), 202);
  })
  .openapi(listImportRunsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const rows = await db
      .select()
      .from(importRunTable)
      .where(
        and(
          eq(importRunTable.projectId, projectId),
          eq(importRunTable.requestedBy, c.get("userId")),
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
