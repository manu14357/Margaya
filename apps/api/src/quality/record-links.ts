import { and, asc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { readableRecordTypes, recordViewer } from "../app-record/access";
import {
  type AppRecordSummary,
  appRecordTypes,
  visibleSummaries,
} from "../app-record/registry";
import db from "../database";
import { qualityIssueLinkTable } from "../database/schema";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import type { IssueRow } from "./access";

// The names of the app records an NCR links to, read the way the records'
// own apps allow: a record whose app is off, whose read permission the
// caller lacks, or that sits in a project hidden from them reads as hidden.
// Kept out of the NCR's detail, which carries no per-caller permissions.

export async function recordLinksOf(c: Context, issue: IssueRow) {
  const rows = await db
    .select({
      id: qualityIssueLinkTable.id,
      recordType: qualityIssueLinkTable.recordType,
      recordId: qualityIssueLinkTable.recordId,
    })
    .from(qualityIssueLinkTable)
    .where(
      and(
        eq(qualityIssueLinkTable.issueId, issue.id),
        eq(qualityIssueLinkTable.targetType, "record"),
      ),
    )
    .orderBy(asc(qualityIssueLinkTable.createdAt));
  if (rows.length === 0) return { links: [] };

  const readable = await readableRecordTypes(
    c,
    issue.workspaceId,
    await enabledWorkspaceApps(issue.workspaceId),
    appRecordTypes(),
  );
  const byType = new Map(readable.map((type) => [type.type, type]));
  const idsByType = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.recordType || !row.recordId || !byType.has(row.recordType)) {
      continue;
    }
    const ids = idsByType.get(row.recordType) ?? [];
    ids.push(row.recordId);
    idsByType.set(row.recordType, ids);
  }
  const viewer = await recordViewer(c.get("userId"), issue.workspaceId);
  const found = new Map<string, AppRecordSummary>();
  for (const [type, ids] of idsByType) {
    const definition = byType.get(type);
    if (!definition) continue;
    const visible = await visibleSummaries(
      definition,
      viewer,
      (await definition.load(issue.workspaceId, ids)).values(),
    );
    for (const summary of visible) found.set(`${type}:${summary.id}`, summary);
  }

  return {
    links: rows.map((row) => {
      const summary = found.get(`${row.recordType}:${row.recordId}`);
      return {
        linkId: row.id,
        recordType: row.recordType ?? "",
        recordId: row.recordId ?? "",
        hidden: !summary,
        number: summary?.number ?? null,
        title: summary?.title ?? null,
        status: summary?.status ?? null,
        path: summary?.path ?? null,
        archived: Boolean(summary?.archived),
      };
    }),
  };
}
