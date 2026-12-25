import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { viewerOf } from "../controlled-document";
import db from "../database";
import { workOrderOperationTable, workOrderTable } from "../database/schema";
import { hidingStock } from "../inventory/hidden-stock";
import { apiRouter, type BaseVariables } from "../openapi";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import productionExtras from "../production-extras";
import { requestHiddenProjectIds } from "../project/visibility";
import { isQualityAppOn } from "../quality/platform";
import { allowedOrigins } from "../scan/resolve";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { OPERATION_NOT_FOUND } from "../work-order/service";
import {
  type FloorReader,
  floorQueue,
  floorWorkCenters,
  myWork,
} from "./cards";
import { floorOperation, shortOperations } from "./detail";
import { dispatchOperation } from "./dispatch";
import { enterEarlierWork } from "./earlier-work";
import { markMachineDown } from "./machine-down";
import {
  endShift,
  finishOperation,
  pauseOperation,
  reopenOperation,
  reportQuantity,
  reverseQuantity,
  startOperation,
} from "./operations";
import "./records";
import { operationModels } from "./models";
import { reportUnits } from "./report-units";
import {
  dispatchRoute,
  earlierWorkRoute,
  endShiftRoute,
  finishRoute,
  machineDownRoute,
  mineRoute,
  modelsRoute,
  operationRoute,
  orderStopsRoute,
  pauseRoute,
  queueRoute,
  reopenRoute,
  reportRoute,
  reverseRoute,
  scanRoute,
  startRoute,
  stepRoute,
  stopReasonRoute,
  unitRoute,
  workCentersRoute,
} from "./routes";
import { scanOnFloor } from "./scan";
import { answerStep } from "./steps";
import { explainStop, openStop, orderStops } from "./stops";
import { unitStock, unitTraveler } from "./traveler";

// Mounted at /production. Paths: /{workspaceId}/floor….

const MAX_OFFLINE_MS = 24 * 60 * 60 * 1000;

async function readerOf(c: Context, workspaceId: string): Promise<FloorReader> {
  return {
    workspaceId,
    userId: c.get("userId") as string,
    hiddenProjectIds: await requestHiddenProjectIds(c),
  };
}

/** The caller, when they may read controlled documents and Quality is on. */
async function documentReader(c: Context, workspaceId: string) {
  const reads = await hasWorkspacePermission(c, {
    controlled_document: ["read"],
  });
  return reads && (await isQualityAppOn(workspaceId)) ? viewerOf(c) : null;
}

/** When it was done. A clock that runs ahead counts as now. */
function doneAt(occurredAt: string | undefined): Date | undefined {
  if (!occurredAt) return undefined;
  const at = new Date(occurredAt);
  const age = Date.now() - at.getTime();
  if (age > MAX_OFFLINE_MS) {
    throw new HTTPException(400, {
      message:
        "occurredAt: more than a day ago. Ask a supervisor to add it with Enter earlier work on the order.",
    });
  }
  return age > 0 ? at : undefined;
}

type Place = { workspaceId: string; operationId: string };

/** One posting: all of it or nothing, with its events after the commit. */
async function post<Result>(
  c: Context,
  scope: string,
  place: { workspaceId: string; operationId?: string },
  run: (context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await hidingStock(c, () =>
    withSafePosting(
      {
        workspaceId: place.workspaceId,
        userId: c.get("userId") as string,
        scope: `production_floor.${scope}`,
        recordType: WORK_ORDER_RECORD_TYPE,
        recordId: place.operationId ?? place.workspaceId,
        // Each action locks its order and operation itself.
        lock: async () => true,
      },
      (_, context) => run(context),
    ),
  );
  return result;
}

const callOf = (c: Context, { workspaceId, operationId }: Place) => ({
  workspaceId,
  operationId,
  userId: c.get("userId") as string,
});

async function stateOf(operationId: string) {
  const [row] = await db
    .select({
      operation: workOrderOperationTable,
      orderStatus: workOrderTable.status,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(eq(workOrderOperationTable.id, operationId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  return row;
}

async function countersOf(operationId: string) {
  const { operation } = await stateOf(operationId);
  return {
    status: operation.status,
    goodQuantity: roundDecimal(operation.goodQuantity),
    scrappedQuantity: roundDecimal(operation.scrappedQuantity),
    reworkedQuantity: roundDecimal(operation.reworkedQuantity),
  };
}

const mayUpdate = (c: Context) =>
  hasWorkspacePermission(c, { work_order: ["update"] });

const router = apiRouter<BaseVariables>()
  .openapi(queueRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await floorQueue(await readerOf(c, workspaceId), c.req.valid("query")),
      200,
    );
  })
  .openapi(mineRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await myWork(await readerOf(c, workspaceId)), 200);
  })
  .openapi(workCentersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await floorWorkCenters(await readerOf(c, workspaceId)), 200);
  })
  .openapi(scanRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      {
        matches: await scanOnFloor(await readerOf(c, workspaceId), {
          code: c.req.valid("query").code,
          allowedOrigins: allowedOrigins(c.req.header("origin")),
        }),
      },
      200,
    );
  })
  .openapi(unitRoute, async (c) => {
    const { workspaceId, lotId } = c.req.valid("param");
    const traveler = await unitTraveler(await readerOf(c, workspaceId), lotId);
    const mayAdjust =
      !c.get("apiKey")?.sharedDevice &&
      (await hasWorkspacePermission(c, { stock: ["adjust"] }));
    return c.json(
      {
        ...traveler,
        ...(await unitStock(workspaceId, lotId, mayAdjust)),
      },
      200,
    );
  })
  .openapi(operationRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    const [reader, report, update, documents] = await Promise.all([
      readerOf(c, workspaceId),
      hasWorkspacePermission(c, { work_order: ["report"] }),
      mayUpdate(c),
      documentReader(c, workspaceId),
    ]);
    return c.json(
      await floorOperation(reader, operationId, { report, update }, documents),
      200,
    );
  })
  .openapi(modelsRoute, async (c) => {
    const { workspaceId, operationId } = c.req.valid("param");
    return c.json(
      { files: await operationModels(c, workspaceId, operationId) },
      200,
    );
  })
  .openapi(startRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { occurredAt, ...body } = c.req.valid("json");
    const at = doneAt(occurredAt);
    const hiddenProjectIds = await requestHiddenProjectIds(c);
    return c.json(
      await post(c, "start", call, (context) =>
        startOperation(context, {
          ...call,
          ...body,
          at,
          stopWithinProjects: c.get("apiKey")?.projectIds,
          hiddenProjectIds,
        }),
      ),
      200,
    );
  })
  .openapi(pauseRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { occurredAt, kind } = c.req.valid("json");
    const at = doneAt(occurredAt);
    await post(c, "pause", call, (context) =>
      pauseOperation(context, { ...call, kind, at }),
    );
    const [{ operation }, stop] = await Promise.all([
      stateOf(call.operationId),
      openStop(call.operationId, {
        userId: call.userId,
        mayExplainOthers: false,
      }),
    ]);
    return c.json(
      {
        status: operation.status,
        stopId: stop?.canExplain ? stop.id : null,
      },
      200,
    );
  })
  .openapi(stopReasonRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { occurredAt, stopId, ...reason } = c.req.valid("json");
    const at = doneAt(occurredAt);
    const mayExplainOthers = await mayUpdate(c);
    const stop = await post(c, "stop_reason", call, (context) =>
      explainStop(context, { ...call, stopId, reason, mayExplainOthers, at }),
    );
    return c.json({ stopId: stop?.id ?? null }, 200);
  })
  .openapi(orderStopsRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    return c.json(
      await orderStops(workspaceId, orderId, {
        userId: c.get("userId") as string,
        mayExplainOthers: await mayUpdate(c),
      }),
      200,
    );
  })
  .openapi(reportRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { occurredAt, lotIds = [], ...body } = c.req.valid("json");
    const at = doneAt(occurredAt);
    const ids = await post(c, "report", call, (context) =>
      reportUnits(context, { ...call, ...body, at }, lotIds),
    );
    return c.json({ ids, ...(await countersOf(call.operationId)) }, 200);
  })
  .openapi(earlierWorkRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { userId, start, end, ...body } = c.req.valid("json");
    const entered = await post(c, "earlier_work", call, (context) =>
      enterEarlierWork(context, {
        ...call,
        ...body,
        workerId: userId,
        start: new Date(start),
        end: new Date(end),
      }),
    );
    const { operation, orderStatus } = await stateOf(call.operationId);
    return c.json(
      {
        ...entered,
        status: operation.status,
        orderStatus,
        goodQuantity: roundDecimal(operation.goodQuantity),
        scrappedQuantity: roundDecimal(operation.scrappedQuantity),
      },
      200,
    );
  })
  .openapi(reverseRoute, async (c) => {
    const { quantityId, ...place } = c.req.valid("param");
    const call = callOf(c, place);
    const mayCorrectOthers = await mayUpdate(c);
    return c.json(
      await post(c, "reverse", call, (context) =>
        reverseQuantity(context, {
          ...call,
          ...c.req.valid("json"),
          quantityId,
          mayCorrectOthers,
        }),
      ),
      200,
    );
  })
  .openapi(finishRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    const { occurredAt, good, ...body } = c.req.valid("json");
    const at = doneAt(occurredAt);
    if (body.overrideReason && !(await mayUpdate(c))) {
      throw new HTTPException(403, {
        message: "Finishing without the checks needs work_order:update",
      });
    }
    const maySupervise = body.overrideReason
      ? await hasWorkspacePermission(c, { work_order: ["supervise"] })
      : false;
    await post(c, "finish", call, async (context) => {
      if (good) {
        await reportQuantity(context, {
          ...call,
          kind: "good",
          quantity: good,
          keepOpen: true,
          acknowledgedWarnings: body.acknowledgedWarnings,
          at,
        });
      }
      await finishOperation(context, { ...call, ...body, at, maySupervise });
    });
    const { operation, orderStatus } = await stateOf(call.operationId);
    const around = await shortOperations(operation.workOrderId);
    return c.json(
      {
        status: operation.status,
        orderStatus,
        next: around.after(operation.id),
      },
      200,
    );
  })
  .openapi(reopenRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    await post(c, "reopen", call, (context) =>
      reopenOperation(context, { ...call, ...c.req.valid("json") }),
    );
    const { operation } = await stateOf(call.operationId);
    return c.json({ status: operation.status }, 200);
  })
  .openapi(stepRoute, async (c) => {
    const { stepId, ...place } = c.req.valid("param");
    const call = callOf(c, place);
    const { occurredAt, ...body } = c.req.valid("json");
    const at = doneAt(occurredAt);
    return c.json(
      await post(c, "step", call, (context) =>
        answerStep(context, { ...call, ...body, stepId, at }),
      ),
      200,
    );
  })
  .openapi(endShiftRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const at = doneAt(c.req.valid("json").occurredAt);
    const userId = c.get("userId") as string;
    return c.json(
      await post(c, "end_shift", { workspaceId }, (context) =>
        endShift(context, { workspaceId, userId, at }),
      ),
      200,
    );
  })
  .openapi(machineDownRoute, async (c) => {
    const { workspaceId, workCenterId } = c.req.valid("param");
    return c.json(
      await markMachineDown({
        workspaceId,
        workCenterId,
        userId: c.get("userId") as string,
        ...c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(dispatchRoute, async (c) => {
    const call = callOf(c, c.req.valid("param"));
    await post(c, "dispatch", call, (context) =>
      dispatchOperation(context, { ...call, ...c.req.valid("json") }),
    );
    const { operation } = await stateOf(call.operationId);
    return c.json({ status: operation.status }, 200);
  });

// Rework, outside work, batches, material requests and analysis.
export default router.route("/", productionExtras);
