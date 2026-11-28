import { createPageExtensions } from "@margaya/editor-schema";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { EditorContent, useEditor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WhiteboardEmbedBlock } from "./whiteboard-embed";

const m = vi.hoisted(() => ({
  board: {
    isLoading: false,
    data: null as Record<string, unknown> | null,
  },
  navigate: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values?.title ? `${key}:${values.title}` : key,
  }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("@/hooks/queries/whiteboard/use-whiteboard-embed", () => ({
  useWhiteboardEmbed: () => m.board,
}));

afterEach(() => {
  cleanup();
  m.navigate.mockReset();
});

function Harness({ frameId = "" }: { frameId?: string }) {
  const editor = useEditor({
    editable: false,
    extensions: [
      ...createPageExtensions().filter(
        (extension) => extension.name !== "whiteboardEmbed",
      ),
      WhiteboardEmbedBlock.configure({ workspaceId: "w1" }),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "whiteboardEmbed",
          attrs: { whiteboardId: "wb1", frameId, title: "Sprint frame" },
        },
      ],
    },
  });
  return <EditorContent editor={editor} />;
}

const board = {
  id: "wb1",
  projectId: "p1",
  title: "Roadmap",
  icon: null,
  archivedAt: null,
  elementCount: 3,
  contentVersion: 7,
};

describe("whiteboard embed block", () => {
  it("previews the board at its current version and opens it", async () => {
    m.board = { isLoading: false, data: board };
    const { container } = render(<Harness />);
    const image = await waitFor(() => {
      const found = container.querySelector("img");
      expect(found).not.toBeNull();
      return found as HTMLImageElement;
    });
    expect(image.getAttribute("src")).toContain(
      "/whiteboard/wb1/preview.svg?v=7",
    );
    expect(image.getAttribute("src")).not.toContain("frame=");
    expect(screen.getByText("Roadmap")).toBeInTheDocument();
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe(
      "/dashboard/workspace/w1/project/p1/whiteboards/wb1",
    );
    link?.click();
    expect(m.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { workspaceId: "w1", projectId: "p1", whiteboardId: "wb1" },
        search: {},
      }),
    );
  });

  it("shows only the embedded frame and opens the board at it", async () => {
    m.board = { isLoading: false, data: board };
    const { container } = render(<Harness frameId="f9" />);
    const image = await waitFor(() => {
      const found = container.querySelector("img");
      expect(found).not.toBeNull();
      return found as HTMLImageElement;
    });
    expect(image.getAttribute("src")).toContain("&frame=f9");
    expect(screen.getByText(/Sprint frame/)).toBeInTheDocument();
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "/dashboard/workspace/w1/project/p1/whiteboards/wb1?element=f9",
    );
  });

  it("hides a board the viewer can't open, title included", async () => {
    m.board = { isLoading: false, data: null };
    const { container } = render(<Harness />);
    expect(
      await screen.findByText("pages:editor.whiteboardEmbed.unavailable"),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain("Sprint frame");
    expect(container.querySelector("img")).toBeNull();
  });

  it("says when the board is empty", async () => {
    m.board = { isLoading: false, data: { ...board, elementCount: 0 } };
    render(<Harness />);
    expect(
      await screen.findByText("pages:editor.whiteboardEmbed.empty"),
    ).toBeInTheDocument();
  });
});
