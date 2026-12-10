import { HTTPException } from "hono/http-exception";
import { readableRecordTypes } from "../app-record/access";
import { appRecordTypes } from "../app-record/registry";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { MAX_SCAN_CODE, resolveScanCode } from "./resolve";

// Scan lookup (tag "Scan"): resolves a scanned code to what it opens. The
// web app's one scan router calls it; floor screens use the same route.
// Mounted under /workspace.

const scanMatchSchema = z
  .object({
    kind: z.enum(["path", "task", "asset", "record"]),
    recordType: z.string().openapi({
      description: "The app record type for records; otherwise the kind.",
    }),
    recordId: z.string().nullable(),
    label: z.string(),
    path: z.string().openapi({
      description:
        "The web path below /dashboard/workspace/{workspaceId}/ to open.",
    }),
  })
  .openapi("ScanMatch");

const scanResultSchema = z
  .object({ matches: z.array(scanMatchSchema) })
  .openapi("ScanResult");

const scanParam = z.object({
  workspaceId: z.string(),
  code: z.string().min(1).max(MAX_SCAN_CODE).openapi({
    description:
      "The scanned text, URL-encoded: a link to a page of this workspace, a task key, an asset or location code, or an app record's number.",
  }),
});

const scanRoute = createRoute({
  method: "get",
  operationId: "resolveScan",
  path: "/{workspaceId}/scan/{code}",
  tags: ["Scan"],
  summary: "Resolve a scanned code",
  description:
    "What a scanned code opens, read-only: a scan never changes anything. Matches a link to a page of this workspace, a task key in a project the caller can see, an asset or location code (with asset:read), and record numbers of apps that are on and whose read permission the caller holds. Several matches are possible; none answers 404. Needs workspace:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: scanParam },
  responses: {
    200: jsonResponse("What the code matches", scanResultSchema),
    403: errorResponse("No workspace access"),
    404: errorResponse("Nothing in the workspace matches the code"),
  },
});

function allowedOrigins(origin: string | undefined): string[] {
  const origins = new Set<string>();
  for (const value of [
    process.env.MARGAYA_CLIENT_URL || "http://localhost:5173",
    origin,
  ]) {
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Not a URL: ignored.
    }
  }
  return [...origins];
}

const scan = apiRouter<BaseVariables & { workspaceId: string }>().openapi(
  scanRoute,
  async (c) => {
    const { workspaceId, code } = c.req.valid("param");
    const [hidden, canReadAssets, enabled] = await Promise.all([
      requestHiddenProjectIds(c),
      hasWorkspacePermission(c, { asset: ["read"] }),
      enabledWorkspaceApps(workspaceId),
    ]);
    const matches = await resolveScanCode({
      workspaceId,
      code,
      hidden,
      canReadAssets,
      recordTypes: await readableRecordTypes(
        c,
        workspaceId,
        enabled,
        appRecordTypes(),
      ),
      viewer: {
        userId: c.get("userId"),
        workspaceId,
        hiddenProjectIds: new Set(hidden),
      },
      allowedOrigins: allowedOrigins(c.req.header("Origin")),
    });
    if (matches.length === 0) {
      throw new HTTPException(404, {
        message: "Nothing in the workspace matches the code",
      });
    }
    return c.json({ matches }, 200);
  },
);

export default scan;
