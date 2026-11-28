import type { Editor } from "@tiptap/core";
import { FileText, X } from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { PageCollaboration } from "@/components/page/collab/use-page-collaboration";
import PageBody from "@/components/page/page-body";
import { Button } from "@/components/ui/button";
import type { PageNoteTarget } from "@/components/whiteboard/editor/types";
import type { Page } from "@/types/page";
import { caretBlock, jumpToBlock } from "./jump-to-block";
import { editorBox } from "./note-box";

type PageNoteEditorProps = {
  note: PageNoteTarget;
  /** The canvas box the note's rect is relative to. */
  container: HTMLElement | null;
  page: Page;
  workspaceId: string;
  userId: string | undefined;
  collab: PageCollaboration;
  editable: boolean;
  storedCopyEditable: boolean;
  resolveName: (userId: string) => string;
  editorRef: RefObject<Editor | null>;
  onClose: () => void;
  /** Leaves for page mode at a block (the caret's, else the one clicked). */
  onOpenInPage: (block: number | null) => void;
};

/**
 * The page note, edited in place: the page's own live editor over the
 * note on the canvas, so every edit lands in the page itself. A click
 * outside or Escape closes it.
 */
export function PageNoteEditor({
  note,
  container,
  page,
  workspaceId,
  userId,
  collab,
  editable,
  storedCopyEditable,
  resolveName,
  editorRef,
  onClose,
  onOpenInPage,
}: PageNoteEditorProps) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const jumped = useRef(false);

  useLayoutEffect(() => {
    if (!container) return;
    const measure = () =>
      setBounds({
        width: container.clientWidth,
        height: container.clientHeight,
      });
    measure();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [container]);

  useEffect(() => {
    editorRef.current = editor;
    return () => {
      editorRef.current = null;
    };
  }, [editor, editorRef]);

  // The block that was double-clicked is where editing starts.
  useEffect(() => {
    if (!editor || jumped.current) return;
    jumped.current = true;
    if (note.block !== null) jumpToBlock(editor, note.block);
    else if (editor.isEditable) editor.commands.focus("start");
    if (!editor.isEditable) return;
    // The press that opened the note is still finishing, and the browser
    // gives the board focus for it once the editor is already up. Take
    // focus back when that press ends, so typing lands in the page.
    const refocus = () => {
      window.setTimeout(() => {
        if (editor.isDestroyed || editor.view.hasFocus()) return;
        const active = document.activeElement;
        if (active && panelRef.current?.contains(active)) return;
        editor.view.focus();
      }, 0);
    };
    window.addEventListener("pointerup", refocus, {
      capture: true,
      once: true,
    });
    const stop = window.setTimeout(
      () => window.removeEventListener("pointerup", refocus, true),
      1500,
    );
    return () => {
      window.clearTimeout(stop);
      window.removeEventListener("pointerup", refocus, true);
    };
  }, [editor, note.block]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Menus and pickers inside the editor close first.
      const target = event.target as HTMLElement | null;
      if (target?.closest("[role=menu],[role=listbox],[role=dialog]")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const box = editorBox(note.rect, bounds);
  const style: CSSProperties = {
    left: box.left,
    top: box.top,
    width: box.width,
    maxHeight: box.maxHeight,
  };
  const title = page.title.trim() || t("pages:list.untitled");

  return (
    <>
      {/* A click outside closes the editor; Escape and Close do so by keyboard. */}
      <div
        className="absolute inset-0 z-20"
        data-slot="page-note-backdrop"
        onPointerDown={onClose}
      />
      <section
        ref={panelRef}
        aria-label={t("pages:canvas.noteLabel", { title })}
        className="absolute z-30 flex flex-col overflow-hidden rounded-xl border border-border bg-background shadow-lg"
        style={style}
        data-slot="page-note-editor"
      >
        <div className="flex h-10 shrink-0 items-center gap-1 border-border/80 border-b px-2">
          <span className="min-w-0 flex-1 truncate font-medium text-sm">
            {title}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenInPage(caretBlock(editor) ?? note.block)}
          >
            <FileText aria-hidden="true" />
            {t("pages:canvas.openInPage")}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("pages:canvas.close")}
            title={t("pages:canvas.close")}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
          <PageBody
            page={page}
            workspaceId={workspaceId}
            userId={userId}
            collab={collab}
            editable={editable}
            storedCopyEditable={storedCopyEditable}
            resolveName={resolveName}
            onEditorChange={setEditor}
          />
        </div>
      </section>
    </>
  );
}
