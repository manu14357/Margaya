import { ChevronDown } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { ToolbarButton } from "@/components/ui/toolbar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// The buttons of the board's tool dock. The dock sits at the bottom of the
// board, so tooltips and option popovers open upwards.

export const BUTTON_CLASS =
  "relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground disabled:pointer-events-none disabled:opacity-40 sm:size-8 pointer-coarse:size-11 motion-reduce:transition-none";

export const CHEVRON_CLASS =
  "relative inline-flex h-9 w-4 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent sm:h-8 pointer-coarse:h-11 pointer-coarse:w-11 motion-reduce:transition-none";

export const DOCK_SIDE = "top" as const;

/** A tool button with its name and first shortcut in the tooltip. */
export function DockButton({
  label,
  shortcut,
  keyShortcuts,
  pressed,
  onClick,
  testId,
  children,
}: {
  label: string;
  /** Shown in the tooltip, as the user types it. */
  shortcut?: string | null;
  /** `aria-keyshortcuts` value. */
  keyShortcuts?: string;
  pressed?: boolean;
  onClick: () => void;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ToolbarButton
            aria-label={label}
            aria-pressed={pressed}
            aria-keyshortcuts={keyShortcuts || undefined}
            className={BUTTON_CLASS}
            onClick={onClick}
            data-testid={testId}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={DOCK_SIDE} className="flex items-center gap-2">
        {label}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A tool with options: the button uses the tool as last set up, and its
 * chevron (or a second press of the active tool) opens the options. A narrow
 * dock has no chevron: the second press is the way in, and a corner mark on
 * the button says it has options.
 */
export function DockSplitButton({
  label,
  shortcut,
  keyShortcuts,
  pressed,
  onPress,
  optionsLabel,
  optionsShortcut,
  optionsKeyShortcuts,
  open,
  onOpenChange,
  compact,
  testId,
  optionsTestId,
  icon,
  children,
}: {
  label: string;
  shortcut?: string | null;
  keyShortcuts?: string;
  pressed: boolean;
  onPress: () => void;
  optionsLabel: string;
  optionsShortcut?: string | null;
  optionsKeyShortcuts?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  compact: boolean;
  testId?: string;
  optionsTestId?: string;
  icon: ReactNode;
  /** The options popover's content. */
  children: ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement | null>(null);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <span ref={anchor} className="inline-flex items-center">
        <Tooltip>
          <TooltipTrigger
            render={
              <ToolbarButton
                aria-label={label}
                aria-pressed={pressed}
                aria-keyshortcuts={keyShortcuts || undefined}
                className={BUTTON_CLASS}
                onClick={() => {
                  if (pressed) onOpenChange(true);
                  else onPress();
                }}
                data-testid={testId}
              />
            }
          >
            {icon}
            {compact && (
              <span
                aria-hidden="true"
                data-testid={optionsTestId && `${optionsTestId}-mark`}
                className="pointer-events-none absolute end-1 bottom-1 size-1.5 border-current border-e border-b opacity-60"
              />
            )}
          </TooltipTrigger>
          <TooltipContent side={DOCK_SIDE} className="flex items-center gap-2">
            {label}
            {shortcut && <Kbd>{shortcut}</Kbd>}
          </TooltipContent>
        </Tooltip>
        {!compact && (
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={
                    <ToolbarButton
                      aria-label={optionsLabel}
                      aria-keyshortcuts={optionsKeyShortcuts || undefined}
                      className={CHEVRON_CLASS}
                      data-testid={optionsTestId}
                    />
                  }
                />
              }
            >
              <ChevronDown className="size-3" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent
              side={DOCK_SIDE}
              className="flex items-center gap-2"
            >
              {optionsLabel}
              {optionsShortcut && <Kbd>{optionsShortcut}</Kbd>}
            </TooltipContent>
          </Tooltip>
        )}
      </span>
      <PopoverPopup
        side={DOCK_SIDE}
        align="center"
        sideOffset={8}
        anchor={anchor}
        className="max-h-[min(36rem,var(--available-height))]"
      >
        {children}
      </PopoverPopup>
    </Popover>
  );
}
