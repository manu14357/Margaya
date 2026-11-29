// Reads the board controller (selection, the picked topic) while rendering.
// It is a mutable object whose identity never changes, so compiler
// memoisation would freeze those reads.
"use no memo";

import {
  MINDMAP_LAYOUTS,
  MINDMAP_STYLES,
  type MindMapLayout,
  type MindMapStyle,
  mindMapToMarkdown,
} from "@margaya/whiteboard";
import {
  ArrowLeftRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCopy,
  CornerDownRight,
  Download,
  ListTodo,
  MoveLeft,
  MoveRight,
  Network,
  Plus,
  Trash2,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import { toast } from "@/lib/toast";
import { writeClipboardText } from "./clipboard";
import {
  activeNodeId,
  addTopic,
  changeMindMap,
  outlineSource,
  removeTopic,
  selectedMindMap,
  setTopicTaskSource,
  toggleTopic,
  turnIntoMindMap,
} from "./mindmap";
import { useController, useEditorState } from "./use-editor";

// The mind map part of the properties panel: the map's style and layout,
// what to do with the picked topic, and the Markdown outline. For a note or
// text holding an outline it offers to turn it into a mind map instead.

const STYLE_LABELS: Record<MindMapStyle, string> = {
  canopy: "whiteboardEditor:mindmap.styles.canopy",
  outline: "whiteboardEditor:mindmap.styles.outline",
  branches: "whiteboardEditor:mindmap.styles.branches",
  sketch: "whiteboardEditor:mindmap.styles.sketch",
};

const LAYOUT_LABELS: Record<MindMapLayout, string> = {
  right: "whiteboardEditor:mindmap.layouts.right",
  left: "whiteboardEditor:mindmap.layouts.left",
  balanced: "whiteboardEditor:mindmap.layouts.balanced",
};

const LAYOUT_ICONS: Record<MindMapLayout, typeof MoveRight> = {
  right: MoveRight,
  left: MoveLeft,
  balanced: ArrowLeftRight,
};

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 font-medium text-[11px] text-muted-foreground">
        {label}
      </legend>
      {children}
    </fieldset>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      size="sm"
      variant="outline"
      aria-label={label}
      value={[value]}
      onValueChange={(values) => {
        const next = options.find((option) => option.value === values[0]);
        if (next) onChange(next.value);
      }}
      className="w-full flex-wrap"
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          aria-label={option.label}
          title={option.label}
          className="flex-auto px-1.5"
        >
          {option.icon ?? option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** A file name from the root topic, kept to safe characters. */
export function markdownFileName(rootText: string, fallback: string): string {
  // Only letters, digits, spaces and a few marks every file system allows.
  const base = rootText
    .replace(/[^\p{L}\p{N} ._()-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${base || fallback}.md`;
}

export function MindMapSection({
  tasksEnabled,
  onTurnIntoTasks,
}: {
  tasksEnabled: boolean;
  onTurnIntoTasks: () => void;
}) {
  const { t } = useTranslation();
  const c = useController();
  useEditorState((state) => state.selectedIds);
  useEditorState((state) => state.sceneVersion);
  useEditorState((state) => state.mindMapNodeId);
  const map = selectedMindMap(c);

  if (!map) {
    const ids = c.state.selectedIds;
    const only = ids.length === 1 && ids[0] ? c.get(ids[0]) : undefined;
    if (!outlineSource(only) || !only) return null;
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => turnIntoMindMap(c, only.id)}
        data-testid="whiteboard-turn-into-mindmap"
      >
        <Network aria-hidden="true" />
        {t("whiteboardEditor:mindmap.turnInto")}
      </Button>
    );
  }

  const nodeId = activeNodeId(c, map) ?? "";
  const node = map.nodes.find((entry) => entry.id === nodeId);
  const isRoot = nodeId === map.nodes[0]?.id;
  const hasChildren = map.nodes.some((entry) => entry.parentId === nodeId);
  const editable = !map.locked;
  const markdown = () => mindMapToMarkdown(map.nodes);
  const toTasks = (branch: boolean) => {
    setTopicTaskSource(c, { mapId: map.id, nodeId, branch });
    onTurnIntoTasks();
  };

  return (
    <div className="flex flex-col gap-3" data-testid="whiteboard-mindmap-panel">
      {editable && (
        <>
          <Group label={t("whiteboardEditor:mindmap.style")}>
            <Choice<MindMapStyle>
              label={t("whiteboardEditor:mindmap.style")}
              value={map.mapStyle}
              onChange={(mapStyle) => changeMindMap(c, map, { mapStyle })}
              options={MINDMAP_STYLES.map((value) => ({
                value,
                label: t(STYLE_LABELS[value]),
              }))}
            />
          </Group>
          <Group label={t("whiteboardEditor:mindmap.layout")}>
            <Choice<MindMapLayout>
              label={t("whiteboardEditor:mindmap.layout")}
              value={map.layout}
              onChange={(layout) => changeMindMap(c, map, { layout })}
              options={MINDMAP_LAYOUTS.map((value) => {
                const Icon = LAYOUT_ICONS[value];
                return {
                  value,
                  label: t(LAYOUT_LABELS[value]),
                  icon: <Icon aria-hidden="true" />,
                };
              })}
            />
          </Group>
        </>
      )}
      <Group label={t("whiteboardEditor:mindmap.topic")}>
        <div className="flex flex-wrap gap-1.5">
          {editable && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => addTopic(c, map, nodeId, "child")}
              >
                <Plus aria-hidden="true" />
                {t("whiteboardEditor:mindmap.addChild")}
              </Button>
              {!isRoot && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => addTopic(c, map, nodeId, "sibling")}
                >
                  <CornerDownRight aria-hidden="true" />
                  {t("whiteboardEditor:mindmap.addSibling")}
                </Button>
              )}
              {hasChildren && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-pressed={Boolean(node?.collapsed)}
                  onClick={() => toggleTopic(c, map, nodeId)}
                >
                  {node?.collapsed ? (
                    <ChevronsUpDown aria-hidden="true" />
                  ) : (
                    <ChevronsDownUp aria-hidden="true" />
                  )}
                  {node?.collapsed
                    ? t("whiteboardEditor:mindmap.expand")
                    : t("whiteboardEditor:mindmap.collapse")}
                </Button>
              )}
              {!isRoot && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => removeTopic(c, map, nodeId)}
                >
                  <Trash2 aria-hidden="true" />
                  {t("whiteboardEditor:mindmap.deleteTopic")}
                </Button>
              )}
            </>
          )}
          {tasksEnabled && editable && node?.text.trim() && (
            <Button size="sm" variant="outline" onClick={() => toTasks(false)}>
              <ListTodo aria-hidden="true" />
              {t("whiteboardEditor:mindmap.topicToTask")}
            </Button>
          )}
          {tasksEnabled && editable && hasChildren && (
            <Button size="sm" variant="outline" onClick={() => toTasks(true)}>
              <ListTodo aria-hidden="true" />
              {t("whiteboardEditor:mindmap.branchToTasks")}
            </Button>
          )}
        </div>
      </Group>
      <Group label={t("whiteboardEditor:mindmap.outline")}>
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void writeClipboardText(markdown()).then((ok) => {
                if (ok) toast.success(t("whiteboardEditor:mindmap.copied"));
              })
            }
          >
            <ClipboardCopy aria-hidden="true" />
            {t("whiteboardEditor:mindmap.copyMarkdown")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              download(
                markdownFileName(
                  map.nodes[0]?.text ?? "",
                  t("whiteboardEditor:mindmap.fileName"),
                ),
                `${markdown()}\n`,
              )
            }
          >
            <Download aria-hidden="true" />
            {t("whiteboardEditor:mindmap.downloadMarkdown")}
          </Button>
        </div>
      </Group>
    </div>
  );
}
