import { apiRouter, type BaseVariables, errorResponse } from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireCustomers } from "./platform";

// What every customer route shares: membership, a permission, then the gate
// that is open while Sales or Service is on.

export const TAGS = ["Customers"];

export type Variables = BaseVariables & { workspaceId: string };
export const customerRouter = () => apiRouter<Variables>();

export const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireCustomers(),
];
export const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
export const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or both Sales and Service are off in this workspace`,
  );
export const invalid = errorResponse("An invalid field");
