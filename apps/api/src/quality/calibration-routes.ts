import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  responseTimestamp,
  z,
} from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { listWorkspaceCalibrations } from "./gauges";
import { requireQualityApp } from "./platform";
import { workspaceIdParam } from "./schema";
import { CALIBRATION_RESULTS } from "./types";

// The calibration records of every gauge in one list, for an audit or a
// period's review. Mounted on the Quality router.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & { workspaceId: string };

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE);

export const listWorkspaceCalibrationsQuery = z.object({
  from: day.optional().openapi({ description: "From this day (UTC)." }),
  to: day.optional().openapi({ description: "Up to and with this day (UTC)." }),
  result: z.enum(CALIBRATION_RESULTS).optional(),
  q: z.string().max(200).optional().openapi({
    description: "Gauge number, name or code, standard or outside lab.",
  }),
  limit: z.coerce.number().int().min(1).max(500).optional().openapi({
    description: "At most this many, newest first; 200 by default.",
  }),
});

const person = z
  .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
  .nullable();

const listRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceCalibrations",
  path: "/workspace/{workspaceId}/calibrations",
  tags: TAGS,
  summary: "List calibration records of all gauges",
  description:
    "Every gauge's calibration records, newest first, with the gauge's number and name; retired gauges included. Filters: days, result and text. Needs gauge:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ gauge: ["read"] }),
    requireQualityApp(),
  ] as const,
  request: { params: workspaceIdParam, query: listWorkspaceCalibrationsQuery },
  responses: {
    200: jsonResponse(
      "The records",
      z
        .object({
          records: z.array(
            z.object({
              id: z.string(),
              registerItemId: z.string(),
              gaugeNumber: z.string().nullable().openapi({
                description: "Null once the asset is no longer a gauge.",
              }),
              gaugeName: z.string(),
              calibratedAt: responseTimestamp,
              result: z.enum(CALIBRATION_RESULTS),
              standardUsed: z.string().nullable(),
              performedBy: person,
              performedByText: z.string().nullable(),
              certificateAttachmentId: z.string().nullable(),
              note: z.string().nullable(),
            }),
          ),
        })
        .openapi("WorkspaceCalibrationList"),
    ),
    400: errorResponse("A day that is not YYYY-MM-DD"),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
  },
});

const calibrationRoutes = apiRouter<Variables>().openapi(listRoute, async (c) =>
  c.json(
    await listWorkspaceCalibrations(c.get("workspaceId"), c.req.valid("query")),
    200,
  ),
);

export default calibrationRoutes;
