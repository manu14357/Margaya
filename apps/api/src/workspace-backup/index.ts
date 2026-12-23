import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { receiveUpload } from "../import-run/upload";
import { getInstanceSettings } from "../instance-settings/snapshot";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  type z,
} from "../openapi";
import { taskExportSchema } from "../task-export/response";
import { toTaskExportResponse } from "../task-export/serialize";
import { checkWorkspaceName } from "../utils/check-workspace-name";
import { isInstanceAdmin } from "../utils/is-instance-admin";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceOwner } from "./access";
import { createWorkspaceBackup, listWorkspaceBackups } from "./controllers";
import {
  deletedWorkspaceRestoreSchema,
  type restoreReportSchema,
  workspaceBackupListSchema,
  workspaceRestoreListSchema,
  workspaceRestoreSchema,
} from "./response";
import { restoreLimits } from "./restore/archive";
import {
  deleteWorkspaceRestore,
  getWorkspaceRestore,
  listWorkspaceRestores,
  startRestoreRun,
  type WorkspaceRestoreRow,
} from "./restore/runs";
import {
  backupBinaryBody,
  createWorkspaceBackupBody,
  listWorkspaceBackupsQuery,
  restoreParam,
  restoreQuery,
} from "./schema";

// Workspace backups and restores. A backup is an export-queue job of kind
// "backup" that only workspace owners start, see, download or delete (the
// download and delete routes are the export ones, task-export/access.ts).
// A restore always makes a NEW workspace, owned by the person restoring;
// it never writes into an existing one.

const TAGS = ["Backups"];
// A person's own session only: an API key or an MCP connection is made to
// be handed to other tools, and an archive holds the whole workspace.
const owners = [
  requireUserSession,
  requireWorkspacePermission({ workspace: ["delete"] }),
  requireWorkspaceOwner,
] as const;

const createBackupRoute = createRoute({
  method: "post",
  operationId: "createWorkspaceBackup",
  path: "/",
  tags: TAGS,
  summary: "Start workspace backup",
  description:
    "Queue a backup of the whole workspace as one ZIP made for restoring: settings, roles, labels, projects, tasks with comments and history, pages, whiteboards, module records (quality, maintenance, costing, inspections, items and changes) and, with includeFiles, stored files. Never included: passwords, sessions, API keys, webhook and integration secrets, sign-in settings, public links, other people's private pages, the trash, notifications and personal settings. One at a time per workspace, at most 4 GB; kept for the export retention period. Download or delete it through the export routes. Workspace owners only, through their own signed-in session: API keys and MCP connections are refused.",
  middleware: [
    workspaceAccess.fromBody(),
    ...owners,
    requireEntitlement,
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createWorkspaceBackupBody } },
    },
  },
  responses: {
    200: jsonResponse("The queued backup", taskExportSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("No workspace access, or not a workspace owner"),
    409: errorResponse("A backup of this workspace is already being made"),
  },
});

const listBackupsRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceBackups",
  path: "/",
  tags: TAGS,
  summary: "List workspace backups",
  description:
    "The workspace's backups, newest first (at most 50), with their status and whether they can still be downloaded. Workspace owners only, through their own signed-in session: API keys and MCP connections are refused.",
  middleware: [workspaceAccess.fromQuery(), ...owners] as const,
  request: { query: listWorkspaceBackupsQuery },
  responses: {
    200: jsonResponse("The backups", workspaceBackupListSchema),
    403: errorResponse("No workspace access, or not a workspace owner"),
  },
});

export const workspaceBackup = apiRouter<
  BaseVariables & { workspaceId: string }
>()
  .openapi(createBackupRoute, async (c) => {
    const row = await createWorkspaceBackup({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      includeFiles: c.req.valid("json").includeFiles,
    });
    return c.json(await toTaskExportResponse(row), 200);
  })
  .openapi(listBackupsRoute, async (c) =>
    c.json(await listWorkspaceBackups(c.get("workspaceId")), 200),
  );

const restoreNotFound = errorResponse(
  "No restore with this id, or someone else's",
);

const startRestoreRoute = createRoute({
  method: "post",
  operationId: "restoreWorkspaceBackup",
  path: "/",
  tags: TAGS,
  summary: "Check or restore a backup",
  description:
    "Send a workspace backup (application/zip) as the request body. With dryRun true (the default) the backup is read and checked and the report says what a restore would bring over; nothing is written. With dryRun false it is restored into a NEW workspace that you own: every record gets a new id, references are remapped, people are matched to you by email (instance admins also bring along people who have an account here, never as owners), automation rules come back switched off, and integrations, webhooks and API keys must be set up again. A backup made by a newer version is refused. Answers at once with the run; read it with getWorkspaceRestore. At most one restore per person and one per server at a time; the upload is limited by WORKSPACE_RESTORE_MAX_MB (2048 MB by default). Restoring needs a user session and the right to create workspaces.",
  middleware: [requireUserSession] as const,
  request: {
    query: restoreQuery,
    body: {
      required: true,
      content: { "application/zip": { schema: backupBinaryBody } },
    },
  },
  responses: {
    202: jsonResponse("The run, started", workspaceRestoreSchema),
    400: errorResponse("No file, an empty one, or an invalid name"),
    403: errorResponse(
      "Not a user session, or workspace creation is limited to instance admins",
    ),
    408: errorResponse("The upload stalled"),
    413: errorResponse("The file is larger than the restore limit"),
    429: errorResponse("A restore is already running"),
  },
});

const listRestoresRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceRestores",
  path: "/",
  tags: TAGS,
  summary: "List my restores",
  description:
    "Your checks and restores of the last 30 days, newest first (at most 20).",
  middleware: [requireUserSession] as const,
  responses: {
    200: jsonResponse("The runs", workspaceRestoreListSchema),
    403: errorResponse("Not a user session"),
  },
});

const getRestoreRoute = createRoute({
  method: "get",
  operationId: "getWorkspaceRestore",
  path: "/{id}",
  tags: TAGS,
  summary: "Get restore",
  description:
    "One check or restore with its progress and, once finished, its report. Someone else's answers 404.",
  middleware: [requireUserSession] as const,
  request: { params: restoreParam },
  responses: {
    200: jsonResponse("The run", workspaceRestoreSchema),
    403: errorResponse("Not a user session"),
    404: restoreNotFound,
  },
});

const deleteRestoreRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkspaceRestore",
  path: "/{id}",
  tags: TAGS,
  summary: "Delete restore from history",
  description:
    "Removes a finished check or restore from your history. The workspace a restore made stays.",
  middleware: [requireUserSession] as const,
  request: { params: restoreParam },
  responses: {
    200: jsonResponse("Removed", deletedWorkspaceRestoreSchema),
    403: errorResponse("Not a user session"),
    404: restoreNotFound,
    409: errorResponse("The run is still going"),
  },
});

export function toWorkspaceRestore(row: WorkspaceRestoreRow) {
  return {
    id: row.id,
    dryRun: row.dryRun,
    status: row.status,
    source: row.source,
    workspaceName: row.workspaceName,
    phase: row.phase,
    done: row.done,
    total: row.total,
    report: (row.report ?? null) as z.infer<typeof restoreReportSchema> | null,
    error: row.error,
    workspaceId: row.workspaceId,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  };
}

const RESTRICTED =
  "Only instance admins can create workspaces on this server, so only they can restore a backup.";

export const workspaceRestore = apiRouter<BaseVariables>()
  .openapi(startRestoreRoute, async (c) => {
    const query = c.req.valid("query");
    const dryRun = query.dryRun !== "false";
    const instanceAdmin = await isInstanceAdmin(c);
    if (
      !dryRun &&
      getInstanceSettings().effective.restrictWorkspaceCreation &&
      !instanceAdmin
    ) {
      throw new HTTPException(403, { message: RESTRICTED });
    }
    if (query.name) {
      const check = checkWorkspaceName(query.name);
      if (!check.ok) throw new HTTPException(400, { message: check.reason });
    }
    const upload = await receiveUpload(c, restoreLimits.uploadBytes);
    const row = await startRestoreRun({
      userId: c.get("userId"),
      dryRun,
      source: query.fileName ?? "backup.zip",
      workspaceName: query.name ?? null,
      instanceAdmin,
      upload,
    });
    return c.json(toWorkspaceRestore(row), 202);
  })
  .openapi(listRestoresRoute, async (c) => {
    const rows = await listWorkspaceRestores(c.get("userId"));
    return c.json({ items: rows.map(toWorkspaceRestore) }, 200);
  })
  .openapi(getRestoreRoute, async (c) => {
    const row = await getWorkspaceRestore(
      c.get("userId"),
      c.req.valid("param").id,
    );
    if (!row) throw new HTTPException(404, { message: "Restore not found" });
    return c.json(toWorkspaceRestore(row), 200);
  })
  .openapi(deleteRestoreRoute, async (c) => {
    const row = await getWorkspaceRestore(
      c.get("userId"),
      c.req.valid("param").id,
    );
    if (!row) throw new HTTPException(404, { message: "Restore not found" });
    await deleteWorkspaceRestore(row);
    return c.json({ id: row.id, deleted: true as const }, 200);
  });
