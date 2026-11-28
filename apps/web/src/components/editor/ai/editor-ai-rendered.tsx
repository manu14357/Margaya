import type { Editor } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import { useDeferredValue, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { parseSuggestion } from "./editor-ai-apply";

// Elements a suggestion never loads in its preview: nothing remote is
// fetched, and nothing runs, before the person accepts it.
const INERT = "img, iframe, video, audio, object, embed, script, style, link";

/**
 * Builds the preview of a suggestion: the Markdown parsed with the host
 * editor's own schema and drawn with its own node rendering, so lists,
 * to-dos, headings and tables look as they will once accepted. Built as DOM
 * nodes (never an HTML string); media become their alt text.
 */
export function renderSuggestion(
  editor: Editor,
  markdown: string,
): DocumentFragment {
  const content = parseSuggestion(editor, markdown);
  // Without a target node the serializer returns a new fragment.
  const fragment = DOMSerializer.fromSchema(editor.schema).serializeFragment(
    content,
    { document },
  ) as DocumentFragment;
  for (const element of Array.from(fragment.querySelectorAll(INERT))) {
    const alt = element.getAttribute("alt");
    element.replaceWith(alt ? document.createTextNode(alt) : "");
  }
  // Links work once accepted; in the preview a click must not navigate.
  for (const link of Array.from(fragment.querySelectorAll("a[href]"))) {
    link.removeAttribute("href");
  }
  for (const input of Array.from(fragment.querySelectorAll("input"))) {
    input.setAttribute("disabled", "");
    input.setAttribute("tabindex", "-1");
  }
  for (const element of Array.from(
    fragment.querySelectorAll("[contenteditable]"),
  )) {
    element.removeAttribute("contenteditable");
  }
  return fragment;
}

/** The suggestion as it will appear in the document. */
export function EditorAiRendered({
  editor,
  markdown,
  className,
}: {
  editor: Editor;
  markdown: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Parsing every streamed delta can lag behind a fast stream.
  const deferred = useDeferredValue(markdown);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || editor.isDestroyed) return;
    let fragment: DocumentFragment | null = null;
    try {
      fragment = renderSuggestion(editor, deferred);
    } catch {
      fragment = null;
    }
    if (fragment) element.replaceChildren(fragment);
    else element.textContent = deferred;
  }, [editor, deferred]);

  return (
    <div
      ref={ref}
      className={cn(
        "margaya-tiptap-prose margaya-ai-rendered text-sm [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className,
      )}
    />
  );
}
