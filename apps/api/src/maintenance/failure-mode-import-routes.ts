import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { recordImportBody, recordImportReportSchema } from "../record-import";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { importFailureModes } from "./failure-mode-import";
import { requireWorkspaceApp } from "./platform";
import { workspaceIdParam } from "./schema";
import { MAINTENANCE_APP_KEY } from "./types";

// CSV import of failure modes (the shared record import). Mounted with the
// app's other routes under /api/maintenance.

type Variables = BaseVariables & { workspaceId: string };

const MAX_IMPORT_BYTES = 1024 * 1024;

const importFailureModesRoute = createRoute({
  method: "post",
  operationId: "importFailureModes",
  path: "/workspace/{workspaceId}/failure-modes/import",
  tags: ["Maintenance"],
  summary: "Import failure modes from CSV",
  description:
    "Columns: name (required), type (maintenance, quality, operations or other) and active (yes or no). A new name adds a failure mode; a known name (case ignored) updates its type and active flag; blank cells keep the stored value. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Needs maintenance:delete (managing the app's lists).",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ maintenance: ["delete"] }),
    requireWorkspaceApp(MAINTENANCE_APP_KEY),
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: recordImportBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    403: errorResponse(
      "Missing maintenance:delete, or the Maintenance app is off (code APP_DISABLED)",
    ),
    413: errorResponse("The file is larger than 1 MB"),
  },
});

const failureModeImportRoutes = apiRouter<Variables>().openapi(
  importFailureModesRoute,
  async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(
      await importFailureModes({
        workspaceId,
        userId: c.get("userId"),
        csv: body.csv,
        dryRun: body.dryRun,
      }),
      200,
    );
  },
);

export default failureModeImportRoutes;
