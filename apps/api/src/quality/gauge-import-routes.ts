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
import { importGauges } from "./gauge-import";
import { requireQualityApp } from "./platform";
import { workspaceIdParam } from "./schema";

// CSV import of gauges (the shared record import), mounted beside the
// Quality app's routes under /api/quality.

type Variables = BaseVariables & { workspaceId: string };

const MAX_IMPORT_BYTES = 1024 * 1024;

const importGaugesRoute = createRoute({
  method: "post",
  operationId: "importGauges",
  path: "/workspace/{workspaceId}/gauges/import",
  tags: ["Quality"],
  summary: "Import gauges from CSV",
  description:
    "Columns: code (an asset's code, required), role (master or working), calibration_interval_days (1 to 3650) and owner (a member's email or unique name). An asset that is not a gauge becomes one with the next gauge number; a gauge gets the given values; blank cells keep the stored value. The gauge list export imports back (its other columns are ignored). Calibrations are not imported. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Needs gauge:update.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ gauge: ["update"] }),
    requireQualityApp(),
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
      "Missing gauge:update, or the Quality app is off (code APP_DISABLED)",
    ),
    413: errorResponse("The file is larger than 1 MB"),
  },
});

const gaugeImportRoutes = apiRouter<Variables>().openapi(
  importGaugesRoute,
  async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(
      await importGauges({
        workspaceId,
        userId: c.get("userId"),
        csv: body.csv,
        dryRun: body.dryRun,
      }),
      200,
    );
  },
);

export default gaugeImportRoutes;
