import type { MiddlewareHandler } from "hono";
import { rowAccess } from "../item/access";
import { ITEM_NOT_FOUND, type ItemRow, loadItem } from "../item/items";
import { requireItemsApp } from "../item/platform";
import type { BaseVariables } from "../openapi";
import { errorResponse } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { requireSalesApp } from "../sales/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { workOrderAccess } from "../work-order/access";

// Middleware chains of the configurator routes: who the record belongs to
// (404 for anyone outside it, or for an order in a project they can't
// see), the permission, then the app gate.

export type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  item: ItemRow;
};

type Permission = Record<string, string[]>;

const itemRow = rowAccess("item", loadItem, ITEM_NOT_FOUND, "itemId");

export const onItem = (...permissions: Permission[]): MiddlewareHandler[] => [
  itemRow,
  ...permissions.map(requireWorkspacePermission),
  requireItemsApp(),
];

export const onWorkspace = (
  ...permissions: Permission[]
): MiddlewareHandler[] => [
  workspaceAccess.fromParam(),
  ...permissions.map(requireWorkspacePermission),
  requireItemsApp(),
];

export const onWorkOrder = (
  ...permissions: Permission[]
): MiddlewareHandler[] => [
  workOrderAccess(),
  ...permissions.map(requireWorkspacePermission),
  requireProductionApp(),
];

export const onQuote = (...permissions: Permission[]): MiddlewareHandler[] => [
  workspaceAccess.fromParam(),
  ...permissions.map(requireWorkspacePermission),
  requireSalesApp(),
];

export const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});

export const denied = (permission: string, app = "Items") =>
  errorResponse(
    `Missing ${permission}, or the ${app} app is off in this workspace`,
  );
export const itemGone = errorResponse(
  "Unknown item, or one in another workspace",
);
export const invalid = errorResponse("An invalid field");
export const conflict = errorResponse(
  "The record's state doesn't allow this now",
);
export const unprocessable = errorResponse(
  "The request can't be carried out as it is",
);
