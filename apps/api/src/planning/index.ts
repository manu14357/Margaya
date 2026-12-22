import { desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import { planningRunTable, userTable } from "../database/schema";
import { apiRouter, type BaseVariables } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { probeProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  projectsCappedAgainst,
} from "../utils/require-workspace-permission";
import { loadProductionSettings } from "../work-order/settings";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { applyActions, decideActions, listActions } from "./actions";
import { readBuild } from "./build";
import { type ConvertRights, convertPlannedOrders } from "./convert";
import {
  clearForecast,
  importForecast,
  readForecast,
  saveForecast,
} from "./forecast";
import {
  type PlanningReader,
  type ProjectSight,
  readCell,
  readGrid,
} from "./grid";
import { readOutbound } from "./outbound";
import { deletePlanned, listPlanned, updatePlanned } from "./planned";
import { checkDelivery } from "./promise";
import {
  actionsRoute,
  applyActionsRoute,
  buildRoute,
  cellRoute,
  clearForecastRoute,
  convertPlannedRoute,
  decideActionsRoute,
  deletePlannedRoute,
  deliveryRoute,
  forecastRoute,
  gridRoute,
  importForecastRoute,
  itemPlanningRoute,
  outboundRoute,
  plannedRoute,
  runsRoute,
  saveForecastRoute,
  settingsRoute,
  startRunRoute,
  updateItemPlanningRoute,
  updatePlannedRoute,
  updateSettingsRoute,
} from "./routes";
import { KEEP_RUNS, runningNow, runPlanning } from "./run";
import {
  loadItemPlanning,
  loadPlanningSettings,
  saveItemPlanning,
  savePlanningSettings,
} from "./settings";
import "./subscribers";

// Mounted at /planning in src/index.ts. Paths: /{workspaceId}/settings,
// /runs, /actions…, /planned-orders…, /grid…, /forecast…, /items/…,
// /delivery and /outbound.

type Variables = BaseVariables & { workspaceId: string };

async function sightOf(c: Context): Promise<ProjectSight> {
  const [hiddenProjectIds, noWorkOrderProjectIds] = await Promise.all([
    requestHiddenProjectIds(c),
    projectsCappedAgainst(c, { work_order: ["read"] }),
  ]);
  return { hiddenProjectIds, noWorkOrderProjectIds };
}

export async function readerOf(c: Context): Promise<PlanningReader> {
  const [sight, salesOrders, purchaseOrders] = await Promise.all([
    sightOf(c),
    hasWorkspacePermission(c, { sales_order: ["read"] }),
    hasWorkspacePermission(c, { purchase_order: ["read"] }),
  ]);
  return {
    ...sight,
    workspaceId: c.get("workspaceId") as string,
    salesOrders,
    purchaseOrders,
  };
}

/**
 * Planned work orders go to the project for new orders, so the caller needs
 * the rights there that Production asks for: work_order:create and
 * task:create. One check after another: the probe names its project on `c`.
 */
async function convertRights(c: Context): Promise<ConvertRights> {
  const workspaceId = c.get("workspaceId") as string;
  const buyRefusal = !(await isWorkspaceAppEnabled(workspaceId, "purchasing"))
    ? "Turn on Purchasing first"
    : (await hasWorkspacePermission(c, { purchase_order: ["create"] }))
      ? null
      : "You can't create purchase orders";
  const noMake = (makeRefusal: string) => ({
    makeRefusal,
    buyRefusal,
    projectId: null,
  });
  if (!(await isWorkspaceAppEnabled(workspaceId, "production"))) {
    return noMake("Turn on Production first");
  }
  if (!(await hasWorkspacePermission(c, { work_order: ["create"] }))) {
    return noMake("You can't create work orders");
  }
  const { defaultProjectId } = await loadProductionSettings(db, workspaceId);
  if (!defaultProjectId) {
    return noMake("Choose a project for new orders in the Production settings");
  }
  const answer = await probeProjectPermission(c, defaultProjectId, {
    work_order: ["create"],
    task: ["create"],
  });
  return answer === "ok"
    ? { makeRefusal: null, buyRefusal, projectId: defaultProjectId }
    : noMake(
        answer === "hidden"
          ? "New work orders go to a project you can't see"
          : "Your role can't create work orders in the project new orders go to",
      );
}

type RunRow = typeof planningRunTable.$inferSelect;

function runView(row: RunRow, name: string | null) {
  return {
    id: row.id,
    status: row.status,
    trigger: row.trigger,
    items: row.items,
    plannedOrders: row.plannedOrders,
    actions: row.actions,
    error: row.error,
    startedBy: row.startedBy ? { id: row.startedBy, name: name ?? "" } : null,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

async function readRuns(workspaceId: string) {
  const rows = await db
    .select({ run: planningRunTable, name: userTable.name })
    .from(planningRunTable)
    .leftJoin(userTable, eq(userTable.id, planningRunTable.startedBy))
    .where(eq(planningRunTable.workspaceId, workspaceId))
    .orderBy(desc(planningRunTable.startedAt))
    .limit(KEEP_RUNS);
  const runs = rows.map((row) => runView(row.run, row.name));
  return {
    running: (await runningNow(workspaceId)) !== null,
    lastRun: runs.find((run) => run.status === "done") ?? null,
    runs,
  };
}

const router = apiRouter<Variables>()
  .openapi(settingsRoute, async (c) =>
    c.json(await loadPlanningSettings(db, c.get("workspaceId")), 200),
  )
  .openapi(updateSettingsRoute, async (c) =>
    c.json(
      await savePlanningSettings(
        c.get("workspaceId"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(itemPlanningRoute, async (c) => {
    const { itemId, siteId } = c.req.valid("param");
    return c.json(
      await loadItemPlanning(c.get("workspaceId"), itemId, siteId),
      200,
    );
  })
  .openapi(updateItemPlanningRoute, async (c) => {
    const { itemId, siteId } = c.req.valid("param");
    return c.json(
      await saveItemPlanning({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        itemId,
        siteId,
        patch: c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(runsRoute, async (c) =>
    c.json(await readRuns(c.get("workspaceId")), 200),
  )
  .openapi(startRunRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const run = await runPlanning({
      workspaceId,
      userId: c.get("userId"),
      trigger: "person",
    });
    const [user] = run.startedBy
      ? await db
          .select({ name: userTable.name })
          .from(userTable)
          .where(eq(userTable.id, run.startedBy))
          .limit(1)
      : [];
    return c.json(runView(run, user?.name ?? null), 200);
  })
  .openapi(actionsRoute, async (c) =>
    c.json(await listActions(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(applyActionsRoute, async (c) => {
    const rights = await convertRights(c);
    const [updateWorkOrders, noUpdateProjectIds, sight] = await Promise.all([
      hasWorkspacePermission(c, { work_order: ["update"] }),
      projectsCappedAgainst(c, { work_order: ["update"] }),
      sightOf(c),
    ]);
    const results = await applyActions({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      ids: c.req.valid("json").ids,
      rights: { ...rights, updateWorkOrders, noUpdateProjectIds },
      sight,
    });
    return c.json({ results }, 200);
  })
  .openapi(decideActionsRoute, async (c) => {
    const { ids, decision } = c.req.valid("json");
    return c.json(
      await decideActions({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        ids,
        decision,
        sight: await sightOf(c),
      }),
      200,
    );
  })
  .openapi(plannedRoute, async (c) =>
    c.json(await listPlanned(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(updatePlannedRoute, async (c) => {
    await updatePlanned({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      id: c.req.valid("param").plannedOrderId,
      patch: c.req.valid("json"),
    });
    return c.json(await listPlanned(await readerOf(c), {}), 200);
  })
  .openapi(deletePlannedRoute, async (c) => {
    await deletePlanned({
      workspaceId: c.get("workspaceId"),
      id: c.req.valid("param").plannedOrderId,
    });
    return c.json(await listPlanned(await readerOf(c), {}), 200);
  })
  .openapi(convertPlannedRoute, async (c) => {
    const results = await convertPlannedOrders({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      ids: c.req.valid("json").ids,
      rights: await convertRights(c),
    });
    return c.json({ results }, 200);
  })
  .openapi(gridRoute, async (c) =>
    c.json(await readGrid(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(cellRoute, async (c) =>
    c.json(await readCell(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(forecastRoute, async (c) =>
    c.json(await readForecast(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(saveForecastRoute, async (c) => {
    const { itemId, siteId } = c.req.valid("param");
    await saveForecast({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      itemId,
      siteId,
      cells: c.req.valid("json").cells,
    });
    return c.body(null, 204);
  })
  .openapi(clearForecastRoute, async (c) => {
    const { itemId, siteId } = c.req.valid("param");
    await clearForecast({ workspaceId: c.get("workspaceId"), itemId, siteId });
    return c.body(null, 204);
  })
  .openapi(importForecastRoute, async (c) =>
    c.json(
      await importForecast({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        csv: c.req.valid("json").csv,
      }),
      200,
    ),
  )
  .openapi(buildRoute, async (c) =>
    c.json(
      await readBuild(c.get("workspaceId"), {
        itemId: c.req.valid("param").itemId,
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(deliveryRoute, async (c) =>
    c.json(
      await checkDelivery(c.get("workspaceId"), c.req.valid("query")),
      200,
    ),
  )
  .openapi(outboundRoute, async (c) =>
    c.json(await readOutbound(await readerOf(c), c.req.valid("query")), 200),
  );

export default router;
