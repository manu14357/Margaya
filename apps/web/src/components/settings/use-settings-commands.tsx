import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import type { PaletteActionItem } from "@/components/command-palette/palette-types";
import { searchSettings } from "./settings-catalog";
import { useSettingsCatalog } from "./use-settings-catalog";

/** At most this many settings pages show among the palette's results. */
export const PALETTE_SETTINGS_LIMIT = 8;

/**
 * Every settings page as a command-palette entry, found by its name, its
 * group and its search words (the same search as Settings itself). Empty
 * until something is typed, so the palette's first screen stays short.
 */
export function useSettingsCommands(term: string): PaletteActionItem[] {
  const navigate = useNavigate();
  const { groups } = useSettingsCatalog();
  return useMemo(
    () =>
      searchSettings(groups, term)
        .slice(0, PALETTE_SETTINGS_LIMIT)
        .map((entry) => {
          const Icon = entry.icon;
          return {
            value: `settings-page:${entry.group}:${entry.id}`,
            label: entry.label,
            hint: entry.groupLabel,
            icon: <Icon aria-hidden className="size-4 opacity-72" />,
            onRun: () => void navigate({ to: entry.to }),
          };
        }),
    [groups, term, navigate],
  );
}
