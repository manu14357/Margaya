import type { PagePanel } from "@/types/page";

// Below the lg breakpoint the side panel is a sheet over the page, and a
// version preview needs the page: the sheet closes once a version is picked
// there, and closing it keeps the preview. From lg up the docked History
// panel stays open beside the preview.

type PanelSearch = {
  panel: PagePanel | undefined;
  version: string | undefined;
};

/** The panel shown, given the search's panel and the previewed version. */
export function shownPanel(
  isWide: boolean,
  panel: PagePanel | undefined,
  versionId: string | undefined,
): PagePanel | undefined {
  return versionId && isWide ? "history" : panel;
}

/** Picking a version (or "Current version") in the History list. */
export function onVersionPicked(
  isWide: boolean,
  version: string | undefined,
): PanelSearch {
  return { panel: isWide || !version ? "history" : undefined, version };
}

/** Switching tabs or closing the panel. */
export function onPanelChanged(
  isWide: boolean,
  next: PagePanel | undefined,
  versionId: string | undefined,
): PanelSearch {
  return { panel: next, version: !isWide && !next ? versionId : undefined };
}

/** The panel toggle in the header. */
export function onPanelToggled(
  isWide: boolean,
  shown: PagePanel | undefined,
  versionId: string | undefined,
): PanelSearch {
  if (!isWide && versionId) {
    return { panel: shown ? undefined : "history", version: versionId };
  }
  return { panel: shown ? undefined : "outline", version: undefined };
}
