import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import type { AppRecordSummary } from "../app-record/registry";
import { registerAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  gaugeTable,
  qualityIssueTable,
  registerItemTable,
  taskTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { gaugeExport, issueExport } from "./exports";
import { RECORD_TYPE } from "./platform";

// The Quality app's record types for the shared services (task links,
// history, search, scan lookup). An NCR's title is its task's title and a
// gauge's is its asset's name, so both read through a join rather than the
// single-table helper. Every query is scoped by workspace.
//
// Visibility: an NCR carries its task's project, so the platform hides it
// from anyone who can't see that project. A gauge is a workspace-level
// register item (its projectIds only narrow task pickers), so it has none.

const SEARCH_MAX = 50;

type IssueRow = {
  id: string;
  number: string;
  title: string;
  projectId: string;
  closedAt: Date | null;
  createdAt: Date;
};

function issueSummary(row: IssueRow): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.closedAt ? "closed" : "open",
    path: `quality/issues/${row.id}`,
    archived: row.closedAt !== null,
    createdAt: row.createdAt,
    projectId: row.projectId,
  };
}

function selectIssues(where: SQL | undefined) {
  return db
    .select({
      id: qualityIssueTable.id,
      number: qualityIssueTable.number,
      title: taskTable.title,
      // The task's project, which decides who may see the NCR.
      projectId: taskTable.projectId,
      closedAt: qualityIssueTable.closedAt,
      createdAt: qualityIssueTable.createdAt,
    })
    .from(qualityIssueTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(where);
}

type GaugeRow = {
  id: string;
  number: string;
  title: string;
  status: string;
  createdAt: Date;
};

function gaugeSummary(row: GaugeRow): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    path: `quality/gauges/${row.id}`,
    archived: row.status === "retired",
    createdAt: row.createdAt,
  };
}

function selectGauges(where: SQL | undefined) {
  return db
    .select({
      id: gaugeTable.registerItemId,
      number: gaugeTable.number,
      title: registerItemTable.name,
      status: registerItemTable.status,
      createdAt: gaugeTable.createdAt,
    })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .where(where);
}

const clampLimit = (limit: number) => Math.min(Math.max(limit, 1), SEARCH_MAX);

registerAppRecordType({
  type: RECORD_TYPE.issue,
  appKey: "quality",
  permissions: {
    read: { quality_issue: ["read"] },
    update: { quality_issue: ["update"] },
  },
  exportList: issueExport,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectIssues(
      and(
        eq(qualityIssueTable.workspaceId, workspaceId),
        inArray(qualityIssueTable.id, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, issueSummary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectIssues(
      and(
        eq(qualityIssueTable.workspaceId, workspaceId),
        sql`lower(${qualityIssueTable.number}) = lower(${code})`,
      ),
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectIssues(
      and(
        eq(qualityIssueTable.workspaceId, workspaceId),
        or(
          ilike(qualityIssueTable.number, pattern),
          ilike(taskTable.title, pattern),
        ),
      ),
    )
      .orderBy(
        desc(sql`lower(${qualityIssueTable.number}) = lower(${text})`),
        desc(qualityIssueTable.createdAt),
      )
      .limit(clampLimit(limit));
    return rows.map(issueSummary);
  },
});

registerAppRecordType({
  type: RECORD_TYPE.gauge,
  appKey: "quality",
  permissions: {
    read: { gauge: ["read"] },
    update: { gauge: ["update"] },
  },
  exportList: gaugeExport,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectGauges(
      and(
        eq(gaugeTable.workspaceId, workspaceId),
        inArray(gaugeTable.registerItemId, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, gaugeSummary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectGauges(
      and(
        eq(gaugeTable.workspaceId, workspaceId),
        or(
          sql`lower(${gaugeTable.number}) = lower(${code})`,
          sql`lower(${registerItemTable.code}) = lower(${code})`,
        ),
      ),
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectGauges(
      and(
        eq(gaugeTable.workspaceId, workspaceId),
        or(
          ilike(gaugeTable.number, pattern),
          ilike(registerItemTable.name, pattern),
          ilike(registerItemTable.code, pattern),
        ),
      ),
    )
      .orderBy(
        desc(sql`lower(${gaugeTable.number}) = lower(${text})`),
        desc(gaugeTable.createdAt),
      )
      .limit(clampLimit(limit));
    return rows.map(gaugeSummary);
  },
});
