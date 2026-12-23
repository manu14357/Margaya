import { eq } from "drizzle-orm";
import {
  purchaseOrderTable,
  supplierItemTable,
  supplierTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Purchasing: first steps only.

registerModuleHelp({
  appKey: "purchasing",
  steps: [
    {
      key: "supplier",
      done: (workspaceId) =>
        exists(supplierTable, eq(supplierTable.workspaceId, workspaceId)),
    },
    {
      key: "supplierItem",
      done: (workspaceId) =>
        exists(
          supplierItemTable,
          eq(supplierItemTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstOrder",
      done: (workspaceId) =>
        exists(
          purchaseOrderTable,
          eq(purchaseOrderTable.workspaceId, workspaceId),
        ),
    },
  ],
});
