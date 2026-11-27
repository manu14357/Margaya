import { and, desc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  userTable,
  whiteboardTable,
  workspaceTable,
} from "../database/schema";
import { buildSearchSnippet } from "../page/snippet";
import { notPrivatePageCanvas } from "../page-canvas/visibility";
import { projectFeatureEnabledCondition } from "../project/features";
import { notHiddenProject } from "../project/visibility";
import { computedScore } from "../search/sources";
import {
  headlineOf,
  parseHeadline,
  parseTextQuery,
  type SearchSnippet,
  type TextQuery,
} from "../search/text-query";

export type WhiteboardSearchResult = {
  id: string;
  type: "whiteboard";
  title: string;
  content?: string;
  snippet?: SearchSnippet;
  projectId: string;
  projectName?: string;
  projectSlug?: string;
  workspaceId: string;
  workspaceName?: string;
  userId?: string;
  userName?: string;
  createdAt: Date;
  relevanceScore: number;
};

/**
 * Boards whose title or text (`content_text`, the projection written on
 * every save, at most 100,000 characters) matches `query`. Boards are few
 * per workspace, so the vector is computed at query time rather than stored.
 * A title match scores 3 and a text match 2, plus the rank. Only live boards
 * (not archived, not in the trash) of live projects with Whiteboards on;
 * `hidden` holds the projects the caller may not read boards of: restricted
 * ones, those outside a project-limited API key, and those whose project
 * role withholds whiteboard:read.
 */
export async function searchWhiteboards({
  workspaceId,
  projectId,
  query,
  limit,
  hidden = [],
  onlyProjects,
}: {
  workspaceId: string;
  projectId?: string;
  query: string | TextQuery;
  limit: number;
  hidden?: readonly string[];
  /** When set, only boards of these projects (an AI scope, for example). */
  onlyProjects?: readonly string[];
}): Promise<WhiteboardSearchResult[]> {
  if (onlyProjects && onlyProjects.length === 0) return [];
  const text = typeof query === "string" ? parseTextQuery(query) : query;
  const { match, score } = computedScore(
    sql`${whiteboardTable.title}`,
    sql`${whiteboardTable.contentText}`,
    text,
  );
  const rows = await db
    .select({
      id: whiteboardTable.id,
      title: whiteboardTable.title,
      contentText: whiteboardTable.contentText,
      projectId: whiteboardTable.projectId,
      projectName: projectTable.name,
      projectSlug: projectTable.slug,
      workspaceId: whiteboardTable.workspaceId,
      workspaceName: workspaceTable.name,
      userId: whiteboardTable.createdById,
      userName: userTable.name,
      createdAt: whiteboardTable.createdAt,
      relevanceScore: score.as("relevanceScore"),
      headline: headlineOf(sql`${whiteboardTable.contentText}`, text).as(
        "headline",
      ),
    })
    .from(whiteboardTable)
    .innerJoin(projectTable, eq(projectTable.id, whiteboardTable.projectId))
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, whiteboardTable.workspaceId),
    )
    .leftJoin(userTable, eq(userTable.id, whiteboardTable.createdById))
    .where(
      and(
        eq(whiteboardTable.workspaceId, workspaceId),
        eq(projectTable.workspaceId, workspaceId),
        projectId ? eq(whiteboardTable.projectId, projectId) : undefined,
        onlyProjects
          ? inArray(whiteboardTable.projectId, [...onlyProjects])
          : undefined,
        isNull(projectTable.deletedAt),
        projectFeatureEnabledCondition("whiteboards"),
        notHiddenProject(projectTable.id, hidden),
        isNull(whiteboardTable.archivedAt),
        isNull(whiteboardTable.deletedAt),
        // A private page's canvas is as hidden as the page.
        notPrivatePageCanvas(),
        match,
      ) as SQL,
    )
    .orderBy(desc(score), desc(whiteboardTable.updatedAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    type: "whiteboard" as const,
    title: row.title || "Untitled",
    content: row.contentText
      ? buildSearchSnippet(row.contentText, text.raw)
      : undefined,
    snippet: row.contentText ? parseHeadline(row.headline) : undefined,
    projectId: row.projectId,
    projectName: row.projectName,
    projectSlug: row.projectSlug,
    workspaceId: row.workspaceId,
    workspaceName: row.workspaceName,
    userId: row.userId ?? undefined,
    userName: row.userName ?? undefined,
    createdAt: row.createdAt,
    relevanceScore: Number(row.relevanceScore),
  }));
}
