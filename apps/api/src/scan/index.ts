import { HTTPException } from "hono/http-exception";
import { cappedProjectsOf, readableRecordTypes } from "../app-record/access";
import { appRecordTypes } from "../app-record/registry";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  requestHiddenProjectIds,
  requestHiddenTaskProjectIds,
} from "../project/visibility";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { parseGs1 } from "./gs1";
import { allowedOrigins, MAX_SCAN_CODE, resolveScanCode } from "./resolve";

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

const gs1Schema = z
  .object({
    gtin: z.string().nullable().openapi({ description: "AI 01, 14 digits." }),
    sscc: z.string().nullable().openapi({ description: "AI 00, 18 digits." }),
    batch: z.string().nullable().openapi({ description: "AI 10." }),
    serial: z.string().nullable().openapi({ description: "AI 21." }),
    expiresOn: z.string().nullable().openapi({
      description: "AI 17 as YYYY-MM-DD (day 00: the month's last day).",
    }),
    producedOn: z.string().nullable().openapi({ description: "AI 11." }),
    bestBefore: z.string().nullable().openapi({ description: "AI 15." }),
    count: z.string().nullable().openapi({ description: "AI 30 or 37." }),
    itemId: z.string().nullable().openapi({
      description: "The item its GTIN names, when exactly one you may open.",
    }),
    lotId: z.string().nullable().openapi({
      description: "That item's batch or serial number, when it exists.",
    }),
    handlingUnitId: z.string().nullable().openapi({
      description: "The handling unit its SSCC names.",
    }),
  })
  .openapi("ScanGs1");

const scanResultSchema = z
  .object({
    matches: z.array(scanMatchSchema),
    gs1: gs1Schema.nullable().openapi({
      description:
        "What a GS1 code carries (GS1-128, DataMatrix or QR, or typed with brackets); null for other codes.",
    }),
  })
  .openapi("ScanResult");

const scanParam = z.object({
  workspaceId: z.string(),
  code: z.string().min(1).max(MAX_SCAN_CODE).openapi({
    description:
      "The scanned text, URL-encoded: a link to a page of this workspace, a task key, an asset or location code, an app record's number, or a GS1 code (group separators kept).",
  }),
});

const scanRoute = createRoute({
  method: "get",
  operationId: "resolveScan",
  path: "/{workspaceId}/scan/{code}",
  tags: ["Scan"],
  summary: "Resolve a scanned code",
  description:
    "What a scanned code opens, read-only: a scan never changes anything. Matches a link to a page of this workspace, a task key in a project the caller can see, an asset or location code (with asset:read), and record numbers of apps that are on and whose read permission the caller holds. A GS1 code answers its fields (GTIN, batch, expiry, serial, SSCC) with the item, batch and handling unit they name, even when none is found. Several matches are possible; none answers 404. Needs workspace:read.",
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
      hidden: await requestHiddenTaskProjectIds(c),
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
        cappedProjectIds: cappedProjectsOf(c.get("userId"), workspaceId),
      },
      allowedOrigins: allowedOrigins(c.req.header("Origin")),
    });
    const gs1 = parseGs1(code);
    if (matches.length === 0 && !gs1) {
      throw new HTTPException(404, {
        message: "Nothing in the workspace matches the code",
      });
    }
    const only = (type: string) => {
      const found = matches.filter((match) => match.recordType === type);
      return found.length === 1 ? (found[0]?.recordId ?? null) : null;
    };
    return c.json(
      {
        matches,
        gs1: gs1
          ? {
              gtin: gs1.gtin ?? gs1.contentGtin ?? null,
              sscc: gs1.sscc ?? null,
              batch: gs1.batch ?? null,
              serial: gs1.serial ?? null,
              expiresOn: gs1.expiresOn ?? null,
              producedOn: gs1.producedOn ?? null,
              bestBefore: gs1.bestBefore ?? null,
              count: gs1.count ?? null,
              itemId: only("item"),
              lotId: only("inventory_lot"),
              handlingUnitId: only("handling_unit"),
            }
          : null,
      },
      200,
    );
  },
);

export default scan;
