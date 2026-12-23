import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { getSettings } from "../maintenance/failure-modes";
import { requireWorkspaceApp } from "../maintenance/platform";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import {
  loadWorkCenter,
  WORK_CENTER_NOT_FOUND,
} from "../maintenance/work-centers";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  type z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { preflightResponses } from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { machineHistory } from "./history";
import {
  deletedSourceSchema,
  historySchema,
  sourceKeySchema,
  sourceListSchema,
  sourceSchema,
  timeDecisionSchema,
  timeListSchema,
  timeOperationsSchema,
} from "./response";
import {
  assignMachineTime,
  countOpenTime,
  dismissMachineTime,
  listMachineTime,
  operationsForTime,
  reopenMachineTime,
} from "./review";
import {
  assignBody,
  createSourceBody,
  dismissBody,
  historyQuery,
  machineParam,
  operationsQuery,
  sourceParam,
  timeParam,
  timeQuery,
  updateSourceBody,
  workspaceParam,
} from "./schema";
import {
  createSource,
  deleteSource,
  listSources,
  replaceKey,
  updateSource,
} from "./sources";
import "./subscribers";

// Mounted at /machine-signals (tag "Maintenance: machines"). What machines
// do needs machine_signal:read (also an API key area); their keys, settings
// and running time need machine_signal:manage. push.ts takes the signals
// themselves.

const TAGS = ["Maintenance: machines"];
const APP_OFF = "the Maintenance app is off";
const NO_SOURCE = "The machine is not in this workspace";
const NO_TIME = "The running time is not in this workspace";

const app = requireWorkspaceApp(MAINTENANCE_APP_KEY);
const readers: MiddlewareHandler[] = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ machine_signal: ["read"] }),
  app,
];
const managers: MiddlewareHandler[] = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ machine_signal: ["manage"] }),
  app,
];
/** Booking time on an operation is reporting on the floor, too. */
const bookers: MiddlewareHandler[] = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({
    machine_signal: ["manage"],
    work_order: ["report"],
  }),
  app,
];
const CANT_MANAGE = errorResponse(
  `Missing machine_signal:manage, or ${APP_OFF}`,
);
const CANT_BOOK = errorResponse(
  `Missing machine_signal:manage or work_order:report, or ${APP_OFF}`,
);

const json = <Schema extends z.ZodType>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listMachines",
  path: "/{workspaceId}/machines",
  tags: TAGS,
  summary: "List machines",
  description:
    "The machines that send signals, with what each does now. Needs machine_signal:read.",
  middleware: readers,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The machines", sourceListSchema),
    403: errorResponse(`Missing machine_signal:read, or ${APP_OFF}`),
  },
});

const historyRoute = createRoute({
  method: "get",
  operationId: "getMachineHistory",
  path: "/{workspaceId}/machines/{workCenterId}/history",
  tags: TAGS,
  summary: "What a machine did",
  description:
    "Running, idle, down and offline time of a work center's machine per day, with its faults. History is kept for 180 days. Needs machine_signal:read.",
  middleware: readers,
  request: { params: machineParam, query: historyQuery },
  responses: {
    200: jsonResponse("The history", historySchema),
    403: errorResponse(`Missing machine_signal:read, or ${APP_OFF}`),
    404: errorResponse(WORK_CENTER_NOT_FOUND),
  },
});

const createSourceRoute = createRoute({
  method: "post",
  operationId: "createMachineSource",
  path: "/{workspaceId}/sources",
  tags: TAGS,
  summary: "Add a machine",
  description:
    "Lets a sensor, gateway or script send the state of a work center's machine. The answer carries its key, once. Needs machine_signal:manage.",
  middleware: managers,
  request: { params: workspaceParam, body: json(createSourceBody) },
  responses: {
    200: jsonResponse("The machine and its key", sourceKeySchema),
    400: errorResponse("An invalid work center or setting"),
    403: CANT_MANAGE,
    409: errorResponse("The work center already has an active machine"),
  },
});

const updateSourceRoute = createRoute({
  method: "patch",
  operationId: "updateMachineSource",
  path: "/{workspaceId}/sources/{sourceId}",
  tags: TAGS,
  summary: "Change a machine, or turn it off or on",
  description:
    "Changes the settings sent. Turned off, its signals are refused; its history stays. Needs machine_signal:manage.",
  middleware: managers,
  request: { params: sourceParam, body: json(updateSourceBody) },
  responses: {
    200: jsonResponse("The machine", sourceSchema),
    400: errorResponse("An invalid setting"),
    403: CANT_MANAGE,
    404: errorResponse(NO_SOURCE),
    409: errorResponse("The work center already has another active machine"),
  },
});

const replaceKeyRoute = createRoute({
  method: "post",
  operationId: "replaceMachineSourceKey",
  path: "/{workspaceId}/sources/{sourceId}/key",
  tags: TAGS,
  summary: "Replace a machine's key",
  description:
    "Makes a new key and shows it once. The old key stops working at once. Needs machine_signal:manage.",
  middleware: managers,
  request: { params: sourceParam },
  responses: {
    200: jsonResponse("The machine and its new key", sourceKeySchema),
    403: CANT_MANAGE,
    404: errorResponse(NO_SOURCE),
  },
});

const deleteSourceRoute = createRoute({
  method: "delete",
  operationId: "deleteMachineSource",
  path: "/{workspaceId}/sources/{sourceId}",
  tags: TAGS,
  summary: "Delete a machine that never sent a signal",
  description:
    "One that did is turned off instead, so its history stays. Needs machine_signal:manage.",
  middleware: managers,
  request: { params: sourceParam },
  responses: {
    200: jsonResponse("The deleted machine", deletedSourceSchema),
    403: CANT_MANAGE,
    404: errorResponse(NO_SOURCE),
    409: errorResponse("It has sent signals; turn it off instead"),
  },
});

const listTimeRoute = createRoute({
  method: "get",
  operationId: "listMachineTime",
  path: "/{workspaceId}/time",
  tags: TAGS,
  summary: "List running time without an operation",
  description:
    "Running time that waits for a decision, or the decided ones. What waits for 30 days expires. Needs machine_signal:manage.",
  middleware: managers,
  request: { params: workspaceParam, query: timeQuery },
  responses: {
    200: jsonResponse("The running times, at most 200", timeListSchema),
    403: CANT_MANAGE,
  },
});

const timeOperationsRoute = createRoute({
  method: "get",
  operationId: "listMachineTimeOperations",
  path: "/{workspaceId}/time/{timeId}/operations",
  tags: TAGS,
  summary: "Operations a running time may belong to",
  description:
    "Operations of the work center, those worked on at that time first; a search looks at all. Needs machine_signal:manage and work_order:report.",
  middleware: bookers,
  request: { params: timeParam, query: operationsQuery },
  responses: {
    200: jsonResponse("At most 20 operations", timeOperationsSchema),
    403: CANT_BOOK,
    404: errorResponse(NO_TIME),
  },
});

const assignRoute = createRoute({
  method: "post",
  operationId: "assignMachineTime",
  path: "/{workspaceId}/time/{timeId}/assign",
  tags: TAGS,
  summary: "Give running time to an operation",
  description:
    "Records it as machine time of the operation, with its cost. Needs machine_signal:manage and work_order:report.",
  middleware: bookers,
  request: { params: timeParam, body: json(assignBody) },
  responses: {
    200: jsonResponse("The decision", timeDecisionSchema),
    403: CANT_BOOK,
    404: errorResponse(`${NO_TIME}, or you can't see the operation`),
    409: errorResponse("Someone already decided about it"),
    422: preflightResponses[422],
  },
});

const dismissRoute = createRoute({
  method: "post",
  operationId: "dismissMachineTime",
  path: "/{workspaceId}/time/{timeId}/dismiss",
  tags: TAGS,
  summary: "Drop running time with a reason",
  description:
    "For a warm-up or a test: no operation gets it. Needs machine_signal:manage.",
  middleware: managers,
  request: { params: timeParam, body: json(dismissBody) },
  responses: {
    200: jsonResponse("The decision", timeDecisionSchema),
    403: CANT_MANAGE,
    404: errorResponse(NO_TIME),
    409: errorResponse("Someone already decided about it"),
  },
});

const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenMachineTime",
  path: "/{workspaceId}/time/{timeId}/reopen",
  tags: TAGS,
  summary: "Take a decision about running time back",
  description:
    "Time that was given to an operation leaves it again, unless its order is closed. Needs machine_signal:manage and work_order:report.",
  middleware: bookers,
  request: { params: timeParam },
  responses: {
    200: jsonResponse("It waits for a decision again", timeDecisionSchema),
    403: CANT_BOOK,
    404: errorResponse(`${NO_TIME}, or you can't see its operation`),
    409: errorResponse("Nothing was decided about it"),
    422: preflightResponses[422],
  },
});

const mayManage = (c: Context) =>
  hasWorkspacePermission(c, { machine_signal: ["manage"] });

async function callOf(c: Context, workspaceId: string) {
  return {
    workspaceId,
    userId: c.get("userId") as string,
    hiddenProjectIds: await requestHiddenProjectIds(c),
  };
}

const router = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const manage = await mayManage(c);
    const [items, openTime, { requestProjectId }] = await Promise.all([
      listSources(workspaceId, manage),
      manage ? countOpenTime(workspaceId) : 0,
      getSettings(workspaceId),
    ]);
    return c.json(
      { items, openTime, requestsPossible: requestProjectId !== null },
      200,
    );
  })
  .openapi(historyRoute, async (c) => {
    const { workspaceId, workCenterId } = c.req.valid("param");
    const workCenter = await loadWorkCenter(workCenterId);
    if (workCenter?.workspaceId !== workspaceId) {
      throw new HTTPException(404, { message: WORK_CENTER_NOT_FOUND });
    }
    return c.json(
      await machineHistory(workCenter, {
        days: c.req.valid("query").days,
        manage: await mayManage(c),
      }),
      200,
    );
  })
  .openapi(createSourceRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createSource(workspaceId, c.get("userId"), c.req.valid("json")),
      200,
    );
  })
  .openapi(updateSourceRoute, async (c) =>
    c.json(
      await updateSource(
        { ...c.req.valid("param"), userId: c.get("userId") },
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(replaceKeyRoute, async (c) =>
    c.json(
      await replaceKey({ ...c.req.valid("param"), userId: c.get("userId") }),
      200,
    ),
  )
  .openapi(deleteSourceRoute, async (c) =>
    c.json(
      await deleteSource({ ...c.req.valid("param"), userId: c.get("userId") }),
      200,
    ),
  )
  .openapi(listTimeRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await listMachineTime(await callOf(c, workspaceId), c.req.valid("query")),
      200,
    );
  })
  .openapi(timeOperationsRoute, async (c) => {
    const { workspaceId, timeId } = c.req.valid("param");
    return c.json(
      await operationsForTime(
        await callOf(c, workspaceId),
        timeId,
        c.req.valid("query").q,
      ),
      200,
    );
  })
  .openapi(assignRoute, async (c) => {
    const { workspaceId, timeId } = c.req.valid("param");
    await assignMachineTime(
      await callOf(c, workspaceId),
      timeId,
      c.req.valid("json").operationId,
    );
    return c.json({ id: timeId, status: "assigned" as const }, 200);
  })
  .openapi(dismissRoute, async (c) => {
    const { workspaceId, timeId } = c.req.valid("param");
    await dismissMachineTime(
      { workspaceId, userId: c.get("userId") },
      timeId,
      c.req.valid("json").reason,
    );
    return c.json({ id: timeId, status: "dismissed" as const }, 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { workspaceId, timeId } = c.req.valid("param");
    await reopenMachineTime(await callOf(c, workspaceId), timeId);
    return c.json({ id: timeId, status: "open" as const }, 200);
  });

export default router;
