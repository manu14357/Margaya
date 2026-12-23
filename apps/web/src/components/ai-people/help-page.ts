import { activeTab, tipPage } from "@/components/tips/tip-pages";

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
  if (page.key !== "settings") return page.key;
  // A project's settings carry its id, which is not a word of ours.
  const [, name] =
    /\/settings\/(?:account|workspace|instance)\/([a-z][a-z-]*)\/?$/.exec(
      pathname,
    ) ?? [];
  return name ? `settings.${name}` : "settings";
}
