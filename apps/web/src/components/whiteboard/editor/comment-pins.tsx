// The pin layer reads the board controller (scene, viewport) while
// rendering. It is a mutable object whose identity never changes, so
// compiler memoisation would freeze those reads.
"use no memo";

import { type BoardElement, elementBounds, hitTest } from "@margaya/whiteboard";
import { MessageSquare } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useCommentThreads } from "@/hooks/queries/comment-thread/use-comment-threads";
import { cn } from "@/lib/cn";
import {
  useActiveThreadId,
  useCommentUi,
} from "@/lib/comment-threads/comment-ui-store";
import type { CommentThread, NewThreadAnchor } from "@/types/comment-thread";
import type { BoardController } from "./controller";
import { useController, useEditorState } from "./use-editor";
import { centreOn, toScreen } from "./viewport";

// Comment pins on the canvas (C3): one per open thread anchored to an
// element (at its top-right corner, following it) or a point. While the
// board waits for a pin, a layer over the canvas takes the next click and
// starts a thread there, on the element under it if any.

const QUOTE_LENGTH = 200;

/** Where a thread's pin sits on the board now, or null for board-level. */
export function pinPosition(
  thread: Pick<CommentThread, "anchorKind" | "anchor">,
  get: (id: string) => BoardElement | undefined,
): { x: number; y: number; detached: boolean } | null {
  const anchor = thread.anchor;
  if (!anchor) return null;
  if (thread.anchorKind === "element" && anchor.elementId) {
    const element = get(anchor.elementId);
    if (element && !element.deleted) {
      const box = elementBounds(element);
      return { x: box.x + box.width, y: box.y, detached: false };
    }
  }
  if (
    (thread.anchorKind === "element" || thread.anchorKind === "point") &&
    typeof anchor.x === "number" &&
    typeof anchor.y === "number"
  ) {
    return {
      x: anchor.x,
      y: anchor.y,
      detached: thread.anchorKind === "element",
    };
  }
  return null;
}

/** The topmost element under a board point, for a new pin. */
export function elementAtPoint(
  elements: readonly BoardElement[],
  point: { x: number; y: number },
  tolerance: number,
): BoardElement | null {
  for (let index = elements.length - 1; index >= 0; index--) {
    const element = elements[index];
    if (element && hitTest(element, point, tolerance)) return element;
  }
  return null;
}

/** The anchor for a pin dropped at a board point. */
export function pinAnchor(
  elements: readonly BoardElement[],
  point: { x: number; y: number },
  zoom: number,
): NewThreadAnchor {
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  const element = elementAtPoint(elements, point, 6 / zoom);
  if (!element) return { kind: "point", x, y };
  const text =
    "text" in element && typeof element.text === "string"
      ? element.text.replace(/\s+/g, " ").trim().slice(0, QUOTE_LENGTH)
      : "";
  return {
    kind: "element",
    elementId: element.id,
    x,
    y,
    quote: text || undefined,
  };
}

function useSceneVersion(controller: BoardController) {
  const version = useRef(0);
  return useSyncExternalStore(
    (listener) =>
      controller.scene.subscribe(() => {
        version.current++;
        listener();
      }),
    () => version.current,
    () => 0,
  );
}

export function CommentPinsLayer({ whiteboardId }: { whiteboardId: string }) {
  const { t } = useTranslation();
  const c = useController();
  const viewport = useEditorState((state) => state.viewport);
  const width = useEditorState((state) => state.width);
  const height = useEditorState((state) => state.height);
  useSceneVersion(c);
  const target = { type: "whiteboard" as const, id: whiteboardId };
  const query = useCommentThreads(target);
  const placing = useCommentUi((state) => state.placingOn === whiteboardId);
  const setPlacing = useCommentUi((state) => state.setPlacing);
  const startDraft = useCommentUi((state) => state.startDraft);
  const activate = useCommentUi((state) => state.activate);
  const activeId = useActiveThreadId(whiteboardId);

  // Esc leaves pin mode.
  useEffect(() => {
    if (!placing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPlacing(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [placing, setPlacing]);

  // A thread focused in the panel brings its pin into view.
  const threads = query.data?.threads;
  const centredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeId) centredRef.current = null;
    if (!activeId || !threads || centredRef.current === activeId) return;
    const thread = threads.find((item) => item.id === activeId);
    const at = thread ? pinPosition(thread, (id) => c.get(id)) : null;
    if (!at || width === 0) return;
    centredRef.current = activeId;
    c.setViewport(
      centreOn(at.x, at.y, c.state.viewport.zoom, { width, height }),
    );
  }, [activeId, threads, c, width, height]);

  const pins = (threads ?? []).flatMap((thread) => {
    if (thread.resolvedAt && thread.id !== activeId) return [];
    const at = pinPosition(thread, (id) => c.get(id));
    if (!at) return [];
    const screen = toScreen(viewport, at.x, at.y);
    if (
      screen.x < -40 ||
      screen.y < -40 ||
      screen.x > width + 40 ||
      screen.y > height + 40
    ) {
      return [];
    }
    return [{ thread, screen }];
  });

  return (
    <>
      {pins.map(({ thread, screen }) => {
        const author =
          thread.createdBy?.name ?? t("common:commentThreads.deletedUser");
        const count = thread.comments.length;
        return (
          <button
            key={thread.id}
            type="button"
            data-slot="comment-pin"
            aria-label={t("common:commentThreads.pinLabel", {
              name: author,
              count,
            })}
            aria-pressed={thread.id === activeId}
            onClick={() => {
              // The pin is in view already: no need to move the board.
              centredRef.current = thread.id;
              activate(whiteboardId, thread.id, { openPanel: true });
            }}
            style={{ left: screen.x, top: screen.y }}
            className={cn(
              "absolute z-10 flex h-7 min-w-7 -translate-y-full items-center justify-center gap-0.5 rounded-full rounded-bl-none border border-border bg-popover px-1.5 text-popover-foreground text-xs shadow-sm outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring motion-safe:hover:scale-105 pointer-coarse:h-11 pointer-coarse:min-w-11",
              thread.id === activeId && "border-warning ring-2 ring-warning/40",
              thread.resolvedAt && "opacity-70",
            )}
          >
            <MessageSquare className="size-3.5" aria-hidden="true" />
            {count > 1 && <span className="tabular-nums">{count}</span>}
          </button>
        );
      })}
      {placing && (
        <div
          data-slot="comment-pin-layer"
          className="absolute inset-0 z-20 cursor-crosshair"
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const point = c.toBoard(event.clientX, event.clientY);
            setPlacing(null);
            startDraft({
              target,
              anchor: pinAnchor(c.elements(), point, c.state.viewport.zoom),
            });
          }}
        />
      )}
      {placing && (
        // Above the board's own bars (which share the layer's level), so a
        // phone's zoom bar at the top doesn't hide it.
        <p
          data-slot="comment-pin-hint"
          className="pointer-events-none absolute inset-x-0 top-3 z-30 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-md border border-border bg-popover px-3 py-1.5 text-center text-popover-foreground text-xs shadow-sm"
        >
          {t("common:commentThreads.placeHint")}
        </p>
      )}
    </>
  );
}
