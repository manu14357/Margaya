import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

/**
 * Attributes a modal dialog's focus trap sets on everything outside it.
 * When the dialog's trigger sits inside the editor (a block's own button),
 * the trap marks the editor's paragraphs too. ProseMirror reads any
 * attribute change on a node's DOM as an edit, re-parses the range and
 * redraws its node views, which re-opens the trap: the tab loops at 100%
 * CPU. These attributes never carry content, so the editor skips them.
 */
export const INERT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "aria-hidden",
  "inert",
  "data-floating-ui-inert",
  "data-base-ui-inert",
]);

export function isInertAttributeMutation(mutation: MutationRecord): boolean {
  return (
    mutation.type === "attributes" &&
    mutation.attributeName !== null &&
    INERT_ATTRIBUTES.has(mutation.attributeName)
  );
}

type RegisterMutation = (
  mutation: MutationRecord,
  added: Node[],
) => { from: number; to: number } | null;

type ObserverWithRegister = { registerMutation?: RegisterMutation };

/**
 * Wraps the view's (internal) DOM observer so inert-attribute mutations are
 * dropped before ProseMirror maps them to a document range. Returns the
 * undo, or null when this ProseMirror build has no such hook.
 */
export function filterInertMutations(view: EditorView): (() => void) | null {
  const observer = (view as unknown as { domObserver?: ObserverWithRegister })
    .domObserver;
  const original = observer?.registerMutation;
  if (!observer || typeof original !== "function") return null;
  const filtered: RegisterMutation = function (this: unknown, mutation, added) {
    if (isInertAttributeMutation(mutation)) return null;
    return original.call(this, mutation, added);
  };
  observer.registerMutation = filtered;
  return () => {
    if (observer.registerMutation === filtered)
      observer.registerMutation = original;
  };
}

export const IgnoreInertMutations = Extension.create({
  name: "ignoreInertMutations",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("margaya-ignore-inert-mutations"),
        view(view) {
          const restore = filterInertMutations(view);
          return { destroy: () => restore?.() };
        },
      }),
    ];
  },
});
