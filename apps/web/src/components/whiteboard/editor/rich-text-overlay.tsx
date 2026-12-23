// These components read the board controller (the scene, the viewport) while
// rendering. It is a mutable object whose identity never changes, so
// compiler memoisation would freeze those reads.
"use no memo";

import {
  type BoardElement,
  elementBox,
  FONT_STACKS,
  type HistoryEffect,
  isRichTextEmpty,
  isValidLink,
  NOTE_PADDING,
  RICH_LINE_HEIGHT,
  type RichBlock,
  themeColor,
  updateBoundLines,
  updateElement,
} from "@margaya/whiteboard";
import Collaboration from "@tiptap/extension-collaboration";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import {
  Bold,
  Code,
  Italic,
  Link2,
  Strikethrough,
  Underline,
} from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type * as Y from "yjs";
import { cn } from "@/lib/cn";
import type { BoardController } from "./controller";
import { type DocNode, docToRich, richToDoc } from "./rich-doc";
import { fitRich, isRichEditable, type RichElement, richOf } from "./rich-fit";

export { isRichEditable };

import { isComposingKey, openTextEditSession } from "./text-overlay";
import { toScreen } from "./viewport";

// The editor for formatted words (notes and free text): a real rich text
// editor placed over the element, with a small formatting bar above it.
// Markdown-style shortcuts work as in pages ("# ", "- ", "1. ", "[] ", "> ",
// "```", **bold**). The canvas hides the element's words while it is open.
// Escape, Ctrl+Enter or moving focus off the editor commits, as one undo step.
//
// An existing note or text is edited in its shared document (see parts.ts
// in the board package): every keystroke reaches collaborators at once, and
// people typing in the same words merge. A new one is edited alone and
// written when it is committed.

/** The element as the canvas shows it under the editor: without its words. */
function hidden(element: RichElement, rich: RichBlock[]): BoardElement {
  return { ...fitRich(element, rich), rich: [], text: "" } as BoardElement;
}

export const BLOCK_CHOICES = [
  "paragraph",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "bulleted",
  "numbered",
  "todo",
  "quote",
  "code",
] as const;
export type BlockChoice = (typeof BLOCK_CHOICES)[number];

const BLOCK_LABELS: Record<BlockChoice, string> = {
  paragraph: "whiteboardEditor:rich.paragraph",
  h1: "whiteboardEditor:rich.heading1",
  h2: "whiteboardEditor:rich.heading2",
  h3: "whiteboardEditor:rich.heading3",
  h4: "whiteboardEditor:rich.heading4",
  h5: "whiteboardEditor:rich.heading5",
  h6: "whiteboardEditor:rich.heading6",
  bulleted: "whiteboardEditor:rich.bulleted",
  numbered: "whiteboardEditor:rich.numbered",
  todo: "whiteboardEditor:rich.todo",
  quote: "whiteboardEditor:rich.quote",
  code: "whiteboardEditor:rich.code",
};

function currentBlock(editor: Editor): BlockChoice {
  if (editor.isActive("codeBlock")) return "code";
  if (editor.isActive("taskList")) return "todo";
  if (editor.isActive("orderedList")) return "numbered";
  if (editor.isActive("bulletList")) return "bulleted";
  if (editor.isActive("blockquote")) return "quote";
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    if (editor.isActive("heading", { level })) return `h${level}`;
  }
  return "paragraph";
}

/** Turns the blocks under the cursor into `choice`. */
export function setBlock(editor: Editor, choice: BlockChoice): void {
  const chain = editor.chain().focus().clearNodes();
  switch (choice) {
    case "paragraph":
      chain.setParagraph().run();
      return;
    case "bulleted":
      chain.toggleBulletList().run();
      return;
    case "numbered":
      chain.toggleOrderedList().run();
      return;
    case "todo":
      chain.toggleTaskList().run();
      return;
    case "quote":
      chain.setParagraph().toggleBlockquote().run();
      return;
    case "code":
      chain.toggleCodeBlock().run();
      return;
    default: {
      const level = Number(choice.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6;
      chain.setHeading({ level }).run();
    }
  }
}

/** Only web and mail links; anything else clears the link. */
export function linkTarget(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withScheme =
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("#")
      ? trimmed
      : `https://${trimmed}`;
  return isValidLink(withScheme) && !withScheme.startsWith("#")
    ? withScheme
    : null;
}

/**
 * The formatting bar's left edge: over the words, moved left so a bar of
 * `barWidth` stays on a board `boardWidth` wide (4px from each side).
 */
export function barPosition(
  wordsLeft: number,
  barWidth: number,
  boardWidth: number,
): number {
  const right = boardWidth > 0 ? boardWidth - barWidth - 4 : wordsLeft;
  return Math.max(4, Math.min(wordsLeft, right));
}

type RichTextOverlayProps = {
  controller: BoardController;
  elementId: string;
  isNew: boolean;
  onDone: () => void;
};

export function RichTextOverlay(props: RichTextOverlayProps) {
  const { controller: c, elementId, isNew } = props;
  const [fragment, setFragment] = useState<Y.XmlFragment | null | undefined>(
    isNew ? null : undefined,
  );
  // Opening the shared words may write to the board (an older note or plain
  // text is moved to them first), so it waits for the render to end; the
  // editor still mounts before the next paint.
  useLayoutEffect(() => {
    if (isNew) return;
    setFragment(
      isRichEditable(c.get(elementId)) ? c.richFragmentFor(elementId) : null,
    );
  }, [c, elementId, isNew]);
  if (fragment === undefined) return null;
  return <RichTextEditor {...props} fragment={fragment} />;
}

function RichTextEditor({
  controller: c,
  elementId,
  isNew,
  onDone,
  fragment,
}: RichTextOverlayProps & {
  /** The shared words, or null when edited alone (a new element). */
  fragment: Y.XmlFragment | null;
}) {
  const { t } = useTranslation();
  const found = c.get(elementId);
  const original = useRef<RichElement | undefined>(
    isRichEditable(found) ? found : undefined,
  );
  // This session's own typing, kept apart from collaborators' for undo.
  const endWords = useRef<(() => HistoryEffect | undefined) | null>(null);
  if (fragment && !endWords.current)
    endWords.current = c.trackWords(elementId, fragment, ySyncPluginKey);
  const restyled = useRef<Record<string, unknown>>({});
  /** The element as edited: while shared, as the board holds it now. */
  const latest = (): RichElement | undefined => {
    if (fragment) {
      const now = c.scene.get(elementId);
      if (isRichEditable(now)) return now;
    }
    return original.current;
  };
  const styled = (): RichElement | undefined => {
    const element = latest();
    return element
      ? ({ ...element, ...restyled.current } as RichElement)
      : undefined;
  };
  const initial = useRef<RichBlock[]>(
    original.current ? richOf(original.current) : [],
  );
  const fitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<RichBlock[]>(initial.current);
  const done = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [, setTick] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  // The bar wraps on a narrow board (a phone, or with the link field open),
  // so it is placed by its real size: above the words and inside the board.
  const barRef = useRef<HTMLDivElement | null>(null);
  const [barSize, setBarSize] = useState({ width: 0, height: 38 });
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const width = bar.offsetWidth;
    const height = bar.offsetHeight;
    if (width !== barSize.width || height !== barSize.height)
      setBarSize({ width, height });
  });

  const showPreview = () => {
    const element = styled();
    if (element)
      c.setPreview([hidden(element, current.current)], { live: false });
  };

  const editor = useEditor({
    immediatelyRender: true,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        horizontalRule: false,
        trailingNode: false,
        dropcursor: false,
        gapcursor: false,
        link: { openOnClick: false, autolink: true, linkOnPaste: true },
        // Shared words undo through the collaboration binding.
        ...(fragment ? { undoRedo: false as const } : {}),
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      ...(fragment ? [Collaboration.configure({ fragment })] : []),
    ],
    ...(fragment ? {} : { content: richToDoc(initial.current) }),
    editorProps: {
      attributes: {
        "aria-label": t("whiteboardEditor:rich.label"),
        "aria-multiline": "true",
        role: "textbox",
        spellcheck: "true",
        "data-testid": "whiteboard-rich-editor",
        class: "outline-none",
      },
    },
    onUpdate: ({ editor: next }) => {
      current.current = docToRich(next.getJSON() as DocNode);
      showPreview();
      if (fragment) scheduleFit();
    },
  });

  /**
   * While shared, the element is refitted to its words a moment after
   * typing stops, so collaborators see a note grow with them.
   */
  // A declaration, so the editor may call it while it is being created.
  function scheduleFit() {
    if (fitTimer.current) clearTimeout(fitTimer.current);
    fitTimer.current = setTimeout(() => {
      fitTimer.current = null;
      if (done.current) return;
      const now = c.scene.get(elementId);
      if (!isRichEditable(now) || now.locked) return;
      const fitted = fitRich(now, richOf(now));
      if (fitted.width === now.width && fitted.height === now.height) return;
      c.commit(
        [
          updateElement(
            now,
            { width: fitted.width, height: fitted.height },
            { userId: c.userId },
          ),
        ],
        { record: false },
      );
    }, 250);
  }
  useEffect(
    () => () => {
      if (fitTimer.current) clearTimeout(fitTimer.current);
    },
    [],
  );

  // The shared words being replaced (a server repair, or someone opening an
  // older note at the same moment) ends this session; reopening edits the
  // new ones.
  // biome-ignore lint/correctness/useExhaustiveDependencies: commit reads refs only
  useEffect(() => {
    if (!fragment) return;
    return c.scene.subscribe(() => {
      if (!done.current && c.currentRichFragment(elementId) !== fragment)
        commit();
    });
  }, [c, elementId, fragment]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reads refs only
  useLayoutEffect(() => {
    showPreview();
    return openTextEditSession(c, {
      elementId,
      element: () => {
        const element = styled();
        return element ? fitRich(element, current.current) : undefined;
      },
      restyle: (patch) => {
        if (done.current || Object.keys(patch).length === 0) return;
        restyled.current = { ...restyled.current, ...patch };
        showPreview();
        setTick((tick) => tick + 1);
      },
    });
  }, [c, elementId]);

  // Follow pans and zooms while typing.
  useEffect(
    () =>
      c.store.subscribe((state, previous) => {
        if (state.viewport !== previous.viewport) setTick((tick) => tick + 1);
      }),
    [c],
  );

  // Focus after the press that opened the editor: its own focus change
  // would otherwise move focus straight back to the board.
  useEffect(() => {
    if (!editor) return;
    const timer = setTimeout(() => {
      editor.commands.focus(isNew ? "end" : "all", { scrollIntoView: false });
    }, 0);
    return () => clearTimeout(timer);
  }, [editor, isNew]);

  const commit = () => {
    if (done.current) return;
    done.current = true;
    const base = original.current;
    const wordsEffect = endWords.current?.();
    c.cancelPreview();
    if (!base) {
      onDone();
      return;
    }
    if (fragment) {
      commitShared(base, wordsEffect);
      onDone();
      return;
    }
    const rich = current.current;
    const changedStyle = Object.keys(restyled.current).length > 0;
    const changedWords =
      JSON.stringify(rich) !== JSON.stringify(richOf(base)) ||
      (base.type === "text" && base.rich === null);
    const empty = isRichTextEmpty(rich);
    const next = fitRich(
      { ...base, ...restyled.current } as RichElement,
      empty ? [] : rich,
    );
    if (empty && (isNew || base.type === "text")) {
      // Empty free text goes away; an empty new note was never wanted.
      if (!isNew) c.remove([base.id]);
    } else if (isNew) {
      c.insert([next]);
      if (base.type === "text") c.dispatchTool({ type: "created" });
    } else if (changedWords || changedStyle) {
      const written = updateElement(base, next as never, { userId: c.userId });
      if (written.height === base.height && written.width === base.width) {
        c.commit([written]);
      } else {
        // Lines bound to an element that grew follow it, in the same step.
        const all = c.scene.elements.map((element) =>
          element.id === written.id ? written : element,
        );
        const lines = updateBoundLines(all as BoardElement[], [written.id], {
          userId: c.userId,
        }).filter((line) => line.id !== written.id);
        c.commit([written, ...lines]);
      }
    }
    onDone();
  };

  /**
   * Shared words are already on the board: this writes the fit and any
   * style picked here as one undo step. The words in it undo through
   * `words`, which takes back only this person's typing, so a collaborator
   * typing in the same note at the same time keeps theirs.
   */
  const commitShared = (base: RichElement, words?: HistoryEffect) => {
    const now = c.scene.get(elementId);
    if (!isRichEditable(now)) return;
    const rich = richOf(now);
    if (isRichTextEmpty(rich) && now.type === "text") {
      // Empty free text goes away.
      c.remove([now.id]);
      return;
    }
    const next = fitRich({ ...now, ...restyled.current } as RichElement, rich);
    const written = updateElement(now, next as never, { userId: c.userId });
    // The step holds what this session changed (the fit and the style;
    // the words through `words`), so undoing it leaves a collaborator's
    // move and words alone.
    const before: Record<string, unknown> = {
      ...now,
      rich: written.rich,
      text: written.text,
      width: base.width,
      height: base.height,
    };
    for (const key of Object.keys(restyled.current))
      before[key] = (base as Record<string, unknown>)[key];
    const changed =
      words !== undefined ||
      Object.keys(restyled.current).length > 0 ||
      written.width !== base.width ||
      written.height !== base.height;
    if (!changed) return;
    const resized =
      written.height !== now.height || written.width !== now.width;
    const all = c.scene.elements.map((element) =>
      element.id === written.id ? written : element,
    );
    const lines = resized
      ? updateBoundLines(all as BoardElement[], [written.id], {
          userId: c.userId,
        }).filter((line) => line.id !== written.id)
      : [];
    c.commit([written, ...lines], {
      effect: words,
      before: new Map<string, BoardElement | undefined>([
        [written.id, before as unknown as BoardElement],
        ...lines.map(
          (line) => [line.id, c.scene.get(line.id)] as [string, BoardElement],
        ),
      ]),
    });
  };

  const element = styled();
  if (!element || !editor) return null;

  const zoom = c.state.viewport.zoom;
  const box = elementBox(element);
  const isNote = element.type === "note";
  const pad = isNote ? NOTE_PADDING : 0;
  const screen = toScreen(c.state.viewport, box.x + pad, box.y + pad);
  const centre = toScreen(
    c.state.viewport,
    box.x + box.width / 2,
    box.y + box.height / 2,
  );
  const autoWidth = element.type === "text" && element.autoSize;
  const style: CSSProperties = {
    position: "absolute",
    left: screen.x,
    top: screen.y,
    width: autoWidth
      ? "max-content"
      : Math.max(8, (box.width - pad * 2) * zoom),
    minWidth: autoWidth ? element.fontSize * zoom : undefined,
    fontFamily: FONT_STACKS[element.fontFamily] ?? FONT_STACKS.sans,
    fontSize: element.fontSize * zoom,
    // The board's base size, for the gaps between blocks (see below).
    ["--rich-base" as string]: `${element.fontSize * zoom}px`,
    lineHeight: String(RICH_LINE_HEIGHT),
    textAlign: element.textAlign,
    color: themeColor(element.strokeColor, c.options.theme),
    transformOrigin: `${centre.x - screen.x}px ${centre.y - screen.y}px`,
    transform: element.angle ? `rotate(${element.angle}rad)` : undefined,
  };

  const mark = (
    name: "bold" | "italic" | "underline" | "strike" | "code",
    label: string,
    Icon: typeof Bold,
    run: () => void,
  ) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={editor.isActive(name)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={run}
      className={cn(
        "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11",
        editor.isActive(name) && "bg-accent text-foreground",
      )}
      data-testid={`whiteboard-rich-${name}`}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );

  const applyLink = () => {
    const href = linkTarget(linkValue);
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href) chain.setLink({ href }).run();
    else chain.unsetLink().run();
    setLinkOpen(false);
  };

  const barTop = Math.max(4, screen.y - pad * zoom - barSize.height - 6);
  const barLeft = barPosition(
    screen.x - pad * zoom,
    barSize.width,
    c.state.width,
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a box-less wrapper that keeps board keys and presses away from the editor and its bar
    <div
      ref={rootRef}
      className="contents"
      onKeyDown={(event) => {
        // Board shortcuts never fire while words are being edited.
        event.stopPropagation();
        // Keys that pick or cancel an input method's candidate belong to it.
        if (isComposingKey(event)) return;
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && (event.ctrlKey || event.metaKey))
        ) {
          event.preventDefault();
          if (linkOpen && event.key === "Escape") {
            setLinkOpen(false);
            editor.commands.focus();
            return;
          }
          commit();
        }
      }}
      onBlur={(event) => {
        // Focus moving within the editor (to its bar) keeps it open.
        const next = event.relatedTarget as Node | null;
        if (next && rootRef.current?.contains(next)) return;
        commit();
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div
        role="toolbar"
        aria-label={t("whiteboardEditor:rich.toolbar")}
        ref={barRef}
        data-rich-editor=""
        className="absolute z-30 flex max-w-[calc(100%-0.5rem)] flex-wrap items-center gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg/5"
        style={{ left: barLeft, top: barTop }}
        data-testid="whiteboard-rich-toolbar"
      >
        <select
          aria-label={t("whiteboardEditor:rich.blockType")}
          value={currentBlock(editor)}
          onChange={(event) =>
            setBlock(editor, event.target.value as BlockChoice)
          }
          className="h-7 rounded-md border-0 bg-transparent px-1 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:max-w-[5.5rem]"
          data-testid="whiteboard-rich-block"
        >
          {BLOCK_CHOICES.map((choice) => (
            <option key={choice} value={choice}>
              {t(BLOCK_LABELS[choice])}
            </option>
          ))}
        </select>
        {mark("bold", t("whiteboardEditor:rich.bold"), Bold, () =>
          editor.chain().focus().toggleBold().run(),
        )}
        {mark("italic", t("whiteboardEditor:rich.italic"), Italic, () =>
          editor.chain().focus().toggleItalic().run(),
        )}
        {mark(
          "underline",
          t("whiteboardEditor:rich.underline"),
          Underline,
          () => editor.chain().focus().toggleUnderline().run(),
        )}
        {mark("strike", t("whiteboardEditor:rich.strike"), Strikethrough, () =>
          editor.chain().focus().toggleStrike().run(),
        )}
        {mark("code", t("whiteboardEditor:rich.inlineCode"), Code, () =>
          editor.chain().focus().toggleCode().run(),
        )}
        <button
          type="button"
          aria-label={t("whiteboardEditor:rich.link")}
          title={t("whiteboardEditor:rich.link")}
          aria-pressed={editor.isActive("link")}
          aria-expanded={linkOpen}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setLinkValue(String(editor.getAttributes("link").href ?? ""));
            setLinkOpen((open) => !open);
          }}
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11",
            editor.isActive("link") && "bg-accent text-foreground",
          )}
          data-testid="whiteboard-rich-link"
        >
          <Link2 className="size-4" aria-hidden="true" />
        </button>
        {linkOpen && (
          <input
            // biome-ignore lint/a11y/noAutofocus: the field opens on request
            autoFocus
            type="url"
            inputMode="url"
            value={linkValue}
            placeholder={t("whiteboardEditor:rich.linkPlaceholder")}
            aria-label={t("whiteboardEditor:rich.linkAddress")}
            onChange={(event) => setLinkValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyLink();
              }
            }}
            className="h-7 w-48 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
            data-testid="whiteboard-rich-link-input"
          />
        )}
      </div>
      <div
        data-rich-editor=""
        className={cn(
          "z-20 m-0 caret-[var(--primary)]",
          autoWidth ? "whitespace-pre" : "break-words",
          RICH_CONTENT_CLASS,
        )}
        style={style}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

// The canvas look in the editor: heading sizes match HEADING_SCALE, lists,
// to-dos, quotes and code keep the renderer's gutters.
const RICH_CONTENT_CLASS = [
  "[&_.ProseMirror]:outline-none [&_.ProseMirror]:min-h-[1.4em]",
  "[&_p]:m-0 [&_h1]:m-0 [&_h2]:m-0 [&_h3]:m-0 [&_h4]:m-0 [&_h5]:m-0 [&_h6]:m-0",
  // The gaps between blocks match the board's renderer (gapBefore in
  // packages/whiteboard), so words don't jump when editing starts or ends:
  // 0.4 of the base size, 0.6 above a heading, 0.15 between list items.
  "[&_.ProseMirror>*+*]:mt-[calc(var(--rich-base)*0.4)] [&_.ProseMirror>*+:is(h1,h2,h3,h4,h5,h6)]:mt-[calc(var(--rich-base)*0.6)]",
  "[&_.ProseMirror>:is(ul,ol)+:is(ul,ol)]:mt-[calc(var(--rich-base)*0.15)] [&_.ProseMirror_li+li]:mt-[calc(var(--rich-base)*0.15)] [&_.ProseMirror_li>*+*]:mt-[calc(var(--rich-base)*0.15)]",
  "[&_h1]:text-[2em] [&_h2]:text-[1.6em] [&_h3]:text-[1.35em] [&_h4]:text-[1.15em] [&_h5]:text-[1em] [&_h6]:text-[0.9em]",
  "[&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-bold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold",
  "[&_h1]:leading-[1.25] [&_h2]:leading-[1.25] [&_h3]:leading-[1.25] [&_h4]:leading-[1.25] [&_h5]:leading-[1.25] [&_h6]:leading-[1.25] [&_h6]:opacity-75",
  "[&_ul]:m-0 [&_ol]:m-0 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-[1.5em] [&_ol]:ps-[1.5em]",
  "[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-[0.25em]",
  // The editor marks the list, not its items, as a to-do list.
  "[&_ul[data-type=taskList]>li]:flex [&_ul[data-type=taskList]>li]:gap-[0.4em] [&_ul[data-type=taskList]>li>label]:pt-[0.1em] [&_ul[data-type=taskList]>li>div]:min-w-0 [&_ul[data-type=taskList]>li>div]:flex-1",
  "[&_li[data-checked=true]>div]:line-through [&_li[data-checked=true]>div]:opacity-50",
  "[&_blockquote]:m-0 [&_blockquote]:border-s-[0.15em] [&_blockquote]:border-current/30 [&_blockquote]:ps-[0.75em]",
  "[&_pre]:m-0 [&_pre]:rounded-md [&_pre]:bg-current/8 [&_pre]:px-[0.6em] [&_pre]:py-[0.3em] [&_pre]:font-mono [&_pre]:text-[0.9em]",
  "[&_code]:font-mono [&_code]:text-[0.9em] [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-current/10 [&_:not(pre)>code]:px-[0.15em]",
  "[&_a]:text-primary [&_a]:underline",
].join(" ");
