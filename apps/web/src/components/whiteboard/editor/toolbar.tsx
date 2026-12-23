import type { LineRouting } from "@margaya/whiteboard";
import {
  Circle,
  CornerDownRight,
  Diamond,
  Eraser,
  FileText,
  Frame,
  Hand,
  ImageIcon,
  ImagePlus,
  ListTodo,
  type LucideIcon,
  Minus,
  MoreHorizontal,
  MousePointer2,
  MoveUpRight,
  Network,
  NotepadText,
  Pencil,
  Pin,
  Shapes,
  Spline,
  Square,
  StickyNote,
  Type,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@/components/ui/menu";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import {
  Toolbar,
  ToolbarButton,
  ToolbarSeparator,
} from "@/components/ui/toolbar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  BUTTON_CLASS,
  DOCK_SIDE,
  DockButton,
  DockSplitButton,
} from "./dock-button";
import { FrameToolButton, FrameToolSubmenu } from "./frame-picker";
import { PenToolButton } from "./pen-picker";
import { FILL_COLORS, Swatches } from "./properties-panel";
import { ShapeIcon } from "./shape-icon";
import { ShapePicker } from "./shape-picker";
import { SHAPE_LABEL_KEYS } from "./shapes";
import { currentShapeChoice, patchStyle } from "./store";
import {
  type ConnectorTool,
  isShapeTool,
  isToolAllowed,
  type ShapeChoice,
  TOOL_SHORTCUTS,
  type ToolId,
} from "./tools";
import { useController, useEditorState } from "./use-editor";

export { BUTTON_CLASS } from "./dock-button";

export const TOOL_ICONS: Record<ToolId, LucideIcon> = {
  select: MousePointer2,
  hand: Hand,
  rectangle: Square,
  diamond: Diamond,
  ellipse: Circle,
  shape: Shapes,
  arrow: MoveUpRight,
  line: Minus,
  draw: Pencil,
  text: Type,
  sticky: StickyNote,
  image: ImageIcon,
  eraser: Eraser,
  frame: Frame,
  laser: Zap,
  task: ListTodo,
  note: NotepadText,
  media: ImagePlus,
  mindmap: Network,
  pageCard: FileText,
};

/** Static label keys, one per tool (i18n keys must not be built at runtime). */
export const TOOL_LABEL_KEYS: Record<ToolId, string> = {
  select: "whiteboardEditor:tools.select",
  hand: "whiteboardEditor:tools.hand",
  rectangle: "whiteboardEditor:tools.rectangle",
  diamond: "whiteboardEditor:tools.diamond",
  ellipse: "whiteboardEditor:tools.ellipse",
  shape: "whiteboardEditor:tools.shape",
  arrow: "whiteboardEditor:tools.arrow",
  line: "whiteboardEditor:tools.line",
  draw: "whiteboardEditor:tools.draw",
  text: "whiteboardEditor:tools.text",
  sticky: "whiteboardEditor:tools.sticky",
  image: "whiteboardEditor:tools.image",
  eraser: "whiteboardEditor:tools.eraser",
  frame: "whiteboardEditor:tools.frame",
  laser: "whiteboardEditor:tools.laser",
  task: "whiteboardEditor:tools.task",
  note: "whiteboardEditor:tools.note",
  media: "whiteboardEditor:tools.media",
  mindmap: "whiteboardEditor:tools.mindmap",
  pageCard: "whiteboardEditor:tools.pageCard",
};

/**
 * A dock slot: a tool, the pen (`draw`, with its pens), the shape library
 * (`shape`) or the connectors (`connector`, arrow and line).
 */
type DockSlot = ToolId | "connector";

/** The dock, left to right, in groups. */
const DOCK_GROUPS: readonly (readonly DockSlot[])[] = [
  ["select", "hand"],
  ["note", "draw", "shape", "connector", "frame", "text", "media", "mindmap"],
];

/** On a phone the dock keeps the everyday tools and folds the rest away. */
const COMPACT_PRIMARY: readonly DockSlot[] = [
  "select",
  "hand",
  "draw",
  "note",
  "text",
  "shape",
  "connector",
];

/** Tools only the "More tools" menu offers. */
const MORE_TOOLS: readonly ToolId[] = ["sticky", "task", "pageCard", "laser"];

const ROUTING_ICONS: Record<LineRouting, LucideIcon> = {
  straight: MoveUpRight,
  curved: Spline,
  elbow: CornerDownRight,
};

const ROUTING_LABEL_KEYS: Record<LineRouting, string> = {
  straight: "whiteboardEditor:panel.routingStraight",
  curved: "whiteboardEditor:panel.routingCurved",
  elbow: "whiteboardEditor:panel.routingElbow",
};

const ROUTINGS: readonly LineRouting[] = ["straight", "curved", "elbow"];

type ToolbarProps = {
  readOnly: boolean;
  compact: boolean;
  imagesEnabled: boolean;
  tasksEnabled: boolean;
  onPick: (tool: ToolId) => void;
  onPickShape: (shape: ShapeChoice) => void;
  onToggleLock: () => void;
  /** Extra controls at the end of the bar (the AI menu). */
  extra?: React.ReactNode;
};

/** The first shortcut of a tool, as the user types it. */
function shortcutOf(tool: ToolId): string | null {
  return TOOL_SHORTCUTS[tool][0]?.toUpperCase() ?? null;
}

/**
 * The board's tool dock, at the bottom of the board: select and hand, the
 * making tools, then "More tools" and the AI menu.
 */
export function EditorToolbar({
  readOnly,
  compact,
  imagesEnabled,
  tasksEnabled,
  onPick,
  onPickShape,
  onToggleLock,
  extra,
}: ToolbarProps) {
  const { t } = useTranslation();
  const tool = useEditorState((state) => state.tool);
  const locked = useEditorState((state) => state.locked);

  const toolAvailable = (id: ToolId) => {
    if (!isToolAllowed(id, readOnly)) return false;
    if (id === "image") return imagesEnabled;
    // Page cards, like task cards, need a signed-in board with a project.
    if (id === "task" || id === "pageCard") return tasksEnabled;
    return true;
  };
  const available = (slot: DockSlot) =>
    slot === "connector" ? toolAvailable("arrow") : toolAvailable(slot);

  const renderSlot = (slot: DockSlot) => {
    if (slot === "connector")
      return (
        <ConnectorToolButton key={slot} compact={compact} onPick={onPick} />
      );
    if (slot === "shape")
      return (
        <ShapeToolButton
          key={slot}
          compact={compact}
          onPickShape={onPickShape}
        />
      );
    if (slot === "draw")
      return <PenToolButton key={slot} compact={compact} onPickTool={onPick} />;
    if (slot === "frame")
      return (
        <FrameToolButton
          key={slot}
          compact={compact}
          label={t(TOOL_LABEL_KEYS.frame)}
          shortcut={shortcutOf("frame")}
          onPick={onPick}
        />
      );
    const Icon = TOOL_ICONS[slot];
    const keys = TOOL_SHORTCUTS[slot];
    return (
      <DockButton
        key={slot}
        label={t(TOOL_LABEL_KEYS[slot])}
        shortcut={shortcutOf(slot)}
        keyShortcuts={keys.map((key) => key.toUpperCase()).join(" ")}
        pressed={tool === slot}
        onClick={() => onPick(slot)}
        testId={`whiteboard-tool-${slot}`}
      >
        <Icon className="size-4" aria-hidden="true" />
      </DockButton>
    );
  };

  const moreTools = MORE_TOOLS.filter(toolAvailable);
  const primary = compact
    ? COMPACT_PRIMARY.filter(available)
    : DOCK_GROUPS.flat().filter(available);
  const folded = compact
    ? DOCK_GROUPS.flat().filter(
        (slot): slot is ToolId =>
          slot !== "connector" &&
          slot !== "shape" &&
          slot !== "draw" &&
          available(slot) &&
          !primary.includes(slot),
      )
    : [];
  const menuTools = [...folded, ...moreTools];

  const more =
    menuTools.length > 0 || !readOnly ? (
      <MoreToolsMenu
        tools={menuTools}
        readOnly={readOnly}
        locked={locked}
        onPick={onPick}
        onToggleLock={onToggleLock}
      />
    ) : null;

  if (compact) {
    return (
      <Toolbar
        aria-label={t("whiteboardEditor:tools.label")}
        className="max-w-[calc(100vw-1rem)] gap-0.5 overflow-x-auto shadow-lg/5 pointer-coarse:gap-0"
        data-testid="whiteboard-dock"
        data-tip="whiteboard.toolbar"
      >
        {primary.map(renderSlot)}
        {more}
        {extra}
      </Toolbar>
    );
  }

  const groups = DOCK_GROUPS.map((group) => group.filter(available)).filter(
    (group) => group.length > 0,
  );
  return (
    <Toolbar
      aria-label={t("whiteboardEditor:tools.label")}
      className="gap-0.5 shadow-lg/5"
      data-testid="whiteboard-dock"
      data-tip="whiteboard.toolbar"
    >
      {groups.map((group, index) => (
        <span key={group[0]} className="contents">
          {index > 0 && (
            <ToolbarSeparator orientation="vertical" className="mx-0.5" />
          )}
          {group.map(renderSlot)}
        </span>
      ))}
      {more && (
        <>
          <ToolbarSeparator orientation="vertical" className="mx-0.5" />
          {more}
        </>
      )}
      {extra && (
        <>
          <ToolbarSeparator orientation="vertical" className="mx-0.5" />
          {extra}
        </>
      )}
    </Toolbar>
  );
}

/** "More tools": the tools the dock leaves out, and "Keep tool active". */
function MoreToolsMenu({
  tools,
  readOnly,
  locked,
  onPick,
  onToggleLock,
}: {
  tools: readonly ToolId[];
  readOnly: boolean;
  locked: boolean;
  onPick: (tool: ToolId) => void;
  onToggleLock: () => void;
}) {
  const { t } = useTranslation();
  const tool = useEditorState((state) => state.tool);
  const activeTool = tools.find((id) => id === tool);
  const ActiveIcon = activeTool ? TOOL_ICONS[activeTool] : MoreHorizontal;
  const label = t("whiteboardEditor:tools.more");
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ToolbarButton
                  aria-label={label}
                  aria-pressed={Boolean(activeTool)}
                  className={BUTTON_CLASS}
                  data-testid="whiteboard-more-tools"
                />
              }
            />
          }
        >
          <ActiveIcon className="size-4" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent side={DOCK_SIDE}>{label}</TooltipContent>
      </Tooltip>
      <MenuPopup side={DOCK_SIDE} align="end">
        {tools.map((id) => {
          const Icon = TOOL_ICONS[id];
          const shortcut = shortcutOf(id);
          if (id === "frame")
            return (
              <FrameToolSubmenu
                key={id}
                label={t(TOOL_LABEL_KEYS[id])}
                onPick={onPick}
              />
            );
          return (
            <MenuItem
              key={id}
              onClick={() => onPick(id)}
              data-testid={`whiteboard-tool-${id}`}
            >
              <Icon aria-hidden="true" />
              {t(TOOL_LABEL_KEYS[id])}
              {shortcut && <MenuShortcut>{shortcut}</MenuShortcut>}
            </MenuItem>
          );
        })}
        {!readOnly && (
          <>
            {tools.length > 0 && <MenuSeparator />}
            <MenuCheckboxItem
              checked={locked}
              onCheckedChange={onToggleLock}
              data-testid="whiteboard-tool-lock"
            >
              <span className="flex items-center gap-2">
                {/* A pin, not a padlock: the board's own lock sits in the
                    header. Checked keeps the tool active after drawing. */}
                <Pin className="size-4" aria-hidden="true" />
                {t("whiteboardEditor:tools.lock")}
                <MenuShortcut>Q</MenuShortcut>
              </span>
            </MenuCheckboxItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/**
 * The shape tool: the button draws the last shape picked, in its look, and
 * the chevron (or a second press) opens the library with the look (clean or
 * hand-drawn) and the background of new shapes.
 */
function ShapeToolButton({
  compact,
  onPickShape,
}: {
  compact: boolean;
  onPickShape: (shape: ShapeChoice) => void;
}) {
  const { t } = useTranslation();
  const c = useController();
  const tool = useEditorState((state) => state.tool);
  const choice = useEditorState(currentShapeChoice);
  const sketchy = useEditorState((state) => state.style.sketch > 0);
  const open = useEditorState((state) => state.dialog === "shapes");
  const setOpen = (next: boolean) =>
    c.update((state) =>
      next
        ? { ...state, dialog: "shapes", contextMenu: null }
        : state.dialog === "shapes"
          ? { ...state, dialog: null }
          : state,
    );
  const shift = t("whiteboardEditor:help.keys.shift");
  const libraryLabel = t("whiteboardEditor:shapes.library");
  return (
    <DockSplitButton
      // Like every split tool, a tap picks the tool with the last shape; on
      // a phone a second tap opens the library, since there is no chevron.
      label={t(SHAPE_LABEL_KEYS[choice])}
      pressed={isShapeTool(tool)}
      onPress={() => onPickShape(choice)}
      optionsLabel={libraryLabel}
      optionsShortcut={`${shift} S`}
      optionsKeyShortcuts="Shift+S"
      open={open}
      onOpenChange={setOpen}
      compact={compact}
      testId="whiteboard-tool-shape"
      optionsTestId="whiteboard-shape-picker-trigger"
      icon={<ShapeIcon shape={choice} sketchy={sketchy} />}
    >
      <div className="flex flex-col">
        <ShapeLookControls />
        <ShapePicker value={choice} onPick={onPickShape} sketchy={sketchy} />
      </div>
    </DockSplitButton>
  );
}

/** The look of new shapes: clean or hand-drawn lines, and a background. */
export function ShapeLookControls() {
  const { t } = useTranslation();
  const c = useController();
  const sketch = useEditorState((state) => state.style.sketch);
  const fillColor = useEditorState((state) => state.style.fillColor);
  const lookLabel = t("whiteboardEditor:shapes.look");
  const fillLabel = t("whiteboardEditor:panel.fill");
  return (
    <div
      className="flex w-64 flex-col gap-2 px-2 pt-2"
      data-testid="whiteboard-shape-look"
    >
      <ToggleGroup
        size="sm"
        variant="outline"
        aria-label={lookLabel}
        value={[sketch > 0 ? "sketchy" : "clean"]}
        onValueChange={(values) => {
          const next = values[0];
          if (next !== "clean" && next !== "sketchy") return;
          c.update((state) =>
            patchStyle(state, {
              // Hand-drawn keeps a roughness already chosen in the panel.
              sketch: next === "clean" ? 0 : state.style.sketch || 1,
            }),
          );
        }}
        className="w-full"
      >
        <Toggle value="clean" className="flex-1 gap-1.5 px-1.5">
          <ShapeIcon shape="roundedRectangle" />
          {t("whiteboardEditor:shapes.lookClean")}
        </Toggle>
        <Toggle value="sketchy" className="flex-1 gap-1.5 px-1.5">
          <ShapeIcon shape="roundedRectangle" sketchy />
          {t("whiteboardEditor:shapes.lookSketchy")}
        </Toggle>
      </ToggleGroup>
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-[11px] text-muted-foreground">
          {fillLabel}
        </span>
        <Swatches
          label={fillLabel}
          colors={FILL_COLORS}
          value={fillColor}
          onChange={(next) =>
            c.update((state) =>
              patchStyle(state, {
                fillColor: next,
                // A colour picked for shapes without fill must show.
                ...(next !== "transparent" && state.style.fillStyle === "none"
                  ? { fillStyle: "solid" as const }
                  : {}),
              }),
            )
          }
        />
      </div>
    </div>
  );
}

/**
 * The connector tool: the button draws the last connector (arrow or line)
 * with the last line type; C picks it, and C again cycles the line type.
 */
function ConnectorToolButton({
  compact,
  onPick,
}: {
  compact: boolean;
  onPick: (tool: ToolId) => void;
}) {
  const { t } = useTranslation();
  const tool = useEditorState((state) => state.tool);
  const connectorTool = useEditorState((state) => state.connectorTool);
  const routing = useEditorState((state) => state.style.routing);
  const [open, setOpen] = useState(false);
  const Icon = connectorTool === "line" ? Minus : ROUTING_ICONS[routing];
  return (
    <DockSplitButton
      label={t(TOOL_LABEL_KEYS[connectorTool])}
      shortcut="C"
      keyShortcuts={`C ${connectorTool === "arrow" ? "A" : "L"}`}
      pressed={tool === "arrow" || tool === "line"}
      onPress={() => onPick(connectorTool)}
      optionsLabel={t("whiteboardEditor:tools.connectorOptions")}
      open={open}
      onOpenChange={setOpen}
      compact={compact}
      testId="whiteboard-tool-connector"
      optionsTestId="whiteboard-connector-options-trigger"
      icon={<Icon className="size-4" aria-hidden="true" />}
    >
      <ConnectorPicker onPick={onPick} />
    </DockSplitButton>
  );
}

/** Which connector, and how it runs. */
export function ConnectorPicker({
  onPick,
}: {
  onPick: (tool: ToolId) => void;
}) {
  const { t } = useTranslation();
  const c = useController();
  const tool = useEditorState((state) => state.tool);
  const connectorTool = useEditorState((state) => state.connectorTool);
  const routing = useEditorState((state) => state.style.routing);
  const kinds: { id: ConnectorTool; icon: LucideIcon }[] = [
    { id: "arrow", icon: MoveUpRight },
    { id: "line", icon: Minus },
  ];
  const routingLabel = t("whiteboardEditor:panel.routing");
  return (
    <section
      className="flex w-56 flex-col gap-3 p-1"
      aria-label={t("whiteboardEditor:tools.connectorOptions")}
      data-testid="whiteboard-connector-picker"
    >
      <fieldset
        className="grid grid-cols-2 gap-1"
        aria-label={t("whiteboardEditor:tools.connector")}
      >
        {kinds.map((kind) => {
          const label = t(TOOL_LABEL_KEYS[kind.id]);
          const shortcut = shortcutOf(kind.id);
          return (
            <button
              key={kind.id}
              type="button"
              aria-pressed={connectorTool === kind.id}
              aria-label={label}
              title={shortcut ? `${label} (${shortcut})` : label}
              onClick={() => onPick(kind.id)}
              className="flex h-9 items-center justify-center gap-1.5 rounded-lg text-muted-foreground text-xs outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground pointer-coarse:h-11 motion-reduce:transition-none"
            >
              <kind.icon className="size-4" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 font-medium text-[11px] text-muted-foreground">
          {routingLabel}
        </legend>
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={routingLabel}
          value={[routing]}
          onValueChange={(values) => {
            const next = ROUTINGS.find((value) => value === values[0]);
            if (!next) return;
            c.update((state) => patchStyle(state, { routing: next }));
            if (tool !== "arrow" && tool !== "line") onPick(connectorTool);
          }}
          className="w-full"
        >
          {ROUTINGS.map((value) => {
            const RoutingIcon = ROUTING_ICONS[value];
            const label = t(ROUTING_LABEL_KEYS[value]);
            return (
              <Toggle
                key={value}
                value={value}
                aria-label={label}
                title={label}
                className="flex-1 px-1.5"
              >
                <RoutingIcon aria-hidden="true" />
              </Toggle>
            );
          })}
        </ToggleGroup>
      </fieldset>
    </section>
  );
}
