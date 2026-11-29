// Reads the board theme from the controller while rendering.
"use no memo";

import { type PenStyle, themeColor } from "@margaya/whiteboard";
import {
  Brush,
  Eraser,
  Highlighter,
  type LucideIcon,
  Pencil,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { DockSplitButton } from "./dock-button";
import { EraserOptions } from "./eraser-options";
import { PenOnlySwitch } from "./pen-only-switch";
import { inkOf, inkPatch, PEN_LABEL_KEYS, PEN_WIDTHS } from "./pens";
import {
  HIGHLIGHTER_COLORS,
  STROKE_COLORS,
  StrokeIcon,
  Swatches,
} from "./properties-panel";
import { patchStyle } from "./store";
import type { ToolId } from "./tools";
import { useController, useEditorState } from "./use-editor";

/** The icon of each pen; the dock's pen button shows the one in hand. */
export const PEN_ICONS: Record<PenStyle, LucideIcon> = {
  pen: Pencil,
  marker: Brush,
  highlighter: Highlighter,
};

const PEN_CHOICES = ["pen", "marker", "highlighter", "eraser"] as const;
type PenChoice = (typeof PEN_CHOICES)[number];

const CHOICE_SHORTCUTS: Record<PenChoice, string | null> = {
  pen: "P",
  marker: null,
  highlighter: "Shift P",
  eraser: "E",
};

/**
 * The dock's pen button: it shows the pen in hand, in its ink, and its
 * chevron (or a second press) opens the pens: pen, marker, highlighter and
 * eraser, with each pen's colours and widths. Choices are remembered.
 */
export function PenToolButton({
  compact,
  onPickTool,
}: {
  compact: boolean;
  onPickTool: (tool: ToolId) => void;
}) {
  const { t } = useTranslation();
  const c = useController();
  const tool = useEditorState((state) => state.tool);
  const penStyle = useEditorState((state) => state.penStyle);
  const style = useEditorState((state) => state.style);
  const [open, setOpen] = useState(false);
  const erasing = tool === "eraser";
  const Icon = erasing ? Eraser : PEN_ICONS[penStyle];
  const label = erasing
    ? t("whiteboardEditor:tools.eraser")
    : t(PEN_LABEL_KEYS[penStyle]);
  // Board colours follow the board theme (dark ink turns light on dark).
  const shown = themeColor(inkOf(style, penStyle).color, c.options.theme);
  return (
    <DockSplitButton
      label={label}
      shortcut={erasing ? "E" : "P"}
      keyShortcuts={erasing ? "E" : "P"}
      pressed={tool === "draw" || erasing}
      onPress={() => onPickTool("draw")}
      optionsLabel={t("whiteboardEditor:pens.options")}
      open={open}
      onOpenChange={setOpen}
      compact={compact}
      testId="whiteboard-tool-draw"
      optionsTestId="whiteboard-pen-options-trigger"
      icon={
        <span className="inline-flex flex-col items-center">
          <Icon
            className="size-4"
            aria-hidden="true"
            style={erasing ? undefined : { color: shown }}
          />
          {!erasing && (
            <span
              aria-hidden="true"
              data-testid="whiteboard-pen-ink"
              className={cn(
                "mt-0.5 block h-0.5 w-3.5 rounded-full",
                penStyle === "highlighter" && "opacity-70",
              )}
              style={{ backgroundColor: shown }}
            />
          )}
        </span>
      }
    >
      <PenPicker onPickTool={onPickTool} />
    </DockSplitButton>
  );
}

/** The pens: which one, and its ink. The eraser shows its own options. */
export function PenPicker({
  onPickTool,
}: {
  onPickTool: (tool: ToolId) => void;
}) {
  const { t } = useTranslation();
  const c = useController();
  const tool = useEditorState((state) => state.tool);
  const penStyle = useEditorState((state) => state.penStyle);
  const style = useEditorState((state) => state.style);
  const erasing = tool === "eraser";
  const current: PenChoice = erasing ? "eraser" : penStyle;
  const ink = inkOf(style, penStyle);
  const highlighting = penStyle === "highlighter";

  const choose = (choice: PenChoice) => {
    if (choice === "eraser") {
      onPickTool("eraser");
      return;
    }
    c.update((state) => ({ ...state, penStyle: choice }));
    if (tool !== "draw") onPickTool("draw");
  };
  // Picking an ink means drawing with it.
  const setInk = (next: { color?: string; width?: number }) => {
    c.update((state) => patchStyle(state, inkPatch(state.penStyle, next)));
    if (tool !== "draw") onPickTool("draw");
  };

  const choiceLabel = (choice: PenChoice) =>
    choice === "eraser"
      ? t("whiteboardEditor:tools.eraser")
      : t(PEN_LABEL_KEYS[choice]);
  const colorLabel = t("whiteboardEditor:pens.color");
  const widthLabel = t("whiteboardEditor:pens.width");

  return (
    <section
      className="flex w-60 flex-col gap-3 p-1"
      aria-label={t("whiteboardEditor:pens.options")}
      data-testid="whiteboard-pen-picker"
    >
      <fieldset
        className="grid grid-cols-4 gap-1"
        aria-label={t("whiteboardEditor:pens.label")}
      >
        {PEN_CHOICES.map((choice) => {
          const ChoiceIcon = choice === "eraser" ? Eraser : PEN_ICONS[choice];
          const shortcut = CHOICE_SHORTCUTS[choice];
          const name = choiceLabel(choice);
          return (
            <button
              key={choice}
              type="button"
              aria-pressed={current === choice}
              aria-label={name}
              aria-keyshortcuts={shortcut?.replace(" ", "+")}
              title={shortcut ? `${name} (${shortcut})` : name}
              onClick={() => choose(choice)}
              className="flex h-12 flex-col items-center justify-center gap-1 rounded-lg text-[11px] text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground pointer-coarse:h-14 motion-reduce:transition-none"
              data-pen-choice={choice}
            >
              <ChoiceIcon className="size-4" aria-hidden="true" />
              <span className="max-w-full truncate px-0.5">{name}</span>
            </button>
          );
        })}
      </fieldset>
      {erasing ? (
        <EraserOptions className="w-full border-0 p-0 shadow-none" />
      ) : (
        <>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 font-medium text-[11px] text-muted-foreground">
              {colorLabel}
            </legend>
            <Swatches
              label={colorLabel}
              colors={highlighting ? HIGHLIGHTER_COLORS : STROKE_COLORS}
              value={ink.color}
              onChange={(color) => setInk({ color })}
            />
          </fieldset>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 font-medium text-[11px] text-muted-foreground">
              {widthLabel}
            </legend>
            <div className="grid grid-cols-4 gap-1">
              {PEN_WIDTHS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={ink.width === preset.value}
                  aria-label={t(preset.labelKey)}
                  title={t(preset.labelKey)}
                  onClick={() => setInk({ width: preset.value })}
                  className="flex h-8 items-center justify-center rounded-lg border border-transparent text-foreground outline-none transition-colors duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-border aria-pressed:bg-accent pointer-coarse:h-11 motion-reduce:transition-none"
                >
                  <StrokeIcon
                    width={highlighting ? preset.icon * 1.6 : preset.icon}
                  />
                </button>
              ))}
            </div>
          </fieldset>
          <PenOnlySwitch />
        </>
      )}
    </section>
  );
}
