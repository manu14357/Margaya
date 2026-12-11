import { and, eq, inArray } from "drizzle-orm";
import { itemTable, lotTable } from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Lots: first steps only.

registerModuleHelp({
  appKey: "lots",
  steps: [
    {
      key: "trackedItem",
      done: (workspaceId) =>
        exists(
          itemTable,
          and(
            eq(itemTable.workspaceId, workspaceId),
            inArray(itemTable.tracking, ["batch", "serial"]),
          ),
        ),
    },
    {
      key: "firstLot",
      done: (workspaceId) =>
        exists(lotTable, eq(lotTable.workspaceId, workspaceId)),
    },
  ],
});
