import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { useCommentUi } from "@/lib/comment-threads/comment-ui-store";
import { CommentPinsLayer } from "./comment-pins";
import { BoardController } from "./controller";
import { EditorContext } from "./use-editor";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

vi.mock("@/hooks/queries/comment-thread/use-comment-threads", () => ({
  useCommentThreads: () => ({ data: { threads: [] } }),
}));

const controllers: BoardController[] = [];

afterEach(() => {
  cleanup();
  act(() => useCommentUi.getState().setPlacing(null));
  for (const controller of controllers.splice(0)) controller.dispose();
});

describe("CommentPinsLayer", () => {
  it("shows the pin hint above the board's bars, not inside the capture layer", () => {
    const controller = new BoardController({
      doc: new Y.Doc(),
      awareness: null,
      readOnly: false,
      user: { id: "me", name: "Me", color: "#2563eb" },
      whiteboardId: "board-1",
      theme: "light",
      imageUrl: (id) => id,
      isPublic: false,
    });
    controllers.push(controller);
    render(
      <EditorContext.Provider value={controller}>
        <CommentPinsLayer whiteboardId="board-1" />
      </EditorContext.Provider>,
    );
    act(() => useCommentUi.getState().setPlacing("board-1"));
    const hint = screen.getByText("common:commentThreads.placeHint");
    // The capture layer shares z-20 with the zoom bar; the hint sits above.
    expect(hint).toHaveAttribute("data-slot", "comment-pin-hint");
    expect(hint.className).toContain("z-30");
    expect(hint.closest("[data-slot='comment-pin-layer']")).toBeNull();
    expect(
      document.querySelector("[data-slot='comment-pin-layer']"),
    ).toBeInTheDocument();
  });
});
