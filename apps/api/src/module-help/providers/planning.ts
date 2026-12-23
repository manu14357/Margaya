import { eq } from "drizzle-orm";
import {
  itemPlanningTable,
  planningRunTable,
  planningSettingsTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Planning: first steps only. The settings count once someone saved them,
// an item once it has its own planning at a site.

registerModuleHelp({
  appKey: "planning",
  steps: [
    {
      key: "settings",
      done: (workspaceId) =>
        exists(
          planningSettingsTable,
          eq(planningSettingsTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "itemPlanning",
      done: (workspaceId) =>
        exists(
          itemPlanningTable,
          eq(itemPlanningTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstRun",
      done: (workspaceId) =>
        exists(planningRunTable, eq(planningRunTable.workspaceId, workspaceId)),
    },
  ],
});
