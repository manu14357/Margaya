import { and, asc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import db from "../database";
import { pageTable, whiteboardTable } from "../database/schema";
import { managerVisibleCanvas } from "../page-canvas/visibility";
import {
  type BoardElement,
  type BoardSettings,
  extractBoardText,
  renderToSvg,
  serializeBoard,
  sortByOrder,
  type TaskCardData,
  taskIdsOf,
} from "../whiteboard/board";
import { storedBoardContent } from "../whiteboard/content";
import { loadTaskCards } from "../whiteboard/task-cards";

// Whiteboards in the workspace archive: per board, a `.margaya-board` file
// (the same file "Export" saves, which "Import" reads back), an SVG picture
// and a Markdown outline of its text. Boards are read one at a time, since
// one can hold up to 20,000 elements. Images are not embedded: the picture
// shows placeholders for them, as the board preview does.

const BOARD_ID_BATCH = 200;

export type ExportedWhiteboard = {
  id: string;
  projectId: string;
  title: string;
  icon: string | null;
  isLocked: boolean;
  archivedAt: Date | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
  elementCount: number;
  elements: BoardElement[];
  settings: BoardSettings;
  taskCards: Record<string, TaskCardData>;
};

/**
 * The project's boards that are not in the trash (archived ones included,
 * as with pages), oldest id first, each with its stored content and the
 * live data of its task cards. Canvases of private pages are left out with
 * their pages (countPrivateCanvases), and so are those of trashed pages.
 */
export async function* exportProjectWhiteboards(
  workspaceId: string,
  projectId: string,
): AsyncGenerator<ExportedWhiteboard> {
  let after: string | null = null;
  for (;;) {
    const ids: { id: string }[] = await db
      .select({ id: whiteboardTable.id })
      .from(whiteboardTable)
      .where(
        and(
          eq(whiteboardTable.workspaceId, workspaceId),
          eq(whiteboardTable.projectId, projectId),
          isNull(whiteboardTable.deletedAt),
          managerVisibleCanvas(),
          after ? gt(whiteboardTable.id, after) : undefined,
        ),
      )
      .orderBy(asc(whiteboardTable.id))
      .limit(BOARD_ID_BATCH);
    for (const { id } of ids) {
      const [row] = await db
        .select({
          id: whiteboardTable.id,
          projectId: whiteboardTable.projectId,
          title: whiteboardTable.title,
          icon: whiteboardTable.icon,
          isLocked: whiteboardTable.isLocked,
          archivedAt: whiteboardTable.archivedAt,
          createdById: whiteboardTable.createdById,
          updatedById: whiteboardTable.updatedById,
          createdAt: whiteboardTable.createdAt,
          updatedAt: whiteboardTable.updatedAt,
          elementCount: whiteboardTable.elementCount,
          contentYjs: whiteboardTable.contentYjs,
          contentVersion: whiteboardTable.contentVersion,
        })
        .from(whiteboardTable)
        .where(
          and(
            eq(whiteboardTable.id, id),
            isNull(whiteboardTable.deletedAt),
            managerVisibleCanvas(),
          ),
        )
        .limit(1);
      // Trashed, deleted or made private since the id was read.
      if (!row) continue;
      const { contentYjs, contentVersion: _version, ...meta } = row;
      const content = storedBoardContent({
        contentYjs,
        contentVersion: row.contentVersion,
      });
      const taskCards = await loadTaskCards(
        row.projectId,
        taskIdsOf(content.elements),
      );
      yield {
        ...meta,
        elements: content.elements,
        settings: content.settings,
        taskCards,
      };
    }
    if (ids.length < BOARD_ID_BATCH) return;
    after = ids[ids.length - 1]?.id ?? null;
  }
}

/** Private pages' canvases left out of the archive, for the manifest. */
export async function countPrivateCanvases(workspaceId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int`.mapWith(Number) })
    .from(whiteboardTable)
    .innerJoin(pageTable, eq(pageTable.canvasWhiteboardId, whiteboardTable.id))
    .where(
      and(
        eq(whiteboardTable.workspaceId, workspaceId),
        isNull(whiteboardTable.deletedAt),
        isNull(pageTable.deletedAt),
        eq(pageTable.access, "private"),
        isNotNull(pageTable.ownerId),
      ),
    );
  return row?.count ?? 0;
}

/** The board as a `.margaya-board` file, without its images. */
export function boardFile(board: ExportedWhiteboard): string {
  return `${serializeBoard(board.elements, board.settings)}\n`;
}

/** A standalone SVG picture of the board, light theme, images as placeholders. */
export function boardSvg(board: ExportedWhiteboard): string {
  return renderToSvg(board.elements, {
    background: board.settings.background,
    padding: 24,
    theme: "light",
    resolveTask: (taskId: string) => board.taskCards[taskId] ?? null,
    imageHref: () => null,
  });
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** What one element says, as a single line, or "" when it has no text. */
function elementLine(
  element: BoardElement,
  taskCards: Record<string, TaskCardData>,
): string {
  if (element.type === "task") {
    const card = taskCards[element.taskId];
    if (!card) return "";
    return oneLine(`Task ${card.key ? `${card.key} ` : ""}${card.title}`);
  }
  return oneLine(extractBoardText([element]));
}

/**
 * The board's text as Markdown: the title, then each frame (by name) with
 * the text of what it holds, then everything outside a frame. Elements are
 * listed bottom to top, as they stack.
 */
export function boardOutline(board: ExportedWhiteboard): string {
  const title = oneLine(board.title) || "Untitled";
  const ordered = sortByOrder(board.elements.filter((el) => !el.deleted));
  const frames = ordered.filter((element) => element.type === "frame");
  const frameIds = new Set(frames.map((frame) => frame.id));
  const inFrame = new Map<string, string[]>();
  const loose: string[] = [];
  for (const element of ordered) {
    if (element.type === "frame") continue;
    const line = elementLine(element, board.taskCards);
    if (!line) continue;
    if (element.frameId && frameIds.has(element.frameId)) {
      const lines = inFrame.get(element.frameId) ?? [];
      lines.push(line);
      inFrame.set(element.frameId, lines);
    } else {
      loose.push(line);
    }
  }

  const out = [`# ${title}`, ""];
  for (const frame of frames) {
    const name = frame.type === "frame" ? oneLine(frame.name) : "";
    out.push(`## ${name || "Frame"}`, "");
    for (const line of inFrame.get(frame.id) ?? []) out.push(`- ${line}`);
    out.push("");
  }
  if (loose.length > 0) {
    if (frames.length > 0) out.push("## Outside frames", "");
    for (const line of loose) out.push(`- ${line}`);
    out.push("");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

/** The board's entry in whiteboards.json: everything but its elements. */
export function boardSummary(
  board: ExportedWhiteboard,
  paths: { board: string; svg: string; outline: string },
) {
  return {
    id: board.id,
    projectId: board.projectId,
    title: board.title,
    icon: board.icon,
    isLocked: board.isLocked,
    archivedAt: board.archivedAt,
    createdById: board.createdById,
    updatedById: board.updatedById,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    elementCount: board.elements.length,
    files: paths,
  };
}
