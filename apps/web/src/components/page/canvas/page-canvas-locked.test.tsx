import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PageCanvas from "./page-canvas";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const ensure = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("@/hooks/queries/page/use-page-canvas", () => ({
  pageCanvasKey: (pageId: string) => ["page", pageId, "canvas"],
  useEnsurePageCanvas: () => ({
    mutate: ensure.mutate,
    isError: false,
    isPending: false,
  }),
}));

afterEach(() => {
  cleanup();
  ensure.mutate.mockReset();
});

type Props = ComponentProps<typeof PageCanvas>;

function renderCanvas(overrides: Partial<Props>, isLocked: boolean) {
  const props = {
    page: { id: "page-1", isLocked } as Props["page"],
    workspaceId: "w1",
    projectId: "p1",
    // A locked page offers no canvas to create: the API says canCreate false.
    canvas: { available: true, whiteboardId: null, canCreate: false },
    canvasError: false,
    onRetry: () => {},
    collab: {} as Props["collab"],
    userId: "u1",
    editable: false,
    storedCopyEditable: false,
    resolveName: () => "",
    onOpenInPage: () => {},
    ...overrides,
  } as Props;
  return render(<PageCanvas {...props} />);
}

describe("a locked page's canvas", () => {
  it("tells whoever may unlock it to unlock it, and offers the unlock", () => {
    const onUnlock = vi.fn();
    renderCanvas({ canUnlock: true, onUnlock }, true);
    expect(screen.getByText("pages:canvas.lockedCanUnlock")).toBeTruthy();
    expect(screen.queryByText("pages:canvas.noCanvasDescription")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "pages:canvas.unlock" }),
    );
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it("says the page is locked, without an unlock, to people who can't unlock", () => {
    renderCanvas({ canUnlock: false, onUnlock: () => {} }, true);
    expect(screen.getByText("pages:canvas.lockedDescription")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the general message on an unlocked page nobody may give a canvas", () => {
    renderCanvas({ canUnlock: true, onUnlock: () => {} }, false);
    expect(screen.getByText("pages:canvas.noCanvasDescription")).toBeTruthy();
    expect(ensure.mutate).not.toHaveBeenCalled();
  });
});
