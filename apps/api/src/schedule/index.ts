import type { Context } from "hono";
import db from "../database";
import { mayReadStock } from "../inventory/hidden-stock";
import { apiRouter, type BaseVariables } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { readCapacity } from "./capacity";
import {
  saveScheduleSettings,
  updatePlannedOperation,
  updatePlannedOrder,
} from "./edit";
import { floorRoute, readFloor } from "./floor";
import { loadScheduleSettings } from "./load";
import { type PlanReader, planState, readPlan } from "./plan-view";
import { publishPlan } from "./publish";
import {
  capacityRoute,
  copyStaffingRoute,
  createAssignmentRoute,
  deleteAssignmentRoute,
  operationWhyRoute,
  planRoute,
  planStateRoute,
  publishRoute,
  runPlanRoute,
  settingsRoute,
  staffingRoute,
  updateAssignmentRoute,
  updateOperationRoute,
  updateOrderRoute,
  updateSettingsRoute,
  whatIfRoute,
} from "./routes";
import { runPlanNow } from "./run";
import {
  copyStaffing,
  createAssignment,
  deleteAssignment,
  readStaffing,
  updateAssignment,
} from "./staffing";
import { whatIf } from "./what-if";
import { operationWhy } from "./why";

// Mounted at /scheduling. Paths: /{workspaceId}/settings, /{workspaceId}/plan…,
// /{workspaceId}/capacity, /{workspaceId}/staffing….

type Variables = BaseVariables & { workspaceId: string };

export async function readerOf(c: Context): Promise<PlanReader> {
  return {
    workspaceId: c.get("workspaceId") as string,
    hiddenProjectIds: await requestHiddenProjectIds(c),
    maintenance: await hasWorkspacePermission(c, { maintenance: ["read"] }),
  };
}

const whyOf = async (c: Context, operationId: string) =>
  operationWhy(
    { ...(await readerOf(c)), stock: await mayReadStock(c) },
    operationId,
  );

const router = apiRouter<Variables>()
  .openapi(settingsRoute, async (c) =>
    c.json(await loadScheduleSettings(db, c.get("workspaceId")), 200),
  )
  .openapi(updateSettingsRoute, async (c) =>
    c.json(
      await saveScheduleSettings(
        c.get("workspaceId"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(planRoute, async (c) =>
    c.json(await readPlan(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(planStateRoute, async (c) =>
    c.json(await planState(c.get("workspaceId")), 200),
  )
  .openapi(runPlanRoute, async (c) => {
    await runPlanNow(c.get("workspaceId"), c.get("userId"));
    return c.json(await planState(c.get("workspaceId")), 200);
  })
  .openapi(publishRoute, async (c) =>
    c.json(
      await publishPlan(
        c.get("workspaceId"),
        c.get("userId"),
        c.req.valid("json").workCenterIds,
      ),
      200,
    ),
  )
  .openapi(operationWhyRoute, async (c) =>
    c.json(await whyOf(c, c.req.valid("param").operationId), 200),
  )
  .openapi(updateOperationRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    await updatePlannedOperation(
      c.get("workspaceId"),
      operationId,
      c.req.valid("json"),
    );
    return c.json(await whyOf(c, operationId), 200);
  })
  .openapi(updateOrderRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    await updatePlannedOrder(
      workspaceId,
      c.req.valid("param").orderId,
      c.req.valid("json"),
    );
    return c.json(await planState(workspaceId), 200);
  })
  .openapi(whatIfRoute, async (c) =>
    c.json(await whatIf(await readerOf(c), c.req.valid("param").orderId), 200),
  )
  .openapi(capacityRoute, async (c) =>
    c.json(await readCapacity(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(staffingRoute, async (c) =>
    c.json(await readStaffing(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(createAssignmentRoute, async (c) => {
    const { acknowledgedWarnings, ...input } = c.req.valid("json");
    return c.json(
      await createAssignment(
        c.get("workspaceId"),
        c.get("userId"),
        input,
        acknowledgedWarnings,
      ),
      201,
    );
  })
  .openapi(copyStaffingRoute, async (c) =>
    c.json(
      await copyStaffing(
        c.get("workspaceId"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(updateAssignmentRoute, async (c) => {
    const { acknowledgedWarnings, ...input } = c.req.valid("json");
    return c.json(
      await updateAssignment(
        c.get("workspaceId"),
        c.req.valid("param").assignmentId,
        input,
        acknowledgedWarnings,
      ),
      200,
    );
  })
  .openapi(deleteAssignmentRoute, async (c) => {
    await deleteAssignment(
      c.get("workspaceId"),
      c.req.valid("param").assignmentId,
    );
    return c.body(null, 204);
  })
  .openapi(floorRoute, (c) => readFloor(c));

export default router;
