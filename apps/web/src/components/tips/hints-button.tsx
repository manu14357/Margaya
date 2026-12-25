import { Lightbulb } from "lucide-react";
import { useTranslation } from "react-i18next";
import { KbdSequence } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { shortcuts } from "@/constants/shortcuts";
import { cn } from "@/lib/cn";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { BULB_SEEN, toggleHints, useHints } from "./hints-store";

/** The bulb as a menu entry (More, Help), or null where nothing needs one. */
export function useHintsAction() {
  const { t } = useTranslation();
  const { available, on } = useHints();
  if (!available) return null;
  return {
    on,
    label: on ? t("tips:bulb.hide") : t("tips:bulb.show"),
    icon: (
      <Lightbulb
        aria-hidden
        className={cn(on && "fill-(--hint) text-(--hint-strong)")}
      />
    ),
    onSelect: toggleHints,
  };
}

/**
 * The top bar's light bulb: hints for the screen on show, off until lit and
 * only ever on for that screen. A small dot marks it until its first use.
 */
export function HintsButton() {
  const { t } = useTranslation();
  const action = useHintsAction();
  const cue = useUserPreferencesStore(
    (state) => !state.tipsOff && !state.seenTips.includes(BULB_SEEN),
  );
  if (!action) return null;
  const { on, label } = action;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t("tips:bulb.label")}
            aria-pressed={on}
            onClick={toggleHints}
            className={cn(
              "relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md outline-hidden transition-colors duration-150 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
              on
                ? "bg-(--hint-tint) text-(--hint-strong) shadow-[inset_0_0_0_1px_var(--hint-edge)] hover:bg-(--hint-tint)"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            data-slot="hints-button"
          />
        }
      >
        <Lightbulb
          aria-hidden
          className={cn("size-4", on && "fill-(--hint)")}
        />
        {cue && !on && (
          <span
            aria-hidden
            className="absolute end-1 top-1 size-1.5 rounded-full bg-(--hint) ring-2 ring-background"
            data-slot="hints-cue"
          />
        )}
      </TooltipTrigger>
      <TooltipContent>
        <span className="flex items-center gap-2">
          {label}
          <KbdSequence
            keys={[
              shortcuts.view.prefix.toUpperCase(),
              shortcuts.view.hints.toUpperCase(),
            ]}
            separator=""
          />
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
