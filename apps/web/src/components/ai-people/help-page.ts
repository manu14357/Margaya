import { activeTab, tipPage } from "@/components/tips/tip-pages";

/** Settings pages the API knows by our key, not by their address. */
const KEYED_SETTINGS = new Set([
  "settings.getStarted",
  "settings.labelDesigner",
  "settings.oauthApps",
  "settings.signInSecurity",
]);

/**
 * The name the API knows a page by ("sales.quotes", "settings.printing"), so
 * help starts from that page's own guide. Never an id or anything typed.
 */
export function helpPage(
  pathname: string,
  tab: string | null = activeTab(),
): string | undefined {
  const page = tipPage(pathname);
  if (!page) return undefined;
  if (page.tabbed) return tab ? `${page.key}.${tab}` : page.key;
  if (!page.key.startsWith("settings") || KEYED_SETTINGS.has(page.key)) {
    return page.key;
  }
  // A project's settings carry its id, which is not a word of ours.
  const [, name] =
    /\/settings\/(?:account|workspace|instance)\/([a-z][a-z-]*)\/?$/.exec(
      pathname,
    ) ?? [];
  return name ? `settings.${name}` : "settings";
}
