import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { stockViewer } from "../inventory-count/access";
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
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { itemLots } from "./item-lots";
import {
  itemLotSettings,
  saveLotProperties,
  updateItemLotSettings,
} from "./item-settings";
import { requireLotsApp } from "./platform";
import { workspaceParam } from "./schema";
import { lotSettingsView, updateLotSettings } from "./settings";
import {
  itemLotSettingsSchema,
  itemLotsQuery,
  itemLotsSchema,
  itemParam,
  lotSettingsSchema,
  saveLotPropertiesBody,
  updateItemLotSettingsBody,
  updateLotSettingsBody,
} from "./settings-schema";

// Settings of lots and what forms need to name one (tag "Lots"), mounted by
// lot/index.ts. The workspace's settings need workspace:manage_settings to
// change; an item's belong to the item master and need item:update.

const TAGS = ["Lots"];
const APP_OFF = "the Lots app is off in this workspace";
type Variables = BaseVariables & { workspaceId: string };

const guarded = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireLotsApp(),
  ] as const;

/** Whoever moves, counts, issues or receives stock has to name its lots. */
async function requireLotChoice(c: Context, next: Next) {
  const can = await workspacePermissionChecker(c);
  const needs: Record<string, string[]>[] = [
    { lot: ["read"] },
    { stock: ["read"] },
    { stock: ["move"] },
    { stock: ["count"] },
    { work_order: ["read"] },
  ];
  if (!needs.some((permission) => can(permission))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  return next();
}

const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const settingsRoute = createRoute({
  method: "get",
  operationId: "getLotSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the lot settings",
  description: "Needs lot:read.",
  middleware: [...guarded({ lot: ["read"] })] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", lotSettingsSchema),
    403: errorResponse(`Missing lot:read, or ${APP_OFF}`),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateLotSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the lot settings",
  description:
    "Fields left out stay as they are. Needs workspace:manage_settings.",
  middleware: [...guarded({ workspace: ["manage_settings"] })] as const,
  request: { params: workspaceParam, body: jsonBody(updateLotSettingsBody) },
  responses: {
    200: jsonResponse("The settings", lotSettingsSchema),
    400: errorResponse("An invalid value, or an archived project"),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    404: errorResponse("No such project in this workspace"),
  },
});

const itemSettingsRoute = createRoute({
  method: "get",
  operationId: "getItemLotSettings",
  path: "/{workspaceId}/items/{itemId}/settings",
  tags: TAGS,
  summary: "Get an item's lot settings",
  description:
    "Shelf life, what happens with expired lots, where its numbers come from and the properties its lots carry. Needs item:read.",
  middleware: [...guarded({ item: ["read"] })] as const,
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The settings", itemLotSettingsSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse("No such item in this workspace"),
  },
});

const updateItemSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateItemLotSettings",
  path: "/{workspaceId}/items/{itemId}/settings",
  tags: TAGS,
  summary: "Change an item's lot settings",
  description:
    "Fields left out stay as they are. A changed shelf life counts for new lots only. Turning on own numbers starts a sequence with the item's number in front; numbering changes it, and its counter only moves up. Needs item:update.",
  middleware: [...guarded({ item: ["read", "update"] })] as const,
  request: { params: itemParam, body: jsonBody(updateItemLotSettingsBody) },
  responses: {
    200: jsonResponse("The settings", itemLotSettingsSchema),
    400: errorResponse("An invalid shelf life or number format"),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    404: errorResponse("No such item in this workspace"),
    409: errorResponse("The next number is lower than the current one"),
  },
});

const propertiesRoute = createRoute({
  method: "put",
  operationId: "saveItemLotProperties",
  path: "/{workspaceId}/items/{itemId}/properties",
  tags: TAGS,
  summary: "Save the properties an item's lots carry",
  description:
    "The whole list, in its order: properties left out are removed (409 first when lots have a value for one), new ones have no id. The type of a property lots have values for can't change (422). Needs item:update.",
  middleware: [...guarded({ item: ["read", "update"] })] as const,
  request: { params: itemParam, body: jsonBody(saveLotPropertiesBody) },
  responses: {
    200: jsonResponse("The settings", itemLotSettingsSchema),
    400: errorResponse("A label twice, or a choice without options"),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    404: errorResponse("No such item in this workspace"),
    ...preflightResponses,
  },
});

const itemLotsRoute = createRoute({
  method: "get",
  operationId: "listItemLots",
  path: "/{workspaceId}/items/{itemId}/lots",
  tags: TAGS,
  summary: "Lots to choose from",
  description:
    "The lots of one item, first expiry first, one row per lot and place it is in. Quantities are null without stock:read and while an open blind count covers the place. Needs lot:read, stock:read, stock:move, stock:count or work_order:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireLotChoice,
    requireLotsApp(),
  ] as const,
  request: { params: itemParam, query: itemLotsQuery },
  responses: {
    200: jsonResponse("The lots", itemLotsSchema),
    403: errorResponse(`Missing permission, or ${APP_OFF}`),
    404: errorResponse("No such item in this workspace"),
  },
});

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

const settingsRoutes = apiRouter<Variables>()
  .openapi(settingsRoute, async (c) =>
    c.json(
      await lotSettingsView(
        c.get("workspaceId"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const hidden = await requestHiddenProjectIds(c);
    await updateLotSettings(callerOf(c), hidden, c.req.valid("json"));
    return c.json(await lotSettingsView(c.get("workspaceId"), hidden), 200);
  })
  .openapi(itemSettingsRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    return c.json(await itemLotSettings({ ...callerOf(c), itemId }), 200);
  })
  .openapi(updateItemSettingsRoute, async (c) => {
    const ref = { ...callerOf(c), itemId: c.req.valid("param").itemId };
    await updateItemLotSettings(ref, c.req.valid("json"));
    return c.json(await itemLotSettings(ref), 200);
  })
  .openapi(propertiesRoute, async (c) => {
    const ref = { ...callerOf(c), itemId: c.req.valid("param").itemId };
    await saveLotProperties(ref, c.req.valid("json"));
    return c.json(await itemLotSettings(ref), 200);
  })
  .openapi(itemLotsRoute, async (c) =>
    c.json(
      await itemLots(
        {
          ...c.req.valid("query"),
          workspaceId: c.get("workspaceId"),
          itemId: c.req.valid("param").itemId,
        },
        await stockViewer(c),
      ),
      200,
    ),
  );

export default settingsRoutes;
