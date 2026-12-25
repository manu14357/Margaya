import { ArrowLeft, ArrowRight } from "lucide-react";
import { type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/menu";
import { cn } from "@/lib/cn";
import { desktopPlatform, getDesktopBridge } from "@/lib/desktop";
import {
  goInHistory,
  HISTORY_MENU_LIMIT,
  historySteps,
  useDesktopHistoryStore,
} from "@/lib/desktop-history";

/**
 * Back and Forward in the desktop app's title bar, beside the command field,
 * for the places this window has been to. A right-click lists the last few
 * by name. Nothing in a browser, which has its own.
 */
export function DesktopHistoryButtons({ className }: { className?: string }) {
  const [bridge] = useState(() => getDesktopBridge());
  if (!bridge) return null;
  return (
    <HistoryButtons
      mac={desktopPlatform(bridge.platform) === "macos"}
      className={className}
    />
  );
}

function HistoryButtons({
  mac,
  className,
}: {
  mac: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields.
    <div
      role="group"
      aria-label={t("navigation:desktopWindow.history")}
      className={cn("flex shrink-0 items-center", className)}
      data-slot="desktop-history"
    >
      <HistoryButton
        direction="back"
        label={t("navigation:desktopWindow.back")}
        keys={mac ? "⌘[" : "Alt+←"}
      />
      <HistoryButton
        direction="forward"
        label={t("navigation:desktopWindow.forward")}
        keys={mac ? "⌘]" : "Alt+→"}
      />
    </div>
  );
}

function HistoryButton({
  direction,
  label,
  keys,
}: {
  direction: "back" | "forward";
  label: string;
  keys: string;
}) {
  const [anchor, setAnchor] = useState<Element | null>(null);
  const history = useDesktopHistoryStore();
  const steps = useMemo(
    () => historySteps(history, direction),
    [history, direction],
  );
  // A page left before it had loaded has no name to pick it by.
  const named = steps.filter((step) => step.title).slice(0, HISTORY_MENU_LIMIT);
  const Icon = direction === "back" ? ArrowLeft : ArrowRight;
  const disabled = steps.length === 0;

  const openMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (named.length > 0) setAnchor(event.currentTarget);
  };

  return (
    <>
      <button
        type="button"
        aria-label={label}
        // Stays focusable when it runs out, so the keyboard keeps its place.
        aria-disabled={disabled || undefined}
        title={`${label} (${keys})`}
        onClick={() => goInHistory(direction === "back" ? -1 : 1)}
        onContextMenu={openMenu}
        className="relative flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2 pointer-coarse:after:inset-x-0 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
        data-slot={`desktop-history-${direction}`}
      >
        <Icon aria-hidden className="size-4 rtl:-scale-x-100" />
      </button>
      <DropdownMenu
        open={anchor !== null}
        onOpenChange={(open) => {
          if (!open) setAnchor(null);
        }}
      >
        <DropdownMenuContent
          anchor={anchor}
          align="start"
          aria-label={label}
          className="w-72"
        >
          {named.map((step) => (
            <DropdownMenuItem
              key={step.delta}
              onClick={() => goInHistory(step.delta)}
            >
              <span className="min-w-0 truncate">{step.title}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
