// Where a comment thread sits. Text and block anchors on pages are Yjs
// relative positions (base64 of Y.encodeRelativePosition) into the page's
// document: they follow the text through everyone's edits without writing
// to the document, so people who may comment but not edit (a locked page)
// can still anchor a thread. Board anchors name an element and keep the
// point where the pin was dropped, for when the element is gone.

export const PAGE_ANCHOR_KINDS = ["page", "text", "block"] as const;
export const WHITEBOARD_ANCHOR_KINDS = ["board", "element", "point"] as const;
export const ANCHOR_KINDS = [
  ...PAGE_ANCHOR_KINDS,
  ...WHITEBOARD_ANCHOR_KINDS,
] as const;

export type CommentAnchorKind = (typeof ANCHOR_KINDS)[number];

export type CommentThreadAnchor = {
  /** text: the start of the range; block: a position inside the block. */
  start?: string;
  /** text: the end of the range. */
  end?: string;
  /** element: the board element's id. */
  elementId?: string;
  /** element and point: the pin's board coordinates. */
  x?: number;
  y?: number;
};

export type CommentTargetType = "page" | "whiteboard";
