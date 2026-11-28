import {
  applyJsonToYDoc,
  createPageExtensions,
  jsonToYDoc,
} from "@margaya/editor-schema";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import Collaboration from "@tiptap/extension-collaboration";
import { EditorContent, useEditor } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Y from "yjs";
import { SyncedPageBlock, syncedPageBlocker } from "./synced-page";

const m = vi.hoisted(() => ({
  page: {
    isLoading: false,
    data: null as Record<string, unknown> | null,
  },
  live: {
    doc: null as Y.Doc | null,
    provider: null,
    hasSynced: true,
    canWrite: false,
    closed: false,
  },
  liveEnabled: [] as boolean[],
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
vi.mock("@/hooks/queries/page/use-get-page", () => ({
  useGetPage: () => m.page,
}));
vi.mock("@/components/page/collab/use-synced-page-doc", () => ({
  useSyncedPageDoc: (_id: string, { enabled }: { enabled: boolean }) => {
    m.liveEnabled.push(enabled);
    return enabled ? m.live : { ...m.live, doc: null };
  },
}));

afterEach(() => {
  cleanup();
  m.navigate.mockReset();
  m.liveEnabled = [];
});

const source = {
  id: "src",
  projectId: "p1",
  title: "Handbook",
  logoKind: null,
  logoValue: null,
  archivedAt: null,
  capabilities: { canEdit: true },
};

function paragraph(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function Harness({
  pageId = "src",
  hostPageId = "host",
  ancestors = [] as string[],
}) {
  const editor = useEditor({
    editable: false,
    extensions: [
      ...createPageExtensions().filter(
        (extension) => extension.name !== "syncedPage",
      ),
      SyncedPageBlock.configure({
        workspaceId: "w1",
        hostPageId,
        ancestors,
        buildExtensions: (input) => [
          ...createPageExtensions(),
          Collaboration.configure({ document: input.doc, field: "default" }),
        ],
      }),
    ],
    content: {
      type: "doc",
      content: [{ type: "syncedPage", attrs: { pageId } }],
    },
  });
  return <EditorContent editor={editor} />;
}

describe("syncedPageBlocker", () => {
  it("stops a page from showing itself or a page above it", () => {
    expect(syncedPageBlocker("a", "a", [])).toBe("cycle");
    expect(syncedPageBlocker("a", "b", ["a"])).toBe("cycle");
  });

  it("stops nesting past the depth limit", () => {
    expect(syncedPageBlocker("d", "c", ["a", "b"])).toBe("depth");
    expect(syncedPageBlocker("c", "b", ["a"])).toBeNull();
    expect(syncedPageBlocker("b", "a", [])).toBeNull();
  });
});

describe("synced page block", () => {
  it("shows the source's live content and follows its edits", async () => {
    m.page = { isLoading: false, data: source };
    m.live.doc = jsonToYDoc(paragraph("First version"));
    render(<Harness />);
    await waitFor(() =>
      expect(screen.getByText("First version")).toBeInTheDocument(),
    );
    expect(
      screen.getByText("pages:editor.syncedPage.from:Handbook"),
    ).toBeInTheDocument();
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(
      "/dashboard/workspace/w1/project/p1/pages/src",
    );

    // Someone edits the source page: the block follows at once.
    const doc = m.live.doc;
    doc.getXmlFragment("default").delete(0, 1);
    applyJsonToYDoc(doc, paragraph("Second version"));
    await waitFor(() =>
      expect(screen.getByText("Second version")).toBeInTheDocument(),
    );
  });

  it("shows a placeholder, and opens no socket, for a page the reader can't open", () => {
    m.page = { isLoading: false, data: null };
    render(<Harness />);
    expect(
      screen.getByText("pages:editor.syncedPage.unavailable"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Handbook")).toBeNull();
    expect(m.liveEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it("refuses to show the page it sits in", () => {
    m.page = { isLoading: false, data: source };
    render(<Harness pageId="host" />);
    expect(
      screen.getByText("pages:editor.syncedPage.cycle"),
    ).toBeInTheDocument();
    expect(m.liveEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it("links instead of nesting too deep", () => {
    m.page = { isLoading: false, data: source };
    render(<Harness pageId="src" hostPageId="c" ancestors={["a", "b"]} />);
    expect(
      screen.getByText("pages:editor.syncedPage.tooDeep"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/dashboard/workspace/w1/project/p1/pages/src",
    );
  });
});
