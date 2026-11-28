import {
  MathBlock as MathBlockNode,
  MathInline as MathInlineNode,
} from "@margaya/editor-schema";
import { type Editor, InputRule } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { NodeViewProps } from "@tiptap/react";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
} from "@tiptap/react";
import { Sigma } from "lucide-react";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { type MathRender, useMathRender } from "@/lib/katex";
import {
  nodeNear,
  onNodeEditRequest,
  requestNodeEdit,
  takePendingEdit,
} from "./edit-requests";
import "./page-content-blocks.css";

// Equation blocks and inline maths, typeset with KaTeX and edited in place:
// click (or Enter on a selected equation) opens the TeX source with a live
// preview; Enter (Ctrl+Enter in a block) or leaving the field keeps it,
// Escape puts the old source back.

function MathOutput({
  render,
  display,
}: {
  render: MathRender;
  display: boolean;
}) {
  const { t } = useTranslation();
  if (render.status === "loading") {
    return <span className="margaya-math-loading" aria-hidden="true" />;
  }
  if (render.status === "error") {
    return (
      <span className="margaya-math-error">
        {t("pages:editor.math.invalid")}
      </span>
    );
  }
  const Tag = display ? "div" : "span";
  return (
    <Tag
      className="margaya-math-output"
      // KaTeX's own markup, built with trust off (no links or HTML).
      // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX output
      dangerouslySetInnerHTML={{ __html: render.html }}
    />
  );
}

/** The draft and the open/close logic shared by both views. */
function useMathEditing({
  editor,
  node,
  getPos,
  updateAttributes,
  deleteNode,
}: NodeViewProps) {
  const latex = String(node.attrs.latex ?? "");
  const editable = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isEditable,
  });
  const [draft, setDraft] = useState<string | null>(() =>
    takePendingEdit(editor, getPos()) ? latex : null,
  );
  const latexRef = useRef(latex);
  latexRef.current = latex;

  useEffect(
    () =>
      onNodeEditRequest(editor, (pos) => {
        if (pos !== getPos()) return false;
        setDraft(latexRef.current);
        return true;
      }),
    [editor, getPos],
  );

  useEffect(() => {
    if (!editable) setDraft(null);
  }, [editable]);

  const placeCursorAfter = useCallback(
    (refocus: boolean) => {
      const pos = getPos();
      if (pos === undefined) return;
      const after = pos + node.nodeSize;
      (refocus ? editor.chain().focus() : editor.chain())
        .command(({ tr }) => {
          tr.setSelection(TextSelection.near(tr.doc.resolve(after)));
          return true;
        })
        .run();
    },
    [editor, getPos, node.nodeSize],
  );

  const draftRef = useRef(draft);
  draftRef.current = draft;

  // `refocus` is false when the field closes because focus moved elsewhere
  // (a menu, the title): taking it back would close what was just opened.
  const close = useCallback(
    (keep: boolean, refocus = true) => {
      const current = draftRef.current;
      if (current === null) return;
      // Closing unmounts the field, whose blur would close a second time.
      draftRef.current = null;
      setDraft(null);
      const next = keep ? current.trim() : latexRef.current.trim();
      if (!next) {
        // An equation left (or cancelled) empty goes away.
        deleteNode();
        if (refocus) editor.commands.focus();
        return;
      }
      if (next !== latexRef.current) updateAttributes({ latex: next });
      placeCursorAfter(refocus);
    },
    [deleteNode, editor, placeCursorAfter, updateAttributes],
  );

  const open = useCallback(() => {
    if (editable) setDraft(latexRef.current);
  }, [editable]);

  return { latex, editable, draft, setDraft, open, close };
}

function MathBlockView(props: NodeViewProps) {
  const { t } = useTranslation();
  const { latex, editable, draft, setDraft, open, close } =
    useMathEditing(props);
  const editing = draft !== null;
  const saved = useMathRender(latex, true);
  const preview = useMathRender(draft ?? "", true);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      close(true);
    }
  };

  return (
    <NodeViewWrapper
      className={cn("margaya-math-block", props.selected && "is-selected")}
      data-type="math-block"
    >
      {editing ? (
        <div className="margaya-math-editor" contentEditable={false}>
          <textarea
            className="margaya-math-source"
            value={draft}
            rows={Math.min(8, Math.max(2, draft.split("\n").length))}
            spellCheck={false}
            // biome-ignore lint/a11y/noAutofocus: opened on request
            autoFocus
            aria-label={t("pages:editor.math.source")}
            placeholder="\int_0^1 x^2 \, dx"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => close(true, false)}
          />
          <div className="margaya-math-preview" aria-live="polite">
            {draft.trim() ? <MathOutput render={preview} display /> : null}
          </div>
          <p className="margaya-math-hint">
            {t("pages:editor.math.blockHint")}
          </p>
        </div>
      ) : latex.trim() ? (
        editable ? (
          <button
            type="button"
            className="margaya-math-display"
            contentEditable={false}
            aria-label={t("pages:editor.math.edit")}
            onClick={open}
          >
            <MathOutput render={saved} display />
          </button>
        ) : (
          <div className="margaya-math-display" contentEditable={false}>
            <MathOutput render={saved} display />
          </div>
        )
      ) : editable ? (
        <button
          type="button"
          className="margaya-math-empty"
          contentEditable={false}
          onClick={open}
        >
          <Sigma className="size-4" aria-hidden="true" />
          {t("pages:editor.math.placeholder")}
        </button>
      ) : null}
    </NodeViewWrapper>
  );
}

function MathInlineView(props: NodeViewProps) {
  const { t } = useTranslation();
  const { latex, editable, draft, setDraft, open, close } =
    useMathEditing(props);
  const editing = draft !== null;
  const saved = useMathRender(latex, false);
  const preview = useMathRender(draft ?? "", false);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
    } else if (event.key === "Enter") {
      event.preventDefault();
      close(true);
    }
  };

  const output = latex.trim() ? (
    <MathOutput render={saved} display={false} />
  ) : (
    <span className="margaya-math-inline-empty">
      {t("pages:editor.math.inlinePlaceholder")}
    </span>
  );

  return (
    <NodeViewWrapper
      as="span"
      className={cn("margaya-math-inline", props.selected && "is-selected")}
      data-type="math-inline"
    >
      {editable ? (
        <button
          type="button"
          className="margaya-math-inline-chip"
          contentEditable={false}
          aria-label={t("pages:editor.math.edit")}
          onClick={open}
        >
          {output}
        </button>
      ) : (
        <span className="margaya-math-inline-chip" contentEditable={false}>
          {output}
        </span>
      )}
      {editing && (
        <span className="margaya-math-editor is-inline" contentEditable={false}>
          <input
            className="margaya-math-source"
            value={draft}
            spellCheck={false}
            // biome-ignore lint/a11y/noAutofocus: opened on request
            autoFocus
            aria-label={t("pages:editor.math.source")}
            placeholder="x^2"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => close(true, false)}
          />
          <span className="margaya-math-preview" aria-live="polite">
            {draft.trim() ? (
              <MathOutput render={preview} display={false} />
            ) : null}
          </span>
          <span className="margaya-math-hint">
            {t("pages:editor.math.inlineHint")}
          </span>
        </span>
      )}
    </NodeViewWrapper>
  );
}

const stopEditorEvents = ({ event }: { event: Event }) =>
  event.target instanceof Element &&
  event.target.closest(".margaya-math-editor") !== null;

/** Opens the editor of the empty equation of `type` nearest the cursor. */
export function editNewMath(editor: Editor, type: "mathBlock" | "mathInline") {
  const pos = nodeNear(
    editor.state.doc,
    type,
    editor.state.selection.from,
    (node) => !String(node.attrs.latex ?? "").trim(),
  );
  if (pos !== null) requestNodeEdit(editor, pos);
}

function enterOnSelectedMath(editor: Editor, type: string): boolean {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection)) return false;
  if (selection.node.type.name !== type || !editor.isEditable) return false;
  requestNodeEdit(editor, selection.from);
  return true;
}

export const MathBlock = MathBlockNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MathBlockView, {
      stopEvent: stopEditorEvents,
    });
  },

  addKeyboardShortcuts() {
    return { Enter: ({ editor }) => enterOnSelectedMath(editor, this.name) };
  },

  addInputRules() {
    // "$$ " at the start of an empty paragraph makes an equation block.
    return [
      new InputRule({
        find: /^\$\$\s$/,
        handler: ({ state, range, chain }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name !== "paragraph") return null;
          if ($from.parent.textContent.trim() !== "$$") return null;
          const start = $from.before();
          chain()
            .command(({ tr }) => {
              tr.replaceWith(
                start,
                start + $from.parent.nodeSize,
                this.type.create(),
              );
              return true;
            })
            .run();
          queueMicrotask(() => requestNodeEdit(this.editor, start));
        },
      }),
    ];
  },
});

export const MathInline = MathInlineNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MathInlineView, {
      stopEvent: stopEditorEvents,
    });
  },

  addKeyboardShortcuts() {
    return { Enter: ({ editor }) => enterOnSelectedMath(editor, this.name) };
  },

  addInputRules() {
    // $x^2$ typed in text becomes inline maths, by the markdown rules: no
    // space inside either dollar, and not after a backslash or a dollar.
    return [
      new InputRule({
        find: /(?<![\\$])\$([^\s$](?:[^$\n]*?[^\s$\\])?)\$$/,
        handler: ({ state, range, match }) => {
          const latex = match[1] ?? "";
          if (!latex) return null;
          state.tr.replaceWith(
            range.from,
            range.to,
            this.type.create({ latex }),
          );
        },
      }),
    ];
  },
});
