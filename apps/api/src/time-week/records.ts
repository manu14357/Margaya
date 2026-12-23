import { and, eq, inArray } from "drizzle-orm";
import { registerAppRecordType } from "../app-record/registry";
import db from "../database";
import { timeWeekTable, userTable } from "../database/schema";
import { PEOPLE_APP_KEY } from "../people/types";
import { TIME_WEEK_RECORD_TYPE } from "./types";

// A handed-in week for the workspace rules (a week is handed in, approved or
// sent back). Only people who sign off everyone's weeks read it here: the
// summary names the person and the Monday, never hours, notes or reasons.
// Nothing else of the platform offers it: no search, scans, links or files.

const approvers = { time_week: ["approve"] };

registerAppRecordType({
  type: TIME_WEEK_RECORD_TYPE,
  appKey: PEOPLE_APP_KEY,
  icon: "calendar-check",
  permissions: { read: approvers, update: approvers },
  listOnly: true,
  canEdit: async () => false,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        id: timeWeekTable.id,
        userId: timeWeekTable.userId,
        weekStart: timeWeekTable.weekStart,
        status: timeWeekTable.status,
        person: userTable.name,
        createdAt: timeWeekTable.createdAt,
      })
      .from(timeWeekTable)
      .innerJoin(userTable, eq(userTable.id, timeWeekTable.userId))
      .where(
        and(
          eq(timeWeekTable.workspaceId, workspaceId),
          inArray(timeWeekTable.id, [...ids]),
        ),
      );
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          number: null,
          title: `${row.person}, ${row.weekStart}`,
          status: row.status,
          path: `people?tab=weeks&userId=${encodeURIComponent(row.userId)}&from=${row.weekStart}`,
          createdAt: row.createdAt,
        },
      ]),
    );
  },
});
