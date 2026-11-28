import type { Editor } from "@tiptap/core";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { useEffect, useRef } from "react";
import type { CommentThread } from "@/types/comment-thread";
import { type ResolvedAnchor, resolveThreadAnchor } from "./page-anchors";

// Highlights the open threads' text and blocks in a page editor, and turns
// a click on a highlight into "focus this thread". The decorations are
// recomputed from the threads' relative positions after every change, once
// the change reached the Yjs document (the frame after it), and mapped
// through the change meanwhile.

export const commentHighlightsKey = new PluginKey<HighlightState>(
  "margaya-comment-highlights",
);

type Anchored = Pick<CommentThread, "id" | "anchorKind" | "anchor">;

type HighlightState = {
  threads: readonly Anchored[];
  activeId: string | null;
  ranges: Map<string, ResolvedAnchor>;
  decorations: DecorationSet;
};

type Meta = {
  threads?: readonly Anchored[];
  activeId?: string | null;
  recompute?: boolean;
};

export const HIGHLIGHT_CLASS = "margaya-comment-anchor";
export const BLOCK_CLASS = "margaya-comment-block";
const ACTIVE_CLASS = "is-active";

function resolveAll(state: EditorState, threads: readonly Anchored[]) {
  const ranges = new Map<string, ResolvedAnchor>();
  for (const thread of threads) {
    const range = resolveThreadAnchor(state, thread);
    if (range) ranges.set(thread.id, range);
  }
  return ranges;
}

function decorate(
  state: EditorState,
  ranges: Map<string, ResolvedAnchor>,
  activeId: string | null,
) {
  const decorations: Decoration[] = [];
  for (const [id, range] of ranges) {
    const className =
      (range.block ? BLOCK_CLASS : HIGHLIGHT_CLASS) +
      (id === activeId ? ` ${ACTIVE_CLASS}` : "");
    const attrs = { class: className, "data-comment-thread": id };
    decorations.push(
      range.block
        ? Decoration.node(range.from, range.to, attrs)
        : Decoration.inline(range.from, range.to, attrs),
    );
  }
  return DecorationSet.create(state.doc, decorations);
}

function build(
  state: EditorState,
  threads: readonly Anchored[],
  activeId: string | null,
): HighlightState {
  const ranges = resolveAll(state, threads);
  return {
    threads,
    activeId,
    ranges,
    decorations: decorate(state, ranges, activeId),
  };
}

/** The thread under a document position: the shortest range wins. */
export function threadAt(
  ranges: Map<string, ResolvedAnchor>,
  pos: number,
): string | null {
  let best: { id: string; size: number } | null = null;
  for (const [id, range] of ranges) {
    if (pos < range.from || pos > range.to) continue;
    const size = range.to - range.from;
    if (!best || size < best.size) best = { id, size };
  }
  return best?.id ?? null;
}

export function createCommentHighlights(
  onActivate: (threadId: string) => void,
) {
  return new Plugin<HighlightState>({
    key: commentHighlightsKey,
    state: {
      init: (_config, state) => build(state, [], null),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(commentHighlightsKey) as Meta | undefined;
        if (meta) {
          return build(
            state,
            meta.threads ?? value.threads,
            meta.activeId === undefined ? value.activeId : meta.activeId,
          );
        }
        if (!tr.docChanged) return value;
        return {
          ...value,
          decorations: value.decorations.map(tr.mapping, tr.doc),
        };
      },
    },
    props: {
      decorations: (state) => commentHighlightsKey.getState(state)?.decorations,
      handleClick(view, pos) {
        const value = commentHighlightsKey.getState(view.state);
        if (!value || value.ranges.size === 0) return false;
        const id = threadAt(value.ranges, pos);
        if (id) onActivate(id);
        // Let the click place the caret as usual.
        return false;
      },
    },
    view() {
      let frame = 0;
      return {
        update(view: EditorView, previous: EditorState) {
          if (view.state.doc === previous.doc) return;
          const value = commentHighlightsKey.getState(view.state);
          if (!value || value.threads.length === 0) return;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            if (view.isDestroyed) return;
            view.dispatch(
              view.state.tr
                .setMeta(commentHighlightsKey, { recompute: true })
                .setMeta("addToHistory", false),
            );
          });
        },
        destroy() {
          cancelAnimationFrame(frame);
        },
      };
    },
  });
}

/**
 * Keeps an editor's highlights in step with its threads: open threads are
 * shown, plus the focused one when it is resolved.
 */
export function useCommentHighlights(
  editor: Editor | null,
  threads: readonly CommentThread[] | undefined,
  activeId: string | null,
  onActivate: (threadId: string) => void,
) {
  const onActivateRef = useRef(onActivate);
  onActivateRef.current = onActivate;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.registerPlugin(
      createCommentHighlights((id) => onActivateRef.current(id)),
    );
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(commentHighlightsKey);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const shown = (threads ?? []).filter(
      (thread) => !thread.resolvedAt || thread.id === activeId,
    );
    editor.view.dispatch(
      editor.state.tr
        .setMeta(commentHighlightsKey, { threads: shown, activeId })
        .setMeta("addToHistory", false),
    );
  }, [editor, threads, activeId]);
}

/** Scrolls a thread's text or block into view; false when it has none. */
export function revealThreadAnchor(editor: Editor, threadId: string): boolean {
  if (editor.isDestroyed) return false;
  const range = commentHighlightsKey
    .getState(editor.state)
    ?.ranges.get(threadId);
  if (!range) return false;
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dom = range.block
    ? editor.view.nodeDOM(range.from)
    : editor.view.domAtPos(range.from).node;
  const element =
    dom instanceof HTMLElement ? dom : (dom?.parentElement ?? null);
  element?.scrollIntoView({
    block: "center",
    behavior: reduceMotion ? "auto" : "smooth",
  });
  return Boolean(element);
}
