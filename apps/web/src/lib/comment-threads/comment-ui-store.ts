import { create } from "zustand";
import type { CommentTarget, NewThreadAnchor } from "@/types/comment-thread";

// Client-only state shared by an editor (or canvas) and its comment panel:
// the thread being started, the thread in focus, and the board waiting for
// a pin to be dropped. `panelRequest` counts asks to show the panel.

export type ThreadDraft = { target: CommentTarget; anchor?: NewThreadAnchor };

type CommentUiState = {
  draft: ThreadDraft | null;
  active: { targetId: string; threadId: string } | null;
  panelRequest: { targetId: string; at: number } | null;
  /** The whiteboard whose next click drops a comment pin. */
  placingOn: string | null;
  startDraft: (draft: ThreadDraft) => void;
  clearDraft: () => void;
  activate: (
    targetId: string,
    threadId: string | null,
    options?: { openPanel?: boolean },
  ) => void;
  setPlacing: (whiteboardId: string | null) => void;
};

export const useCommentUi = create<CommentUiState>((set) => ({
  draft: null,
  active: null,
  panelRequest: null,
  placingOn: null,
  startDraft: (draft) =>
    set({
      draft,
      placingOn: null,
      panelRequest: { targetId: draft.target.id, at: Date.now() },
    }),
  clearDraft: () => set({ draft: null }),
  activate: (targetId, threadId, options) =>
    set((state) => ({
      active: threadId ? { targetId, threadId } : null,
      panelRequest: options?.openPanel
        ? { targetId, at: Date.now() }
        : state.panelRequest,
    })),
  setPlacing: (whiteboardId) => set({ placingOn: whiteboardId }),
}));

/** The focused thread on this target, or null. */
export function useActiveThreadId(targetId: string): string | null {
  return useCommentUi((state) =>
    state.active?.targetId === targetId ? state.active.threadId : null,
  );
}
