import { and, asc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  departmentTable,
  memberProfileTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { isPersonSql } from "./members";
import { PEOPLE_APP_KEY, PERSON_RECORD_TYPE } from "./types";

// People for the shared services: search, history, favourites and links.
// Only what everyone with people:read sees (access.ts): an employee number
// finds nobody here. Files, tags, comments and shared fields are off: they
// would be open to everyone who reads people.

const selectPeople = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: userTable.id,
      name: userTable.name,
      title: memberProfileTable.title,
      department: departmentTable.name,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .leftJoin(
      memberProfileTable,
      and(
        eq(memberProfileTable.workspaceId, workspaceUserTable.workspaceId),
        eq(memberProfileTable.userId, workspaceUserTable.userId),
      ),
    )
    .leftJoin(
      departmentTable,
      eq(departmentTable.id, memberProfileTable.departmentId),
    )
    .where(
      and(eq(workspaceUserTable.workspaceId, workspaceId), isPersonSql, where),
    );

const summary = (
  row: Awaited<ReturnType<typeof selectPeople>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: null,
  title: [row.name, row.title ?? row.department].filter(Boolean).join(", "),
  status: null,
  path: `people/person/${row.id}`,
});

registerAppRecordType({
  type: PERSON_RECORD_TYPE,
  appKey: PEOPLE_APP_KEY,
  icon: "user",
  permissions: { read: { people: ["read"] }, update: { people: ["update"] } },
  canEdit: async () => false,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectPeople(
      workspaceId,
      inArray(userTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectPeople(
      workspaceId,
      or(
        ilike(userTable.name, pattern),
        ilike(memberProfileTable.title, pattern),
        ilike(departmentTable.name, pattern),
      ),
    )
      .orderBy(asc(sql`lower(${userTable.name})`))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
});
