import { and, eq, inArray, isNotNull, isNull, or, type SQL } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import { pageTable, projectTable } from "../database/schema";
import { createRoute, errorResponse, jsonResponse, z } from "../openapi";
import { storedDocument } from "../page/persistence";
import { projectFeatureEnabledCondition } from "../project/features";
import {
  hiddenForCurrentRequest,
  notHiddenProject,
} from "../project/visibility";
import {
  projectsCappedAgainst,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { type PageCardData, pageNoteContent } from "./board";
import { whiteboardRoute } from "./middleware";
import { whiteboardParam } from "./schema";

// Page cards on a board: a card stores only the page id, and its title, icon
// and the start of the page's text are read here, for the viewer. A card
// resolves only pages the viewer may open: in the board's workspace, not
// archived or in the trash, in a live project with Pages on that the viewer
// can see, and public or their own. Public boards resolve only published
// pages, and show their title and icon, never their text.

/** How much of the page's text a card shows. */
export const PAGE_CARD_EXCERPT_LENGTH = 240;
const MAX_CARDS = 200;

export type PageCard = PageCardData & {
  pageId: string;
  projectId: string | null;
  /** The page's public link token; public boards only. */
  publicToken?: string;
};

type Scope =
  | {
      publicView?: false;
      workspaceId: string;
      userId: string;
      /** Restricted projects the viewer may not see. */
      hidden: readonly string[];
    }
  | { publicView: true; workspaceId: string };

function excerptOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= PAGE_CARD_EXCERPT_LENGTH) return flat;
  return `${flat.slice(0, PAGE_CARD_EXCERPT_LENGTH).trimEnd()}…`;
}

/** The cards of `pageIds` the scope may see, keyed by page id. */
export async function loadPageCards(
  scope: Scope,
  pageIds: readonly string[],
  /**
   * Ids of pages shown as page notes: their content comes back too (never
   * on public boards, which show titles only).
   */
  noteIds: readonly string[] = [],
): Promise<Map<string, PageCard>> {
  const unique = [...new Set(pageIds)].slice(0, MAX_CARDS);
  const cards = new Map<string, PageCard>();
  if (unique.length === 0) return cards;
  const visibility: SQL | undefined = scope.publicView
    ? and(eq(pageTable.access, "public"), isNotNull(pageTable.publicToken))
    : and(
        or(eq(pageTable.access, "public"), eq(pageTable.ownerId, scope.userId)),
        notHiddenProject(projectTable.id, scope.hidden),
      );
  const rows = await db
    .select({
      id: pageTable.id,
      title: pageTable.title,
      logoKind: pageTable.logoKind,
      logoValue: pageTable.logoValue,
      contentText: pageTable.contentText,
      projectId: pageTable.projectId,
      publicToken: pageTable.publicToken,
    })
    .from(pageTable)
    .innerJoin(projectTable, eq(projectTable.id, pageTable.projectId))
    .where(
      and(
        inArray(pageTable.id, unique),
        eq(pageTable.workspaceId, scope.workspaceId),
        eq(projectTable.workspaceId, scope.workspaceId),
        isNull(pageTable.archivedAt),
        isNull(pageTable.deletedAt),
        isNull(projectTable.deletedAt),
        projectFeatureEnabledCondition("pages"),
        visibility,
      ),
    );
  for (const row of rows) {
    cards.set(row.id, {
      pageId: row.id,
      projectId: row.projectId,
      title: row.title,
      // Named icons are drawn by the web app; the card shows emoji only.
      icon: row.logoKind === "emoji" ? row.logoValue : null,
      excerpt: scope.publicView ? "" : excerptOf(row.contentText),
      ...(scope.publicView && row.publicToken
        ? { publicToken: row.publicToken }
        : {}),
    });
  }
  if (!scope.publicView) await addNoteContent(cards, noteIds);
  return cards;
}

/** At most this many page notes get their content per request. */
const MAX_NOTES = 20;

/**
 * The content of resolved cards that are page notes, read from each page's
 * stored document (the live room persists every few seconds).
 */
async function addNoteContent(
  cards: Map<string, PageCard>,
  noteIds: readonly string[],
) {
  const ids = [...new Set(noteIds)]
    .filter((id) => cards.has(id))
    .slice(0, MAX_NOTES);
  if (ids.length === 0) return;
  const rows = await db
    .select({
      id: pageTable.id,
      contentYjs: pageTable.contentYjs,
      contentMarkdown: pageTable.contentMarkdown,
    })
    .from(pageTable)
    .where(inArray(pageTable.id, ids));
  for (const row of rows) {
    const card = cards.get(row.id);
    if (!card) continue;
    try {
      const content = pageNoteContent(storedDocument(row));
      card.blocks = content.blocks;
      card.blockSources = content.sources;
      card.truncated = content.truncated;
    } catch (error) {
      // A document that can't be read draws its excerpt instead.
      console.error("Page note content failed:", error);
    }
  }
}

export const whiteboardPageCardsQuery = z.object({
  ids: z
    .string()
    .max(MAX_CARDS * 70)
    .openapi({
      description: `Comma-separated page ids, at most ${MAX_CARDS}.`,
      example: "p1,p2",
    }),
  notes: z
    .string()
    .max(MAX_NOTES * 70)
    .optional()
    .openapi({
      description: `Comma-separated ids, among ids, of pages shown as page notes (the page's content drawn on the board): their cards also carry the content as note blocks. At most ${MAX_NOTES}.`,
      example: "p1",
    }),
});

export function parsePageCardIds(ids: string): string[] {
  return ids
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0 && id.length <= 64)
    .slice(0, MAX_CARDS);
}

const pageNoteSpanSchema = z.object({
  text: z.string(),
  marks: z
    .array(z.enum(["bold", "italic", "underline", "strike", "code"]))
    .optional(),
  link: z.string().optional(),
});

const pageNoteBlockSchema = z
  .object({
    type: z.enum([
      "paragraph",
      "heading",
      "bulleted",
      "numbered",
      "todo",
      "quote",
      "code",
    ]),
    spans: z.array(pageNoteSpanSchema),
    level: z.number().int().optional(),
    checked: z.boolean().optional(),
    indent: z.number().int().optional(),
  })
  .openapi("WhiteboardPageNoteBlock");

const pageCardSchema = z
  .object({
    pageId: z.string(),
    projectId: z.string().nullable(),
    title: z
      .string()
      .openapi({ description: "May be empty (shown as Untitled)." }),
    icon: z
      .string()
      .nullable()
      .openapi({ description: "The page's emoji, or null." }),
    excerpt: z.string().openapi({
      description: `The start of the page's text, at most ${PAGE_CARD_EXCERPT_LENGTH} characters plus an ellipsis.`,
    }),
    blocks: z.array(pageNoteBlockSchema).optional().openapi({
      description:
        "Page notes only (ids listed in notes): the page's content as note blocks, at most 400 blocks and 20,000 characters.",
    }),
    blockSources: z.array(z.number().int()).optional().openapi({
      description:
        "Per block, the index of the page's top-level block it came from.",
    }),
    truncated: z.boolean().optional().openapi({
      description: "The page holds more than the blocks sent.",
    }),
  })
  .openapi("WhiteboardPageCard");

export const whiteboardPageCardsSchema = z
  .object({ cards: z.array(pageCardSchema) })
  .openapi("WhiteboardPageCards");

export const listWhiteboardPageCardsRoute = createRoute({
  method: "get",
  operationId: "listWhiteboardPageCards",
  path: "/{id}/page-cards",
  tags: ["Whiteboards"],
  summary: "Read whiteboard page cards",
  description:
    "Title, emoji and the start of the text of pages linked by page cards on the board. Only pages the caller may open come back: in the board's workspace, not archived or in the trash, in a project with Pages on that the caller can see, and public or the caller's own; ids of any other page are left out. Needs whiteboard:read, and page:read for any card to resolve.",
  middleware: [...whiteboardRoute("read")] as const,
  request: { params: whiteboardParam, query: whiteboardPageCardsQuery },
  responses: {
    200: jsonResponse("The resolvable cards", whiteboardPageCardsSchema),
    400: errorResponse("Invalid query"),
    403: errorResponse(
      "Missing whiteboard:read, or the Whiteboards feature is turned off for the board's project",
    ),
    404: errorResponse("Unknown whiteboard"),
  },
});

/** What the web sends back: the card without internal fields. */
export function pageCardJson(card: PageCard) {
  return {
    pageId: card.pageId,
    projectId: card.projectId,
    title: card.title,
    icon: card.icon,
    excerpt: card.excerpt,
    ...(card.blocks
      ? {
          blocks: card.blocks.map((block) => ({
            ...block,
            spans: block.spans.map((span) => ({
              ...span,
              ...(span.marks ? { marks: [...span.marks] } : {}),
            })),
          })),
          blockSources: [...(card.blockSources ?? [])],
          truncated: Boolean(card.truncated),
        }
      : {}),
  };
}

/**
 * The page card reader for the signed-in caller of `c`: null without
 * page:read, so no card resolves. Pages of projects whose project role
 * withholds page:read don't resolve either.
 */
export async function callerPageCards(c: Context) {
  const can = await workspacePermissionChecker(c);
  if (!can({ page: ["read"] })) return null;
  const userId = c.get("userId") as string;
  const capped = await projectsCappedAgainst(c, { page: ["read"] });
  return async (workspaceId: string, pageIds: string[], noteIds?: string[]) =>
    loadPageCards(
      {
        workspaceId,
        userId,
        hidden: [...(await hiddenForCurrentRequest(workspaceId)), ...capped],
      },
      pageIds,
      noteIds,
    );
}
