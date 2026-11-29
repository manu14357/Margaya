import {
  type AttachmentElement,
  type BoardElement,
  type BookmarkElement,
  isValidLink,
} from "@margaya/whiteboard";
import { findFreeSpot, occupiedBoxes } from "./board-ai";
import type { BoardController } from "./controller";
import { visibleRect } from "./viewport";

// File cards and link cards: adding them to the board, and opening them.

export type UploadedFile = { assetId: string; mimeType: string; size: number };
export type UploadFile = (file: File) => Promise<UploadedFile>;

export type LinkPreview = { title: string | null; description: string | null };
export type FetchLinkPreview = (url: string) => Promise<LinkPreview | null>;

/** Files dropped or picked at once; more are left out. */
export const MAX_FILES_AT_ONCE = 10;

const CARD_STYLE = {
  strokeColor: "#1e1e1e",
  strokeWidth: 1,
  fillColor: "transparent",
  fillStyle: "solid",
  sketch: 0,
} as const;

/**
 * The web page a link card may point at: an http(s) address, or a bare
 * domain read as https (as an address bar would). Anything else is null.
 */
export function cardLink(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const link = /^[a-z][a-z0-9+.-]*:/i.test(value)
    ? value
    : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value)
      ? `https://${value}`
      : null;
  return link && /^https?:\/\//i.test(link) && isValidLink(link) ? link : null;
}

/** The board point in the middle of the visible canvas. */
export function viewportCentre(c: BoardController): { x: number; y: number } {
  const { width, height, viewport } = c.state;
  return {
    x: width / 2 / viewport.zoom - viewport.scrollX,
    y: height / 2 / viewport.zoom - viewport.scrollY,
  };
}

type Point = { x: number; y: number };
type Size = { width: number; height: number };

/**
 * The centre for a new item of `size` that no pointer placed (a dialog, a
 * picker): the free spot nearest the middle of the view, so items added
 * one after another sit side by side rather than on top of each other and
 * of what is already there.
 */
export function freeCentre(c: BoardController, size: Size): Point {
  const spot = findFreeSpot(
    occupiedBoxes(c.scene.elements),
    size,
    viewportCentre(c),
    { step: 60, rings: 40 },
  );
  return { x: spot.x + size.width / 2, y: spot.y + size.height / 2 };
}

/** Pans (at the same zoom) to new items the view does not fully show. */
export function revealPlaced(
  c: BoardController,
  placed: readonly BoardElement[],
): void {
  const { viewport, width, height } = c.state;
  if (placed.length === 0 || width === 0) return;
  const rect = visibleRect(viewport, width, height);
  // The floating zoom bar and tool dock cover about this much of each edge.
  const edge = 64 / (viewport.zoom || 1);
  const inside = occupiedBoxes(placed).every(
    (box) =>
      box.x >= rect.x + edge &&
      box.y >= rect.y + edge &&
      box.x + box.width <= rect.x + rect.width - edge &&
      box.y + box.height <= rect.y + rect.height - edge,
  );
  if (!inside) c.zoomToElements(placed, viewport.zoom);
}

const FILE_CARD = { width: 280, height: 64, step: 76 };

/**
 * Uploads files and puts a file card for each on the board, stacked under
 * `at` (null: in free space near the middle of the view). A card shows
 * while its file uploads, and goes away if it fails.
 */
export async function insertAttachments(
  c: BoardController,
  files: readonly File[],
  at: Point | null,
  upload: UploadFile | undefined,
): Promise<number> {
  if (!c.canWrite() || files.length === 0) return 0;
  if (!upload || c.options.isPublic) {
    c.callbacks.notice?.("imagesOff");
    return 0;
  }
  const picked = files.slice(0, MAX_FILES_AT_ONCE);
  const stack = {
    width: FILE_CARD.width,
    height: FILE_CARD.height + (picked.length - 1) * FILE_CARD.step,
  };
  // A pointer drop stacks the cards down from the pointer; otherwise the
  // stack is centred on a free spot.
  const top = at
    ? { x: at.x, y: at.y - FILE_CARD.height / 2 }
    : (() => {
        const centre = freeCentre(c, stack);
        return { x: centre.x, y: centre.y - stack.height / 2 };
      })();
  const cards = picked.map(
    (file, index) =>
      c.newElement("attachment", {
        ...CARD_STYLE,
        x: top.x - FILE_CARD.width / 2,
        y: top.y + index * FILE_CARD.step,
        width: FILE_CARD.width,
        height: FILE_CARD.height,
        name: file.name.slice(0, 500) || "file",
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        assetId: null,
      }) as AttachmentElement,
  );
  // Placeholders show at once; the cards are written when their files are in.
  c.setPreview(cards, { live: false });
  const done = c.callbacks.notice?.("uploading");
  const results = await Promise.allSettled(picked.map((file) => upload(file)));
  done?.();
  c.cancelPreview();
  const uploaded: BoardElement[] = [];
  results.forEach((result, index) => {
    const card = cards[index];
    if (result.status === "fulfilled" && card) {
      uploaded.push({
        ...card,
        assetId: result.value.assetId,
        mimeType: result.value.mimeType || card.mimeType,
        size: result.value.size || card.size,
      });
    }
  });
  if (uploaded.length < picked.length) c.callbacks.notice?.("uploadFailed");
  if (uploaded.length === 0) return 0;
  c.insert(uploaded);
  c.select(uploaded.map((card) => card.id));
  if (!at) revealPlaced(c, uploaded);
  return uploaded.length;
}

/**
 * Puts a link card for `url` on the board, centred on `at` (null: in free
 * space near the middle of the view).
 */
export function insertBookmark(
  c: BoardController,
  card: { url: string; title: string; description: string },
  at: Point | null,
): BookmarkElement | null {
  if (!c.canWrite()) return null;
  const size = { width: 320, height: card.description ? 112 : 84 };
  const centre = at ?? freeCentre(c, size);
  const element = c.newElement("bookmark", {
    ...CARD_STYLE,
    x: centre.x - size.width / 2,
    y: centre.y - size.height / 2,
    width: size.width,
    height: size.height,
    url: card.url,
    title: card.title.slice(0, 500),
    description: card.description.slice(0, 1000),
  }) as BookmarkElement;
  if (!c.insert([element])) return null;
  c.select([element.id]);
  if (!at) revealPlaced(c, [element]);
  return element;
}

/**
 * Downloads a board file under its own name. The bytes are fetched and
 * saved from memory, since a cross-origin API ignores a link's file name.
 */
export async function downloadAttachment(
  url: string,
  name: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(url, { credentials: "include" });
    if (!response.ok) return false;
    const blob = await response.blob();
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = name || "file";
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    return true;
  } catch {
    return false;
  }
}
