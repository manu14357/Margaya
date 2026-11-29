import { FRAME_PRESETS, type FramePresetId } from "@margaya/whiteboard";
import { Frame } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  MenuItem,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "@/components/ui/menu";
import { DockSplitButton } from "./dock-button";
import type { ToolId } from "./tools";
import { useController, useEditorState } from "./use-editor";

// The frame tool with its sizes: pick a preset (square, slide, A4, phone)
// before drawing, and a click places a frame of that size while a drag keeps
// its proportions; "custom" draws any size.

export const FRAME_PRESET_LABEL_KEYS: Record<FramePresetId | "custom", string> =
  {
    custom: "whiteboardEditor:frame.presetCustom",
    square: "whiteboardEditor:frame.presetSquare",
    standard: "whiteboardEditor:frame.presetStandard",
    wide: "whiteboardEditor:frame.presetWide",
    a4Portrait: "whiteboardEditor:frame.presetA4Portrait",
    a4Landscape: "whiteboardEditor:frame.presetA4Landscape",
    mobile: "whiteboardEditor:frame.presetMobile",
  };

const CHOICES: readonly (FramePresetId | "custom")[] = [
  "custom",
  ...FRAME_PRESETS.map((preset) => preset.id),
];

/** A small outline of the preset's proportions (custom shows a dashed box). */
function PresetShape({ id }: { id: FramePresetId | "custom" }) {
  const preset = FRAME_PRESETS.find((entry) => entry.id === id);
  const scale = preset ? 16 / Math.max(preset.width, preset.height) : 1;
  const width = preset ? Math.max(4, preset.width * scale) : 14;
  const height = preset ? Math.max(4, preset.height * scale) : 10;
  return (
    <span
      aria-hidden="true"
      className="flex size-5 shrink-0 items-center justify-center"
    >
      <span
        className={
          preset
            ? "rounded-[2px] border-[1.5px] border-current"
            : "rounded-[2px] border-[1.5px] border-current border-dashed"
        }
        style={{ width, height }}
      />
    </span>
  );
}

export function FramePicker({ onPick }: { onPick: (tool: ToolId) => void }) {
  const { t } = useTranslation();
  const c = useController();
  const current = useEditorState((state) => state.framePreset);
  return (
    <section
      className="flex w-60 flex-col gap-0.5 p-1"
      aria-label={t("whiteboardEditor:tools.frameOptions")}
      data-testid="whiteboard-frame-picker"
    >
      {CHOICES.map((id) => {
        const preset = FRAME_PRESETS.find((entry) => entry.id === id);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={current === id}
            onClick={() => {
              c.update((state) =>
                state.framePreset === id
                  ? state
                  : { ...state, framePreset: id },
              );
              onPick("frame");
            }}
            className="flex h-9 items-center gap-2 rounded-lg px-2 text-start text-muted-foreground text-sm outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground pointer-coarse:h-11 motion-reduce:transition-none"
            data-testid={`whiteboard-frame-preset-${id}`}
          >
            <PresetShape id={id} />
            <span className="flex-1 truncate">
              {t(FRAME_PRESET_LABEL_KEYS[id])}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {preset
                ? t("whiteboardEditor:frame.sizeValue", {
                    width: preset.width,
                    height: preset.height,
                  })
                : t("whiteboardEditor:frame.drawAnySize")}
            </span>
          </button>
        );
      })}
    </section>
  );
}

/**
 * The frame tool inside a menu (the phone dock's "More tools"): a submenu
 * with the same sizes, so a phone can pick a preset before drawing too.
 */
export function FrameToolSubmenu({
  label,
  onPick,
}: {
  label: string;
  onPick: (tool: ToolId) => void;
}) {
  const { t } = useTranslation();
  const c = useController();
  const current = useEditorState((state) => state.framePreset);
  return (
    <MenuSub>
      <MenuSubTrigger data-testid="whiteboard-tool-frame">
        <Frame aria-hidden="true" />
        {label}
      </MenuSubTrigger>
      <MenuSubPopup
        aria-label={t("whiteboardEditor:tools.frameOptions")}
        data-testid="whiteboard-frame-picker"
      >
        {CHOICES.map((id) => (
          <MenuItem
            key={id}
            aria-current={current === id || undefined}
            className="aria-[current]:font-medium"
            onClick={() => {
              c.update((state) =>
                state.framePreset === id
                  ? state
                  : { ...state, framePreset: id },
              );
              onPick("frame");
            }}
            data-testid={`whiteboard-frame-preset-${id}`}
          >
            <PresetShape id={id} />
            {t(FRAME_PRESET_LABEL_KEYS[id])}
          </MenuItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}

/** The dock's frame button: draws frames; its options pick the size. */
export function FrameToolButton({
  compact,
  label,
  shortcut,
  onPick,
}: {
  compact: boolean;
  label: string;
  shortcut: string | null;
  onPick: (tool: ToolId) => void;
}) {
  const { t } = useTranslation();
  const tool = useEditorState((state) => state.tool);
  const [open, setOpen] = useState(false);
  return (
    <DockSplitButton
      label={label}
      shortcut={shortcut}
      keyShortcuts="F"
      pressed={tool === "frame"}
      onPress={() => onPick("frame")}
      optionsLabel={t("whiteboardEditor:tools.frameOptions")}
      open={open}
      onOpenChange={setOpen}
      compact={compact}
      testId="whiteboard-tool-frame"
      optionsTestId="whiteboard-frame-options-trigger"
      icon={<Frame className="size-4" aria-hidden="true" />}
    >
      <FramePicker
        onPick={(picked) => {
          onPick(picked);
          setOpen(false);
        }}
      />
    </DockSplitButton>
  );
}
