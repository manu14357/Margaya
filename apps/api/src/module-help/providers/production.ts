import { and, eq, isNotNull } from "drizzle-orm";
import {
  productionSettingsTable,
  workOrderQuantityTable,
  workOrderTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Production: first steps only.

registerModuleHelp({
  appKey: "production",
  steps: [
    {
      key: "project",
      done: (workspaceId) =>
        exists(
          productionSettingsTable,
          and(
            eq(productionSettingsTable.workspaceId, workspaceId),
            isNotNull(productionSettingsTable.defaultProjectId),
          ),
        ),
    },
    {
      key: "firstOrder",
      done: (workspaceId) =>
        exists(workOrderTable, eq(workOrderTable.workspaceId, workspaceId)),
    },
    {
      key: "firstReport",
      done: (workspaceId) =>
        exists(
          workOrderQuantityTable,
          eq(workOrderQuantityTable.workspaceId, workspaceId),
        ),
    },
  ],
});
