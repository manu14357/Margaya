import { and, eq, isNotNull } from "drizzle-orm";
import {
  serviceJobTable,
  serviceSettingsTable,
  serviceUnitTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Service: first steps only.

registerModuleHelp({
  appKey: "service",
  steps: [
    {
      key: "project",
      done: (workspaceId) =>
        exists(
          serviceSettingsTable,
          and(
            eq(serviceSettingsTable.workspaceId, workspaceId),
            isNotNull(serviceSettingsTable.jobProjectId),
          ),
        ),
    },
    {
      key: "firstUnit",
      done: (workspaceId) =>
        exists(serviceUnitTable, eq(serviceUnitTable.workspaceId, workspaceId)),
    },
    {
      key: "firstJob",
      done: (workspaceId) =>
        exists(serviceJobTable, eq(serviceJobTable.workspaceId, workspaceId)),
    },
  ],
});
