import { and, eq, gt } from "drizzle-orm";
import {
  scheduleRunTable,
  siteCalendarTable,
  workCenterShiftTable,
  workspaceHolidayTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Scheduling: first steps only. Hours are set once a work center has a
// shift, a site has its own calendar, or a holiday is entered.

registerModuleHelp({
  appKey: "scheduling",
  steps: [
    {
      key: "hours",
      done: async (workspaceId) =>
        (await exists(
          workCenterShiftTable,
          eq(workCenterShiftTable.workspaceId, workspaceId),
        )) ||
        (await exists(
          siteCalendarTable,
          eq(siteCalendarTable.workspaceId, workspaceId),
        )) ||
        exists(
          workspaceHolidayTable,
          eq(workspaceHolidayTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstPlan",
      done: (workspaceId) =>
        // The schedule plans by itself; a run without work is no plan yet.
        exists(
          scheduleRunTable,
          and(
            eq(scheduleRunTable.workspaceId, workspaceId),
            gt(scheduleRunTable.operations, 0),
          ),
        ),
    },
  ],
});
