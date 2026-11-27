import db from "../../database";
import {
  type BoardElement,
  elementsOfFrame,
  type PageCardData,
  pageIdsOf,
  renderToSvg,
  sanitizeElements,
  taskIdsOf,
} from "../board";
import {
  applyBoardChange,
  currentBoardContent,
  writeServerElements,
} from "../content";
import type { WhiteboardCaller } from "../rules";
import { loadWhiteboard, type WhiteboardRecord } from "../shared";
import { loadTaskCards } from "../task-cards";
import { assertCanEdit } from "./update-whiteboard";

/** The board's elements and settings: the live room here, else stored. */
export async function getWhiteboardContent(whiteboardId: string) {
  const board = await loadWhiteboard(db, whiteboardId);
  return currentBoardContent(board);
}

/**
 * Adds or replaces elements (agents, MCP, integrations). Invalid elements
 * are skipped; the rest win over what the board holds.
 */
export async function addWhiteboardElements({
  whiteboardId,
  elements,
  caller,
}: {
  whiteboardId: string;
  elements: unknown[];
  caller: WhiteboardCaller;
}) {
  const board = await loadWhiteboard(db, whiteboardId);
  assertCanEdit(board, caller);
  const valid = sanitizeElements(elements);
  // The last copy of an id in one request wins.
  const byId = new Map(valid.map((element) => [element.id, element]));
  let written: BoardElement[] = [];
  const { contentVersion } = await applyBoardChange({
    whiteboardId,
    actorId: caller.userId,
    mutate: (doc) => {
      written = writeServerElements(doc, [...byId.values()], caller.userId);
    },
  });
  return {
    elements: written,
    skipped: elements.length - valid.length,
    contentVersion,
  };
}

export type PreviewOptions = {
  /** Show only this frame and what it holds; an unknown frame draws empty. */
  frameId?: string;
  /** Resolves the page cards on the board for this viewer (none without). */
  pageCards?: (
    workspaceId: string,
    pageIds: string[],
  ) => Promise<ReadonlyMap<string, PageCardData>>;
};

/**
 * A standalone SVG of the board (or of one frame on it), with live task
 * cards of its project and the page cards the viewer may read.
 */
export async function renderWhiteboardPreview(
  whiteboardId: string,
  options: PreviewOptions = {},
) {
  const board = await loadWhiteboard(db, whiteboardId);
  return renderBoardSvg(board, options, {});
}

/** The preview of a loaded board; shared with the public link. */
export async function renderBoardSvg(
  board: WhiteboardRecord,
  options: PreviewOptions,
  taskOptions: { publicView?: boolean },
) {
  const content = await currentBoardContent(board);
  const elements = options.frameId
    ? elementsOfFrame(content.elements, options.frameId)
    : content.elements;
  const [tasks, pages] = await Promise.all([
    loadTaskCards(board.projectId, taskIdsOf(elements), taskOptions),
    options.pageCards
      ? options.pageCards(board.workspaceId, pageIdsOf(elements))
      : new Map<string, PageCardData>(),
  ]);
  return renderToSvg(elements, {
    background: content.settings.background,
    padding: 24,
    theme: "light",
    resolveTask: (taskId: string) => tasks[taskId] ?? null,
    resolvePage: (pageId: string) => {
      const page = pages.get(pageId);
      return page ? { ...page, title: page.title || "Untitled" } : null;
    },
    // An SVG shown through <img> can't load other resources anyway.
    imageHref: () => null,
  });
}
