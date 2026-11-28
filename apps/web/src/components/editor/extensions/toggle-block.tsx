import { ToggleBlock as ToggleBlockNode } from "@margaya/editor-schema";
import { wrappingInputRule } from "@tiptap/core";
import type { NodeViewProps } from "@tiptap/react";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from "@tiptap/react";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * The toggle: a chevron that folds everything under the summary line. While
 * editing, folding is an edit (co-editors see it); a read-only viewer folds
 * it for themselves only.
 */
function ToggleView({ node, editor, updateAttributes }: NodeViewProps) {
  const { t } = useTranslation();
  const [localOpen, setLocalOpen] = useState<boolean | null>(null);
  const open = localOpen ?? node.attrs.open !== false;

  const flip = () => {
    if (editor.isEditable) {
      setLocalOpen(null);
      updateAttributes({ open: !open });
    } else {
      setLocalOpen(!open);
    }
  };

  return (
    <NodeViewWrapper
      className="margaya-toggle"
      data-type="toggle"
      data-open={String(open)}
    >
      <button
        type="button"
        contentEditable={false}
        className="margaya-toggle-button"
        aria-expanded={open}
        aria-label={
          open
            ? t("pages:editor.toggle.collapse")
            : t("pages:editor.toggle.expand")
        }
        onMouseDown={(event) => event.preventDefault()}
        onClick={flip}
      >
        <ChevronRight className="size-4" aria-hidden="true" />
      </button>
      <NodeViewContent className="margaya-toggle-content" />
    </NodeViewWrapper>
  );
}

/** The schema's toggle with the web node view and the `>> ` shortcut. */
export const ToggleBlock = ToggleBlockNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ToggleView, {
      stopEvent: ({ event }) =>
        event.target instanceof Element &&
        event.target.closest(".margaya-toggle-button") !== null,
    });
  },

  addInputRules() {
    return [
      wrappingInputRule({
        find: /^\s*>>\s$/,
        type: this.type,
        getAttributes: { open: true },
      }),
    ];
  },
});
