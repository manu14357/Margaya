import { type Editor, Extension, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, {
  type SuggestionKeyDownProps,
  type SuggestionOptions,
  type SuggestionProps,
} from "@tiptap/suggestion";
import { forwardRef, useImperativeHandle, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ReferenceItem, ReferenceKind } from "@/lib/pages/page-references";
import {
  ReferenceMenu,
  type ReferenceMenuHandle,
  type ReferenceSource,
  useReferenceItems,
} from "../reference-menu";

export type PageReferenceOptions = {
  /** Where members, pages and tasks come from; null turns the pickers off. */
  getSource: (() => ReferenceSource) | null;
  /** Inserts the chosen item over `range` (a new page is created first). */
  choose: ((editor: Editor, range: Range, item: ReferenceItem) => void) | null;
};

type ViewProps = SuggestionProps<ReferenceItem> & {
  kinds: readonly ReferenceKind[];
  source: ReferenceSource;
};

const SuggestionView = forwardRef<ReferenceMenuHandle, ViewProps>(
  function SuggestionView({ query, kinds, source, command }, ref) {
    const { t } = useTranslation();
    const { items, searching } = useReferenceItems(source, query, kinds);
    const menu = useRef<ReferenceMenuHandle>(null);
    useImperativeHandle(ref, () => ({
      onKeyDown: (event) => menu.current?.onKeyDown(event) ?? false,
    }));
    return (
      <div className="margaya-mention-list margaya-reference-list">
        <ReferenceMenu
          ref={menu}
          items={items}
          searching={searching}
          onSelect={(item) => command(item)}
          label={t("pages:editor.references.label")}
        />
      </div>
    );
  },
);

function suggestion(
  editor: Editor,
  options: PageReferenceOptions,
  char: string,
  kinds: readonly ReferenceKind[],
): Omit<SuggestionOptions<ReferenceItem>, "editor"> {
  return {
    char,
    pluginKey: new PluginKey(
      `margayaReference${char === "@" ? "At" : "Brackets"}`,
    ),
    // Page titles have spaces; a member search stops at one, like before.
    allowSpaces: char !== "@",
    // "[[" opens anywhere, even right after a word; "@" needs a word start.
    allowedPrefixes: char === "@" ? [" "] : null,
    items: () => [],
    allow: ({ state, range }) => {
      if (!options.getSource || !editor.isEditable) return false;
      const $from = state.doc.resolve(range.from);
      if ($from.parent.type.spec.code) return false;
      const text = state.doc.textBetween(range.from, range.to, "\n", "\0");
      // "]]" closes a [[ search.
      return !text.includes("]]");
    },
    command: ({ editor: active, range, props }) =>
      options.choose?.(active, range, props),
    render: () => {
      let component: ReactRenderer<ReferenceMenuHandle, ViewProps> | null =
        null;
      let popup: HTMLDivElement | null = null;

      const place = (clientRect?: (() => DOMRect | null) | null) => {
        if (!popup || !clientRect) return;
        const rect = clientRect();
        if (!rect) return;
        popup.style.top = `${rect.bottom + window.scrollY + 4}px`;
        popup.style.left = `${rect.left + window.scrollX}px`;
      };
      const viewProps = (props: SuggestionProps<ReferenceItem>): ViewProps => ({
        ...props,
        kinds,
        source: options.getSource?.() as ReferenceSource,
      });

      return {
        onStart: (props) => {
          component = new ReactRenderer(SuggestionView, {
            props: viewProps(props),
            editor: props.editor,
          });
          popup = document.createElement("div");
          popup.className = "margaya-mention-popup";
          popup.appendChild(component.element);
          document.body.appendChild(popup);
          place(props.clientRect);
        },
        onUpdate: (props) => {
          component?.updateProps(viewProps(props));
          place(props.clientRect);
        },
        onKeyDown: ({ event }: SuggestionKeyDownProps) => {
          if (event.key === "Escape") return false;
          return component?.ref?.onKeyDown(event) ?? false;
        },
        onExit: () => {
          popup?.remove();
          popup = null;
          component?.destroy();
          component = null;
        },
      };
    },
  };
}

/**
 * "@" (members, pages and tasks) and "[[" (pages and tasks) pickers for the
 * page editor. Both can create a page named after the search.
 */
export const PageReferenceSuggestion = Extension.create<PageReferenceOptions>({
  name: "margayaPageReferenceSuggestion",

  addOptions() {
    return { getSource: null, choose: null };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...suggestion(this.editor, this.options, "@", [
          "member",
          "page",
          "task",
        ]),
      }),
      Suggestion({
        editor: this.editor,
        ...suggestion(this.editor, this.options, "[[", ["page", "task"]),
      }),
    ];
  },
});
