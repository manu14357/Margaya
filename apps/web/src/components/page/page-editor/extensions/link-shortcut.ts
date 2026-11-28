import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { promptForLink } from "../page-editor-actions";

/**
 * Ctrl/⌘+K over selected text (or inside a link) opens the link dialog, as
 * the formatting toolbar promises. The same chord opens the command bar
 * everywhere else, so the event stops here only when the editor used it;
 * with a bare cursor it still reaches the command bar.
 */
export const LinkShortcut = Extension.create({
  name: "pageLinkShortcut",
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        key: new PluginKey("margaya-page-link-shortcut"),
        props: {
          handleKeyDown(view, event) {
            if (event.key.toLowerCase() !== "k") return false;
            if (!(event.ctrlKey || event.metaKey)) return false;
            if (event.altKey || event.shiftKey) return false;
            const { selection } = view.state;
            if (selection.empty && !editor.isActive("link")) return false;
            if (!promptForLink(editor)) return false;
            event.preventDefault();
            event.stopPropagation();
            return true;
          },
        },
      }),
    ];
  },
});
