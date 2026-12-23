import { and, asc, eq, ilike, inArray, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { memberSkillTable, skillTable, userTable } from "../database/schema";
import { seesSkillProof, skillProofReader } from "../people/access";
import {
  MEMBER_SKILL_RECORD_TYPE,
  PEOPLE_APP_KEY,
  SKILL_RECORD_TYPE,
} from "../people/types";
import { escapeLikePattern } from "../search/like-pattern";

// Skills for the shared services (history, search, files, links), and the
// held skill, which only carries its certificate files. A certificate is
// seen by the person, their managers and skill:update; the platform asks
// canView for every file, list and link.

const selectSkills = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: skillTable.id,
      name: skillTable.name,
      active: skillTable.active,
      createdAt: skillTable.createdAt,
    })
    .from(skillTable)
    .where(and(eq(skillTable.workspaceId, workspaceId), where));

export const skillPath = (id: string) => `people/skills/${id}`;

const summary = (
  row: Awaited<ReturnType<typeof selectSkills>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: null,
  title: row.name,
  status: row.active ? "active" : "inactive",
  path: skillPath(row.id),
  archived: !row.active,
  createdAt: row.createdAt,
});

const permissions = {
  read: { skill: ["read"] },
  update: { skill: ["update"] },
};

registerAppRecordType({
  type: SKILL_RECORD_TYPE,
  appKey: PEOPLE_APP_KEY,
  icon: "badge-check",
  permissions,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectSkills(
      workspaceId,
      inArray(skillTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  search: async (workspaceId, text, limit) => {
    const rows = await selectSkills(
      workspaceId,
      ilike(skillTable.name, `%${escapeLikePattern(text)}%`),
    )
      .orderBy(asc(sql`lower(${skillTable.name})`))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
});

registerAppRecordType({
  type: MEMBER_SKILL_RECORD_TYPE,
  appKey: PEOPLE_APP_KEY,
  icon: "badge-check",
  permissions,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        id: memberSkillTable.id,
        skillId: skillTable.id,
        skill: skillTable.name,
        person: userTable.name,
        createdAt: memberSkillTable.createdAt,
      })
      .from(memberSkillTable)
      .innerJoin(skillTable, eq(skillTable.id, memberSkillTable.skillId))
      .innerJoin(userTable, eq(userTable.id, memberSkillTable.userId))
      .where(
        and(
          eq(memberSkillTable.workspaceId, workspaceId),
          inArray(memberSkillTable.id, [...ids]),
        ),
      );
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          number: null,
          title: `${row.skill}, ${row.person}`,
          status: null,
          path: skillPath(row.skillId),
          createdAt: row.createdAt,
        },
      ]),
    );
  },
  canView: async (viewer, ids) => {
    if (ids.length === 0) return new Set();
    const [reader, rows] = await Promise.all([
      skillProofReader(viewer.workspaceId, viewer.userId),
      db
        .select({ id: memberSkillTable.id, userId: memberSkillTable.userId })
        .from(memberSkillTable)
        .where(
          and(
            eq(memberSkillTable.workspaceId, viewer.workspaceId),
            inArray(memberSkillTable.id, [...ids]),
          ),
        ),
    ]);
    return new Set(
      rows
        .filter((row) => seesSkillProof(reader, row.userId))
        .map((row) => row.id),
    );
  },
});
