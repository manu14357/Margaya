import type { Editor, EditorEvents } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  CopyPlus,
  GripVertical,
  Link,
  MessageSquarePlus,
  Repeat2,
  Sparkles,
  Table2,
  Trash2,
} from "lucide-react";
import type { DragEvent, RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  canTurnBlockIntoDatabase,
  turnBlockIntoDatabase,
} from "@/components/page/page-database/turn-into-database";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/menu";
import { blockRange, type EditorAiRange } from "./ai/editor-ai-apply";
import { EditorAiMenuItems } from "./ai/editor-ai-menu";
import type { EditorAiRequest } from "./ai/use-editor-ai";
import {
  type BlockCommand,
  runBlockCommand,
  topBlockAt,
} from "./block-commands";
import {
  availableBlockKinds,
  type BlockKind,
  blockKind,
  canTurnInto,
  turnBlockInto,
} from "./block-turn-into";

const ALIGNMENTS = [
  {
    value: "left",
    Icon: AlignLeft,
    labelKey: "pages:editor.slash.commands.align-left",
  },
  {
    value: "center",
    Icon: AlignCenter,
    labelKey: "pages:editor.slash.commands.align-center",
  },
  {
    value: "right",
    Icon: AlignRight,
    labelKey: "pages:editor.slash.commands.align-right",
  },
] as const;

const HANDLE_SIZE = 20;
/** The gap between the handle and the text, when the gutter has room. */
const HANDLE_GAP = 6;

/** The left edge of the nearest ancestor that clips its overflow. */
function clipLeft(element: HTMLElement): number {
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      return node.getBoundingClientRect().left;
    }
  }
  return 0;
}

type Shown = { pos: number; top: number; left: number };

type BlockHandleProps = {
  editor: Editor | null;
  /** The positioned element the handle is placed in. */
  shellRef: RefObject<HTMLElement | null>;
  editable: boolean;
  /** Filled with the keyboard entry point (Alt+Shift+M). */
  openMenuRef: { current: () => boolean };
  /** Editor block AI on the block; the "AI" submenu shows when given. */
  onAi?: (request: EditorAiRequest, range: EditorAiRange) => void;
  /** Copies a link to the block at a position; "Copy link" shows when given. */
  onCopyLink?: (pos: number) => void;
  /** Starts a comment thread on the block; "Comment" shows when given. */
  onComment?: (pos: number) => void;
};

/**
 * The handle left of a top-level block: shown on hover, and for the block
 * holding the cursor while the editor has focus (the only way on touch,
 * where a tap places the cursor and a second tap on the handle opens it). Drag it to move the block,
 * click it for Turn into, Align, Move up, Move down, Duplicate and Delete
 * (Turn into and Align where the block and schema allow). Never shown while
 * the editor is read-only.
 */
export default function BlockHandle({
  editor,
  shellRef,
  editable,
  openMenuRef,
  onAi,
  onCopyLink,
  onComment,
}: BlockHandleProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState<Shown | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const handleRef = useRef<HTMLButtonElement | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const menuOpenRef = useRef(menuOpen);
  menuOpenRef.current = menuOpen;
  const ranCommandRef = useRef(false);
  // Set when the chosen action moves focus elsewhere (the comment composer):
  // closing the menu must not pull focus back to the handle.
  const focusMovedRef = useRef(false);
  const closedByHandlePressRef = useRef(0);
  // A tap on the handle blurs the editor first; on touch the handle may not
  // take focus, so the blur alone can't tell that the handle was pressed.
  const pressingHandleRef = useRef(false);
  const active = Boolean(editor && editable);

  const measure = useCallback(
    (pos: number): Shown | null => {
      const shell = shellRef.current;
      if (!editor || editor.isDestroyed || !shell) return null;
      const block = topBlockAt(editor.state.doc, pos);
      if (!block) return null;
      const dom = editor.view.nodeDOM(block.pos);
      if (!(dom instanceof HTMLElement)) return null;
      const rect = dom.getBoundingClientRect();
      const shellRect = shell.getBoundingClientRect();
      const content = editor.view.dom.getBoundingClientRect();
      const lineHeight =
        Number.parseFloat(getComputedStyle(dom).lineHeight) || HANDLE_SIZE;
      return {
        pos: block.pos,
        top:
          rect.top -
          shellRect.top +
          Math.max(0, (Math.min(lineHeight, rect.height) - HANDLE_SIZE) / 2),
        // A narrow screen's gutter is about as wide as the handle: keep the
        // handle inside what's visible rather than cut off at the edge.
        left:
          Math.max(
            content.left - HANDLE_SIZE - HANDLE_GAP,
            clipLeft(shell) + 2,
          ) - shellRect.left,
      };
    },
    [editor, shellRef],
  );

  // Hover: the block under the pointer, measured once per frame.
  useEffect(() => {
    const shell = shellRef.current;
    if (!active || !editor || !shell) return;
    let frame = 0;
    let lastY = 0;
    let lastX = 0;
    const update = () => {
      frame = 0;
      if (menuOpenRef.current || editor.isDestroyed) return;
      const content = editor.view.dom.getBoundingClientRect();
      if (lastY < content.top || lastY > content.bottom) return;
      const hit = editor.view.posAtCoords({
        left: Math.min(Math.max(lastX, content.left + 2), content.right - 2),
        top: lastY,
      });
      if (!hit) return;
      const next = measure(hit.inside >= 0 ? hit.inside : hit.pos);
      if (next) setShown(next);
    };
    const onMove = (event: MouseEvent) => {
      lastX = event.clientX;
      lastY = event.clientY;
      if (!frame) frame = requestAnimationFrame(update);
    };
    const onLeave = () => {
      const handleFocused = handleRef.current?.contains(document.activeElement);
      if (menuOpenRef.current || handleFocused || editor.isFocused) return;
      setShown(null);
    };
    shell.addEventListener("mousemove", onMove);
    shell.addEventListener("mouseleave", onLeave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      shell.removeEventListener("mousemove", onMove);
      shell.removeEventListener("mouseleave", onLeave);
    };
  }, [active, editor, measure, shellRef]);

  // Focus: the block holding the cursor; edits keep the shown block in place.
  useEffect(() => {
    if (!active || !editor) return;
    const followSelection = () => {
      if (!editor.isFocused || menuOpenRef.current) return;
      setShown(measure(editor.state.selection.from));
    };
    const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
      const current = shownRef.current;
      if (!transaction.docChanged || !current) return;
      setShown(measure(transaction.mapping.map(current.pos)));
    };
    const onBlur = ({ event }: EditorEvents["blur"]) => {
      const next = event.relatedTarget;
      if (next instanceof Node && handleRef.current?.contains(next)) return;
      if (pressingHandleRef.current) return;
      if (!menuOpenRef.current) setShown(null);
    };
    editor.on("focus", followSelection);
    editor.on("selectionUpdate", followSelection);
    editor.on("transaction", onTransaction);
    editor.on("blur", onBlur);
    return () => {
      editor.off("focus", followSelection);
      editor.off("selectionUpdate", followSelection);
      editor.off("transaction", onTransaction);
      editor.off("blur", onBlur);
    };
  }, [active, editor, measure]);

  useEffect(() => {
    if (!active) {
      setShown(null);
      setMenuOpen(false);
    }
  }, [active]);

  // Alt+Shift+M: the menu for the cursor's block.
  useEffect(() => {
    openMenuRef.current = () => {
      if (!active || !editor) return false;
      const next = measure(editor.state.selection.from);
      if (!next) return false;
      setShown(next);
      setMenuOpen(true);
      return true;
    };
    return () => {
      openMenuRef.current = () => false;
    };
  }, [active, editor, measure, openMenuRef]);

  const run = (command: BlockCommand) => {
    const current = shownRef.current;
    if (!editor || !current) return;
    ranCommandRef.current = true;
    setMenuOpen(false);
    runBlockCommand(editor, command, current.pos);
  };

  const turnInto = (kind: BlockKind) => {
    const current = shownRef.current;
    if (!editor || !current) return;
    ranCommandRef.current = true;
    setMenuOpen(false);
    turnBlockInto(editor, current.pos, kind);
  };

  const turnIntoDatabase = () => {
    const current = shownRef.current;
    if (!editor || !current) return;
    ranCommandRef.current = true;
    setMenuOpen(false);
    turnBlockIntoDatabase(editor, current.pos, t);
  };

  const alignBlock = (value: "left" | "center" | "right") => {
    const current = shownRef.current;
    if (!editor || !current) return;
    const target = topBlockAt(editor.state.doc, current.pos);
    if (!target) return;
    ranCommandRef.current = true;
    setMenuOpen(false);
    editor
      .chain()
      .focus()
      .setTextSelection(target.pos + 1)
      .setTextAlign(value)
      .run();
  };

  const runAi = (request: EditorAiRequest) => {
    const current = shownRef.current;
    if (!editor || !current || !onAi) return;
    const range = blockRange(editor, current.pos);
    setMenuOpen(false);
    if (range) onAi(request, range);
  };

  const onDragStart = (event: DragEvent<HTMLButtonElement>) => {
    const current = shownRef.current;
    if (!editor || !current || !event.dataTransfer) return;
    const { view } = editor;
    const block = topBlockAt(view.state.doc, current.pos);
    if (!block) return;
    const selection = NodeSelection.create(view.state.doc, block.pos);
    view.dispatch(view.state.tr.setSelection(selection));
    const slice = selection.content();
    const { dom, text } = view.serializeForClipboard(slice);
    event.dataTransfer.clearData();
    event.dataTransfer.setData("text/html", dom.innerHTML);
    event.dataTransfer.setData("text/plain", text);
    event.dataTransfer.effectAllowed = "copyMove";
    const blockDom = view.nodeDOM(block.pos);
    if (blockDom instanceof HTMLElement) {
      event.dataTransfer.setDragImage(blockDom, 0, 0);
    }
    // ProseMirror's own drop handling then moves the block (one transaction).
    // `node` lets it find the block again after a remote edit moved it.
    view.dragging = {
      slice,
      move: true,
      node: selection,
    } as typeof view.dragging;
  };

  const onDragEnd = () => {
    if (!editor) return;
    const { view } = editor;
    window.setTimeout(() => {
      if (view.dragging) view.dragging = null;
    }, 50);
  };

  if (!active || !editor) return null;

  const block = shown ? topBlockAt(editor.state.doc, shown.pos) : null;
  const isFirst = !block || block.index === 0;
  const isLast = !block || block.index >= editor.state.doc.childCount - 1;
  const kinds =
    block && canTurnInto(block.node) ? availableBlockKinds(editor) : [];
  const kind = block ? blockKind(block.node) : null;
  const toDatabase = Boolean(
    shown && canTurnBlockIntoDatabase(editor, shown.pos),
  );
  const alignable =
    "setTextAlign" in editor.commands &&
    (block?.node.type.name === "paragraph" ||
      block?.node.type.name === "heading");
  const alignment = String(block?.node.attrs.textAlign ?? "left");

  return (
    <>
      {shown && (
        <button
          ref={handleRef}
          type="button"
          className="margaya-block-handle"
          style={{ top: shown.top, left: shown.left }}
          draggable
          aria-label={t("tasks:detail.editor.block.handle")}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={t("tasks:detail.editor.block.handle")}
          onPointerDown={() => {
            pressingHandleRef.current = true;
            const release = () => {
              window.setTimeout(() => {
                pressingHandleRef.current = false;
              }, 0);
            };
            window.addEventListener("pointerup", release, { once: true });
            window.addEventListener("pointercancel", release, { once: true });
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => {
            // A press on the handle already dismissed the open menu; the
            // click that follows must not open it again.
            const closedByPress =
              performance.now() - closedByHandlePressRef.current < 1000;
            closedByHandlePressRef.current = 0;
            setMenuOpen(closedByPress ? false : (open) => !open);
          }}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (menuOpenRef.current) return;
            if (next instanceof Node && editor.view.dom.contains(next)) return;
            setShown(null);
          }}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        >
          <GripVertical className="size-3.5" />
        </button>
      )}
      <Menu
        open={menuOpen && Boolean(shown)}
        onOpenChange={(open, details) => {
          const target = details.event?.target;
          if (
            !open &&
            details.reason === "outside-press" &&
            target instanceof Node &&
            handleRef.current?.contains(target)
          ) {
            closedByHandlePressRef.current = performance.now();
          }
          setMenuOpen(open);
        }}
      >
        {/* A menu without a trigger has no node in the floating tree, so
            opening a submenu reads as a sibling opening and closes the whole
            menu. This hidden trigger only gives the menu that node; the
            handle opens it on click (a press would fight the handle's drag).
            The menu is labelled by its trigger, so it carries the name. */}
        <MenuTrigger
          render={<span />}
          nativeButton={false}
          hidden
          aria-label={t("tasks:detail.editor.block.menu")}
          tabIndex={-1}
        />
        <MenuPopup
          anchor={handleRef}
          side="bottom"
          align="start"
          className="w-52"
          aria-label={t("tasks:detail.editor.block.menu")}
          finalFocus={() => {
            const focusEditor = ranCommandRef.current;
            ranCommandRef.current = false;
            if (focusMovedRef.current) {
              focusMovedRef.current = false;
              return false;
            }
            return focusEditor ? editor.view.dom : handleRef.current;
          }}
        >
          {onAi && (
            <>
              <MenuSub>
                <MenuSubTrigger>
                  <Sparkles />
                  {t("ai:writing.aiButton")}
                </MenuSubTrigger>
                <MenuSubPopup className="w-56">
                  <EditorAiMenuItems onRun={runAi} />
                </MenuSubPopup>
              </MenuSub>
              <MenuSeparator />
            </>
          )}
          {kinds.length > 0 && (
            <MenuSub>
              <MenuSubTrigger>
                <Repeat2 />
                {t("pages:editor.block.turnInto")}
              </MenuSubTrigger>
              <MenuSubPopup
                className="w-52"
                aria-label={t("pages:editor.block.turnInto")}
              >
                <MenuRadioGroup
                  value={kind ?? ""}
                  onValueChange={(value) => turnInto(value as BlockKind)}
                >
                  {kinds.map((entry) => (
                    <MenuRadioItem key={entry.id} value={entry.id} closeOnClick>
                      <span className="flex items-center gap-2">
                        <entry.icon className="size-3.5 text-muted-foreground" />
                        {t(entry.labelKey)}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          )}
          {toDatabase && (
            <MenuItem onClick={turnIntoDatabase}>
              <Table2 />
              {t("pages:editor.block.turnIntoDatabase")}
            </MenuItem>
          )}
          {alignable && (
            <MenuSub>
              <MenuSubTrigger>
                <AlignLeft />
                {t("pages:editor.block.align")}
              </MenuSubTrigger>
              <MenuSubPopup
                className="w-44"
                aria-label={t("pages:editor.block.align")}
              >
                <MenuRadioGroup
                  value={alignment}
                  onValueChange={(value) =>
                    alignBlock(value as "left" | "center" | "right")
                  }
                >
                  {ALIGNMENTS.map((entry) => (
                    <MenuRadioItem
                      key={entry.value}
                      value={entry.value}
                      closeOnClick
                    >
                      <span className="flex items-center gap-2">
                        <entry.Icon className="size-3.5 text-muted-foreground" />
                        {t(entry.labelKey)}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          )}
          {(kinds.length > 0 || alignable || toDatabase) && <MenuSeparator />}
          <MenuItem disabled={isFirst} onClick={() => run("moveUp")}>
            <ArrowUp />
            {t("tasks:detail.editor.block.moveUp")}
            <MenuShortcut className="pointer-coarse:hidden">
              Alt Shift ↑
            </MenuShortcut>
          </MenuItem>
          <MenuItem disabled={isLast} onClick={() => run("moveDown")}>
            <ArrowDown />
            {t("tasks:detail.editor.block.moveDown")}
            <MenuShortcut className="pointer-coarse:hidden">
              Alt Shift ↓
            </MenuShortcut>
          </MenuItem>
          <MenuItem onClick={() => run("duplicate")}>
            <CopyPlus />
            {t("tasks:detail.editor.block.duplicate")}
          </MenuItem>
          {onCopyLink && (
            <MenuItem
              onClick={() => {
                const current = shownRef.current;
                setMenuOpen(false);
                if (current) onCopyLink(current.pos);
              }}
            >
              <Link />
              {t("pages:editor.slash.commands.copy-block-link")}
            </MenuItem>
          )}
          {onComment && (
            <MenuItem
              onClick={() => {
                const current = shownRef.current;
                focusMovedRef.current = true;
                setMenuOpen(false);
                if (current) onComment(current.pos);
              }}
            >
              <MessageSquarePlus />
              {t("common:commentThreads.commentOnBlock")}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={() => run("delete")}>
            <Trash2 />
            {t("tasks:detail.editor.block.delete")}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}
