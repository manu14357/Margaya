import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { csvFile } from "./csv-file";
import { onLot, updateLot } from "./edit";
import { acceptLots, holdLots, rejectLots, releaseHold } from "./holds";
import { requireLotsApp } from "./platform";
import {
  exportLots,
  hasLots,
  LOT_NOT_FOUND,
  listLots,
  lotDetail,
} from "./queries";
import { lotReader } from "./reader";
import { lotDetailSchema, lotListSchema, lotSplitSchema } from "./response";
import {
  listLotsQuery,
  lotHoldParam,
  lotParam,
  mergeBody,
  reasonBody,
  releaseBody,
  splitBody,
  updateLotBody,
  workspaceParam,
} from "./schema";
import lotScrapRoutes from "./scraps";
import settingsRoutes from "./settings-routes";
import { mergeLots, splitLot } from "./split-merge";
import "./records";

// Lots, mounted under /api/lots (tag "Lots"). Paths: /{workspaceId}/lots….
// The settings and an item's lots are in settings-routes.ts.
//
// Every route needs the Lots app on (403 APP_DISABLED otherwise). Reading
// needs lot:read; quantities, places and documents also need stock:read.
// Holding, releasing and rejecting need lot:hold. Splitting and merging
// rename stock, so they need stock:move as well. No cost, no price.

const TAGS = ["Lots"];
const APP_OFF = "the Lots app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const guarded = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireLotsApp(),
  ] as const;
const READ = guarded({ lot: ["read"] });
const UPDATE = guarded({ lot: ["read", "update"] });
const HOLD = guarded({ lot: ["read", "hold"] });
const REARRANGE = guarded({ lot: ["read", "update"], stock: ["read", "move"] });

const refused = (permission: string) => ({
  403: errorResponse(
    `No workspace access, missing ${permission}, or ${APP_OFF}`,
  ),
  404: errorResponse(LOT_NOT_FOUND),
});
const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listLots",
  path: "/{workspaceId}/lots",
  tags: TAGS,
  summary: "List lots",
  description:
    "Batches and serial numbers, newest first (by expiry date in the expiring and expired views), with what is on hand and what of it is available. Stock on hold or rejected is on hand, not available. Needs lot:read; filters by stock also need stock:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listLotsQuery },
  responses: {
    200: jsonResponse("A page of lots", lotListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: errorResponse(`No workspace access, missing lot:read, or ${APP_OFF}`),
  },
});

const MAX_EXPORT_ROWS = 10_000;
const exportRoute = createRoute({
  method: "get",
  operationId: "exportLots",
  path: "/{workspaceId}/lots.csv",
  tags: TAGS,
  summary: "Export lots as CSV",
  description: `The filtered list as a CSV file, at most ${MAX_EXPORT_ROWS} rows; the header X-Margaya-Truncated is true when more matched. Quantities are empty without stock:read. Needs lot:read.`,
  middleware: [...READ] as const,
  request: {
    params: workspaceParam,
    query: listLotsQuery.omit({ cursor: true, limit: true }),
  },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid filter"),
    403: errorResponse(`No workspace access, missing lot:read, or ${APP_OFF}`),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getLot",
  path: "/{workspaceId}/lots/{lotId}",
  tags: TAGS,
  summary: "Get a lot",
  description:
    "One lot: where it is, its properties, every hold with who made and released it, where it came from and the recalls it is in. Needs lot:read.",
  middleware: [...READ] as const,
  request: { params: lotParam },
  responses: {
    200: jsonResponse("The lot", lotDetailSchema),
    ...refused("lot:read"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateLot",
  path: "/{workspaceId}/lots/{lotId}",
  tags: TAGS,
  summary: "Change a lot's details",
  description:
    "Its number, dates, supplier details, notes and properties. Fields left out stay; null clears one. A new expiry date needs a reason, kept in the lot's history. Needs lot:update.",
  middleware: [...UPDATE] as const,
  request: { params: lotParam, body: jsonBody(updateLotBody) },
  responses: {
    200: jsonResponse("The lot", lotDetailSchema),
    400: errorResponse("An invalid date or property, or no reason"),
    ...refused("lot:update"),
    409: errorResponse("The item has a lot with this number already"),
  },
});

const holdRoute = createRoute({
  method: "post",
  operationId: "holdLot",
  path: "/{workspaceId}/lots/{lotId}/hold",
  tags: TAGS,
  summary: "Put a lot on hold",
  description:
    "Its stock stays on hand but can't be used or shipped until every hold is released. Needs lot:hold.",
  middleware: [...HOLD] as const,
  request: { params: lotParam, body: jsonBody(reasonBody) },
  responses: {
    200: jsonResponse("The lot", lotDetailSchema),
    400: errorResponse("No reason"),
    ...refused("lot:hold"),
  },
});

const releaseRoute = createRoute({
  method: "post",
  operationId: "releaseLotHold",
  path: "/{workspaceId}/lots/{lotId}/holds/{holdId}/release",
  tags: TAGS,
  summary: "Release a hold",
  description:
    "The lot is available again once its last hold is released. The hold of an inspection is released by the inspection only. Needs lot:hold.",
  middleware: [...HOLD] as const,
  request: { params: lotHoldParam, body: jsonBody(releaseBody) },
  responses: {
    200: jsonResponse("The lot", lotDetailSchema),
    ...refused("lot:hold"),
    409: errorResponse("Released already, or an inspection decides"),
  },
});

const rejectRoute = createRoute({
  method: "post",
  operationId: "rejectLot",
  path: "/{workspaceId}/lots/{lotId}/reject",
  tags: TAGS,
  summary: "Reject a lot",
  description:
    "It can't be used or shipped until somebody accepts it again; scrap it or send it back. Needs lot:hold.",
  middleware: [...HOLD] as const,
  request: { params: lotParam, body: jsonBody(reasonBody) },
  responses: {
    200: jsonResponse("The lot", lotDetailSchema),
    400: errorResponse("No reason"),
    ...refused("lot:hold"),
  },
});

const acceptRoute = createRoute({
  method: "post",
  operationId: "acceptLot",
  path: "/{workspaceId}/lots/{lotId}/accept",
  tags: TAGS,
  summary: "Accept a rejected lot after all",
  description:
    "It is available again, or on hold while a hold is open. Needs lot:hold.",
  middleware: [...HOLD] as const,
  request: { params: lotParam, body: jsonBody(reasonBody) },
  responses: {
    200: jsonResponse("The lot", lotDetailSchema),
    400: errorResponse("No reason"),
    ...refused("lot:hold"),
  },
});

const splitRoute = createRoute({
  method: "post",
  operationId: "splitLot",
  path: "/{workspaceId}/lots/{lotId}/split",
  tags: TAGS,
  summary: "Split a lot",
  description:
    "Takes part of a batch in one place as a new lot with the same dates, properties and holds. Serial numbers are never split. Needs lot:update and stock:move.",
  middleware: [...REARRANGE] as const,
  request: { params: lotParam, body: jsonBody(splitBody) },
  responses: {
    201: jsonResponse("The new lot", lotSplitSchema),
    400: errorResponse("An invalid quantity, or a serial number"),
    ...refused("lot:update or stock:move"),
    409: errorResponse("The whole lot was asked for, or the number is taken"),
    422: preflightResponses[422],
  },
});

const mergeRoute = createRoute({
  method: "post",
  operationId: "mergeLots",
  path: "/{workspaceId}/lots/{lotId}/merge",
  tags: TAGS,
  summary: "Merge lots into this one",
  description:
    "Puts all stock of other batches of the same item into this lot, wherever it is. The earliest expiry date stays, and only the details they share; both answer 409 until acknowledged. Needs lot:update and stock:move.",
  middleware: [...REARRANGE] as const,
  request: { params: lotParam, body: jsonBody(mergeBody) },
  responses: {
    200: jsonResponse("The merged lot", lotDetailSchema),
    400: errorResponse("Another item, or a serial number"),
    ...refused("lot:update or stock:move"),
    ...preflightResponses,
  },
});

const callOf = (c: Context, lotId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  lotId,
});
const detail = async (c: Context, lotId: string) =>
  lotDetail(await lotReader(c), lotId);

const lots = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const reader = await lotReader(c);
    const page = await listLots(reader, c.req.valid("query"));
    return c.json(
      {
        ...page,
        hasAny: page.lots.length > 0 || (await hasLots(reader.workspaceId)),
      },
      200,
    );
  })
  .openapi(exportRoute, async (c) => {
    const { rows, truncated } = await exportLots(
      await lotReader(c),
      c.req.valid("query"),
      MAX_EXPORT_ROWS,
    );
    return csvFile("lots", rows, truncated);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detail(c, c.req.valid("param").lotId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    await updateLot(callOf(c, lotId), c.req.valid("json"));
    return c.json(await detail(c, lotId), 200);
  })
  .openapi(holdRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    const body = c.req.valid("json");
    const call = { ...callOf(c, lotId), idempotencyKey: body.idempotencyKey };
    await onLot(call, "lots.lot_hold", (lot, context) =>
      holdLots(context, {
        ...call,
        lotIds: [lot.id],
        source: "manual",
        reason: body.reason,
      }),
    );
    return c.json(await detail(c, lotId), 200);
  })
  .openapi(releaseRoute, async (c) => {
    const { lotId, holdId } = c.req.valid("param");
    const { note } = c.req.valid("json");
    const call = callOf(c, lotId);
    await onLot(call, "lots.hold_release", (_lot, context) =>
      releaseHold(context, { ...call, holdId, note }),
    );
    return c.json(await detail(c, lotId), 200);
  })
  .openapi(rejectRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    const body = c.req.valid("json");
    const call = { ...callOf(c, lotId), idempotencyKey: body.idempotencyKey };
    await onLot(call, "lots.lot_reject", (lot, context) =>
      rejectLots(context, { ...call, lotIds: [lot.id], reason: body.reason }),
    );
    return c.json(await detail(c, lotId), 200);
  })
  .openapi(acceptRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    const body = c.req.valid("json");
    const call = { ...callOf(c, lotId), idempotencyKey: body.idempotencyKey };
    await onLot(call, "lots.lot_accept", (lot, context) =>
      acceptLots(context, { ...call, lotIds: [lot.id], reason: body.reason }),
    );
    return c.json(await detail(c, lotId), 200);
  })
  .openapi(splitRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(
      await splitLot({
        ...callOf(c, lotId),
        ...body,
        binId: body.binId ?? null,
      }),
      201,
    );
  })
  .openapi(mergeRoute, async (c) => {
    const { lotId } = c.req.valid("param");
    await mergeLots({ ...callOf(c, lotId), ...c.req.valid("json") });
    return c.json(await detail(c, lotId), 200);
  });

export default lots.route("/", settingsRoutes).route("/", lotScrapRoutes);
