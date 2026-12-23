import type { Context } from "hono";
import { requestHiddenProjectIds } from "../project/visibility";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";

/** Who reads lots, and what else they may see beside them. */
export type LotReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** stock:read; without it quantities, places and documents are left out. */
  stock: boolean;
  /** work_order:read; orders also need their project to be visible. */
  orders: boolean;
  can: (permission: Record<string, string[]>) => boolean;
};

export async function lotReader(c: Context): Promise<LotReader> {
  const [hiddenProjectIds, can] = await Promise.all([
    requestHiddenProjectIds(c),
    workspacePermissionChecker(c),
  ]);
  return {
    workspaceId: c.get("workspaceId") as string,
    hiddenProjectIds,
    stock: can({ stock: ["read"] }),
    orders: can({ work_order: ["read"] }),
    can,
  };
}
