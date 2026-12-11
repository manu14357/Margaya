import { eq } from "drizzle-orm";
import {
  inventoryCountTable,
  inventoryLedgerTable,
  inventoryLocationTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Inventory: first steps only.

registerModuleHelp({
  appKey: "inventory",
  steps: [
    {
      key: "location",
      done: (workspaceId) =>
        exists(
          inventoryLocationTable,
          eq(inventoryLocationTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "openingStock",
      done: (workspaceId) =>
        exists(
          inventoryLedgerTable,
          eq(inventoryLedgerTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstCount",
      done: (workspaceId) =>
        exists(
          inventoryCountTable,
          eq(inventoryCountTable.workspaceId, workspaceId),
        ),
    },
  ],
});
