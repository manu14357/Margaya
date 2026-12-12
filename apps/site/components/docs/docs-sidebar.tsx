import { ArrowUpRight, ChevronRight } from "lucide-react";
import {
  type DocPage,
  isNavSubgroup,
  type NavItem,
  type NavTab,
  navGroupPages,
} from "@/lib/docs/source";
import { sitePath } from "@/lib/site-url";
import { MethodBadge } from "./api-operation";
import { DocsTabIcon } from "./docs-tab-icon";

// Tabs with more groups than this (the API reference) list only the current
// group's pages; the other groups link to their first page. Every page
// carries its sidebar, so listing all ~400 endpoints would dominate its size.
const EXPANDED_GROUP_LIMIT = 12;

function NavLink({ item, page }: { item: NavItem; page: DocPage }) {
  const external = /^https?:\/\//.test(item.href);
  return (
    <a
      href={sitePath(item.href)}
      aria-current={item.id === page.id ? "page" : undefined}
      className="docs-nav-link"
      {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
    >
      {item.method ? <MethodBadge method={item.method} small /> : null}
      <span className="min-w-0 flex-1">{item.label}</span>
      {external ? (
        <ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
      ) : null}
    </a>
  );
}

/**
 * The docs tabs as a list, above the sidebar on screens where the header has
 * no room for them (and so in the phone menu, which reuses the sidebar).
 */
function DocsTabSwitcher({
  tabs,
  current,
}: {
  tabs: NavTab[];
  current: NavTab;
}) {
  return (
    <nav aria-label="Documentation sections" className="docs-tab-switcher">
      <ul className="grid gap-0.5">
        {tabs.map((entry) => (
          <li key={entry.tab}>
            <a
              href={sitePath(entry.href)}
              aria-current={entry.tab === current.tab ? "true" : undefined}
              className="docs-tab-switch-link"
            >
              <DocsTabIcon tab={entry.tab} />
              <span className="min-w-0 flex-1 truncate">{entry.tab}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The sidebar navigation for one docs tab, as server-rendered links. */
export function DocsSidebarNav({
  tab,
  page,
  tabs = [],
}: {
  tab: NavTab;
  page: DocPage;
  /** Every tab, for the switcher shown when the header hides them. */
  tabs?: NavTab[];
}) {
  const compact = tab.groups.length > EXPANDED_GROUP_LIMIT;
  return (
    <>
      {tabs.length > 1 ? <DocsTabSwitcher tabs={tabs} current={tab} /> : null}
      <nav
        aria-label="Documentation"
        className={`docs-sidebar-nav${compact ? " docs-sidebar-compact" : ""}`}
      >
        {tab.groups.map((group) => {
          const pages = navGroupPages(group);
          const current = pages.some((item) => item.id === page.id);
          if (compact && !current) {
            return (
              <a
                key={group.group}
                href={sitePath(pages[0]?.href ?? tab.href)}
                className="docs-nav-group-link"
              >
                {group.group}
              </a>
            );
          }
          return (
            <div key={group.group} className="docs-nav-group">
              <p className="docs-nav-heading">{group.group}</p>
              <ul className="docs-nav-list">
                {group.items.map((entry) =>
                  isNavSubgroup(entry) ? (
                    <li key={entry.group}>
                      <details
                        className="docs-nav-sub"
                        open={entry.items.some((item) => item.id === page.id)}
                      >
                        <summary className="docs-nav-summary">
                          <span className="min-w-0 flex-1">{entry.group}</span>
                          <ChevronRight
                            aria-hidden="true"
                            className="docs-nav-chevron"
                          />
                        </summary>
                        <ul className="docs-nav-sublist">
                          {entry.items.map((item) => (
                            <li key={item.id}>
                              <NavLink item={item} page={page} />
                            </li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  ) : (
                    <li key={entry.id}>
                      <NavLink item={entry} page={page} />
                    </li>
                  ),
                )}
              </ul>
            </div>
          );
        })}
      </nav>
    </>
  );
}
