import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPageEditorExtensions } from "@/components/page/page-editor/page-editor-extensions";
import BlockHandle from "./block-handle";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

// jsdom has no layout; the editor scrolls the cursor into view after a change.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

function Harness({
  openMenuRef,
  onEditor,
  onComment,
}: {
  openMenuRef: { current: () => boolean };
  onEditor: (editor: Editor) => void;
  onComment?: (pos: number) => void;
}) {
  const shellRef = useRef<HTMLElement | null>(null);
  const editor = useEditor({
    extensions: createPageEditorExtensions({
      placeholder: "",
      workspaceId: "w1",
      projectId: "p1",
      getMembers: () => [],
      getHighlighter: () => null,
      toShikiLanguage: (language) => language,
    }),
    content: "<p>First</p><p>Second</p>",
  });
  useEffect(() => {
    if (editor) onEditor(editor);
  }, [editor, onEditor]);
  return (
    <section ref={shellRef}>
      <BlockHandle
        editor={editor}
        shellRef={shellRef}
        editable
        openMenuRef={openMenuRef}
        onComment={onComment}
      />
      <EditorContent editor={editor} />
      <textarea aria-label="composer" />
    </section>
  );
}

async function openBlockMenu(onComment?: (pos: number) => void) {
  const openMenuRef = { current: () => false };
  let editor: Editor | null = null;
  render(
    <Harness
      openMenuRef={openMenuRef}
      onComment={onComment}
      onEditor={(value) => {
        editor = value;
      }}
    />,
  );
  await waitFor(() => expect(editor).not.toBeNull());
  act(() => {
    editor?.commands.setTextSelection(2);
    openMenuRef.current();
  });
  await screen.findByRole("menu", { name: "tasks:detail.editor.block.menu" });
  return () => editor as unknown as Editor;
}

describe("BlockHandle menu", () => {
  it("keeps the menu open while a submenu opens, so Turn into works", async () => {
    const current = await openBlockMenu();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "pages:editor.block.turnInto" }),
    );
    const submenu = await screen.findByRole("menu", {
      name: "pages:editor.block.turnInto",
    });
    // The submenu opening used to close the whole menu a moment later.
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(submenu.isConnected).toBe(true);
    expect(
      screen.getByRole("menu", { name: "tasks:detail.editor.block.menu" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("menuitemradio", {
        name: "pages:editor.slash.commands.heading-2",
      }),
    );
    await waitFor(() =>
      expect(current().state.doc.firstChild?.type.name).toBe("heading"),
    );
  });

  it("leaves focus in the comment box that Comment on block opens", async () => {
    // Like the page's composer: it takes focus a frame after it opens.
    const onComment = vi.fn(() => {
      requestAnimationFrame(() =>
        screen.getByRole("textbox", { name: "composer" }).focus(),
      );
    });
    await openBlockMenu(onComment);
    fireEvent.click(
      screen.getByRole("menuitem", {
        name: "common:commentThreads.commentOnBlock",
      }),
    );
    expect(onComment).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "composer" }),
    );
  });
});
