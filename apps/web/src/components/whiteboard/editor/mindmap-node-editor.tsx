// Reads the board controller (scene, viewport, preview) while rendering. It
// is a mutable object whose identity never changes, so compiler memoisation
// would freeze those reads.
"use no memo";

import {
  fontCss,
  type MindMapElement,
  mindMapGeometry,
  mindMapNodeFont,
  mindMapNodePadding,
} from "@margaya/whiteboard";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import type { BoardController } from "./controller";
import {
  activeNodeId,
  addTopic,
  removeTopic,
  selectedMindMap,
  setTopicText,
  takeFreshTopic,
} from "./mindmap";
import { isComposingKey } from "./text-overlay";
import { toScreen } from "./viewport";

// Edits one mind map topic in place. Every keystroke previews the refitted
// map (collaborators see it live, and their edits to other topics, or to
// this one, merge with it); closing the editor writes it as one undo step.
// Enter or Esc closes it (Esc on a just-added topic still empty removes it),
// Tab closes it and adds a child topic, and Shift+Enter starts a new line.

export function MindMapNodeEditor({
  controller: c,
  onKeyboardClose,
}: {
  controller: BoardController;
  /** A close from the keyboard: the board takes focus back for its keys. */
  onKeyboardClose?: () => void;
}) {
  const editing = useStore(c.store, (state) => state.mindMapEditing);
  useStore(c.store, (state) => state.selectedIds);
  useStore(c.store, (state) => state.mindMapNodeId);
  const map = editing ? selectedMindMap(c) : null;
  const nodeId = map ? activeNodeId(c, map) : null;
  if (!map || !nodeId || c.readOnly || map.locked) return null;
  return (
    <NodeEditor
      key={`${map.id}:${nodeId}`}
      c={c}
      mapId={map.id}
      nodeId={nodeId}
      onKeyboardClose={onKeyboardClose}
    />
  );
}

function NodeEditor({
  c,
  mapId,
  nodeId,
  onKeyboardClose,
}: {
  c: BoardController;
  mapId: string;
  nodeId: string;
  onKeyboardClose?: () => void;
}) {
  const { t } = useTranslation();
  const viewport = useStore(c.store, (state) => state.viewport);
  useStore(c.store, (state) => state.sceneVersion);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const done = useRef(false);
  const start = c.get(mapId);
  const [value, setValue] = useState(() =>
    start?.type === "mindmap"
      ? (start.nodes.find((node) => node.id === nodeId)?.text ?? "")
      : "",
  );

  // A double click opens the editor during its second press, whose default
  // focus change (to the board) comes after: until the press is over a blur
  // takes focus back instead of closing the editor.
  const settled = useRef(false);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    field.select();
    const timer = setTimeout(() => {
      settled.current = true;
      if (ref.current && document.activeElement !== ref.current) {
        ref.current.focus({ preventScroll: true });
        ref.current.select();
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // A collaborator removing the topic (or the map) closes the editor.
  const current = c.get(mapId);
  const exists =
    current?.type === "mindmap" &&
    current.nodes.some((node) => node.id === nodeId);
  useEffect(() => {
    if (!exists && !done.current) {
      done.current = true;
      c.cancelPreview();
      c.update((state) => ({ ...state, mindMapEditing: false }));
    }
  }, [c, exists]);

  const stored = (): MindMapElement | null => {
    const element = c.scene.get(mapId);
    return element?.type === "mindmap" ? element : null;
  };

  const preview = (text: string) => {
    const base = stored();
    if (!base) return;
    const next = setTopicText(c, base, nodeId, text);
    // Computed from the board as it is now, so a write merges from here:
    // a collaborator typing in this topic too keeps their words.
    if (next) c.setPreview([next], { from: "current" });
    else c.cancelPreview();
  };

  /** Writes the words and closes; `then` runs on the written map. */
  const finish = (then?: (map: MindMapElement) => void) => {
    if (done.current) return;
    done.current = true;
    takeFreshTopic(c, nodeId);
    if (c.hasPreview()) c.commitPreview();
    c.update((state) => ({ ...state, mindMapEditing: false }));
    const written = stored();
    if (written && then) then(written);
  };

  /** Esc: a just-added topic left empty goes away; anything else is kept. */
  const cancelOrFinish = () => {
    if (done.current) return;
    if (takeFreshTopic(c, nodeId) && value.trim() === "") {
      done.current = true;
      c.cancelPreview();
      c.update((state) => ({ ...state, mindMapEditing: false }));
      const map = stored();
      if (map) removeTopic(c, map, nodeId);
      return;
    }
    finish();
  };

  if (current?.type !== "mindmap" || !exists) return null;
  const box = mindMapGeometry(current).byId.get(nodeId);
  if (!box) return null;
  const zoom = viewport.zoom || 1;
  const at = toScreen(viewport, current.x + box.x, current.y + box.y);
  const font = mindMapNodeFont(current.mapStyle, box.depth);
  const padding = mindMapNodePadding(current.mapStyle, box.depth);

  return (
    <textarea
      ref={ref}
      aria-label={t("whiteboardEditor:mindmap.topicLabel")}
      placeholder={t("whiteboardEditor:mindmap.topicPlaceholder")}
      data-testid="whiteboard-mindmap-editor"
      className="absolute z-20 m-0 resize-none overflow-hidden whitespace-pre-wrap break-words rounded-md border-0 bg-background text-center text-foreground caret-[var(--primary)] outline-none ring-2 ring-ring placeholder:text-muted-foreground"
      style={{
        left: at.x,
        top: at.y,
        width: Math.max(box.width, 60) * zoom,
        height: box.height * zoom,
        padding: `${padding.y * zoom}px ${padding.x * zoom}px`,
        font: fontCss(font.family, font.size * zoom, font.weight),
        lineHeight: "1.25",
      }}
      value={value}
      maxLength={500}
      spellCheck
      onChange={(event) => {
        setValue(event.target.value);
        preview(event.target.value);
      }}
      onBlur={() => {
        if (settled.current) finish();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (isComposingKey(event)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          cancelOrFinish();
          onKeyboardClose?.();
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          finish();
          onKeyboardClose?.();
        } else if (event.key === "Tab") {
          event.preventDefault();
          finish((map) => {
            addTopic(c, map, nodeId, event.shiftKey ? "sibling" : "child");
          });
        }
      }}
    />
  );
}
