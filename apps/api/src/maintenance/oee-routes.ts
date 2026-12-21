import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { maintenanceOee } from "./oee";
import { requireWorkspaceApp } from "./platform";
import { oeeSchema } from "./response";
import { oeeQuery, workspaceIdParam } from "./schema";
import { MAINTENANCE_APP_KEY } from "./types";

// OEE per work center (oee.ts). Read only: counts and minutes, never money.

const oeeRoute = createRoute({
  method: "get",
  operationId: "getMaintenanceOee",
  path: "/workspace/{workspaceId}/oee",
  tags: ["Maintenance"],
  summary: "Get OEE per work center",
  description:
    "Availability × performance × quality per active work center and for all of them, over a period of days (the last 30 by default). Availability is running over working minutes (machine signals while a machine was heard, working minutes less maintenance downtime and recorded stops for the rest); performance is the pieces' run time over all running time, also outside working hours; quality is good over good plus scrap, from the floor reports. A part that can't be worked out is null. Needs maintenance:read and work_center:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({
      maintenance: ["read"],
      work_center: ["read"],
    }),
    requireWorkspaceApp(MAINTENANCE_APP_KEY),
  ] as const,
  request: { params: workspaceIdParam, query: oeeQuery },
  responses: {
    200: jsonResponse("OEE per work center", oeeSchema),
    400: errorResponse("A day out of range, or a period over 2 years"),
    403: errorResponse(
      "Missing maintenance:read or work_center:read, or the Maintenance app is off in this workspace",
    ),
  },
});

const oeeRoutes = apiRouter().openapi(oeeRoute, async (c) => {
  const { workspaceId } = c.req.valid("param");
  return c.json(
    await maintenanceOee(
      workspaceId,
      c.req.valid("query"),
      await requestHiddenProjectIds(c),
    ),
    200,
  );
});

export default oeeRoutes;
