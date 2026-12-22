// Which page a path is, for page tours. A page key names one screen; module
// pages with tabs ("tabbed") add the open tab, read from the tab row, so
// each tab has its own short tour (production.orders, sales.quotes …).

export type TipPage = { key: string; tabbed: boolean };

const WS = "/dashboard/workspace/[^/]+";
const PROJECT = `${WS}/project/[^/]+`;
const ID = "[^/]+";

/** Module index pages: one tour per tab. */
const MODULES = [
  "items",
  "inventory",
  "lots",
  "maintenance",
  "production",
  "purchasing",
  "quality",
  "sales",
  "service",
  "people",
  "training",
  "scheduling",
  "planning",
  "costing",
] as const;

/** Detail and side pages of the modules, then the work pages. */
const PAGES: readonly [string, string][] = [
  [`${WS}/items/item/${ID}`, "items.item"],
  [`${WS}/configurator`, "configurator"],
  [`${WS}/inventory/counts/${ID}`, "inventory.count"],
  [`${WS}/inventory/documents/${ID}`, "inventory.document"],
  [`${WS}/inventory/locations/${ID}`, "inventory.bin"],
  [`${WS}/inventory/scan`, "inventory.scan"],
  [`${WS}/lots/lot/${ID}`, "lots.lot"],
  [`${WS}/lots/recalls/${ID}`, "lots.recall"],
  [`${WS}/maintenance/orders/${ID}`, "maintenance.order"],
  [`${WS}/maintenance/plans/${ID}`, "maintenance.plan"],
  [`${WS}/maintenance/request`, "maintenance.request"],
  [`${WS}/maintenance/scoreboard`, "maintenance.scoreboard"],
  [`${WS}/maintenance/tools/${ID}`, "maintenance.tool"],
  [`${WS}/maintenance/work-centers/${ID}`, "maintenance.workCenter"],
  [`${WS}/people/clock`, "people.clock"],
  [`${WS}/people/person/${ID}`, "people.person"],
  [`${WS}/people/skills/${ID}`, "people.skill"],
  [`${WS}/people/contractors/${ID}`, "people.contractor"],
  [`${WS}/training/courses/${ID}`, "training.course"],
  [`${WS}/training/learn/${ID}`, "training.learn"],
  [`${WS}/production/floor`, "production.floor"],
  [`${WS}/production/floor/operations/${ID}`, "production.operation"],
  [`${WS}/production/floor/runs/${ID}`, "production.run"],
  [`${WS}/production/floor/units/${ID}`, "production.unit"],
  [`${WS}/production/instructions/${ID}`, "production.instruction"],
  [`${WS}/production/orders/${ID}`, "production.order"],
  [`${WS}/inventory/units/${ID}`, "inventory.unit"],
  [`${WS}/purchasing/returns/${ID}`, "purchasing.return"],
  [`${WS}/purchasing/orders/${ID}`, "purchasing.order"],
  [`${WS}/purchasing/bills/${ID}`, "purchasing.bill"],
  [`${WS}/read-document/${ID}`, "readDocument"],
  [`${WS}/purchasing/quotes/${ID}`, "purchasing.quote"],
  [`${WS}/purchasing/rfqs/${ID}`, "purchasing.rfq"],
  [`${WS}/purchasing/suppliers/${ID}`, "purchasing.supplier"],
  [`${WS}/quality/gauges/${ID}`, "quality.gauge"],
  [`${WS}/quality/issues/${ID}`, "quality.issue"],
  [`${WS}/quality/plans/${ID}`, "quality.plan"],
  [`${WS}/quality/lots/${ID}`, "quality.lot"],
  [`${WS}/quality/control-plans/${ID}`, "quality.controlPlan"],
  [`${WS}/quality/documents/${ID}`, "quality.document"],
  [`${WS}/quality/risks/${ID}`, "quality.risk"],
  [`${WS}/quality/fmea/${ID}`, "quality.fmea"],
  [`${WS}/quality/scars/${ID}`, "quality.scar"],
  [`${WS}/sales/customers/${ID}`, "sales.customer"],
  [`${WS}/sales/invoices/${ID}`, "sales.invoice"],
  [`${WS}/sales/orders/${ID}`, "sales.order"],
  [`${WS}/sales/price-lists/${ID}`, "sales.priceList"],
  [`${WS}/sales/quotes/${ID}`, "sales.quote"],
  [`${WS}/service/contracts/${ID}`, "service.contract"],
  [`${WS}/service/customers/${ID}`, "sales.customer"],
  [`${WS}/service/floor`, "service.floor"],
  [`${WS}/service/floor/jobs/${ID}`, "service.floorJob"],
  [`${WS}/service/invoices/${ID}`, "sales.invoice"],
  [`${WS}/service/jobs/${ID}`, "service.job"],
  [`${WS}/service/returns/${ID}`, "service.return"],
  [`${WS}/service/units/${ID}`, "service.unit"],
  [`${WS}/costing/project/${ID}`, "costing.project"],
  [`${WS}/assets`, "assets"],
  [`${WS}/assets/${ID}`, "assets.asset"],
  [WS, "home"],
  [`${WS}/my-work`, "myWork"],
  [`${WS}/inbox`, "inbox"],
  [`${WS}/projects`, "projects"],
  [`${WS}/whiteboards`, "whiteboards"],
  [`${WS}/page-collections/${ID}`, "pages"],
  [`${WS}/task/${ID}`, "task"],
  [`${PROJECT}/board`, "board"],
  [`${PROJECT}/backlog`, "backlog"],
  [`${PROJECT}/task/${ID}`, "task"],
  [`${PROJECT}/pages`, "pages"],
  [`${PROJECT}/pages/${ID}`, "page"],
  [`${PROJECT}/whiteboards`, "whiteboards"],
  [`${PROJECT}/whiteboards/${ID}`, "whiteboard"],
  [`${PROJECT}/inspections`, "inspections"],
  [`${PROJECT}/inspections/${ID}`, "inspection"],
  // Extensions, groups and the Get started checklist (before the
  // generic settings entry).
  [`${PROJECT}/apps`, "apps"],
  ["/dashboard/settings/workspace/groups", "settings.groups"],
  ["/dashboard/settings/workspace/get-started", "settings.getStarted"],
  ["/dashboard/settings/workspace/extensions", "settings.extensions"],
  ["/dashboard/settings/workspace/automation", "settings.automation"],
  ["/dashboard/settings/workspace/sign-in-security", "settings.signInSecurity"],
  ["/dashboard/settings/workspace/oauth-apps", "settings.oauthApps"],
  // Printing and electronic signatures.
  ["/dashboard/settings/workspace/printing", "settings.printing"],
  [
    `/dashboard/settings/workspace/printing/labels/${ID}`,
    "settings.labelDesigner",
  ],
  ["/dashboard/settings/workspace/signatures", "settings.signatures"],
];

const COMPILED = [
  ...MODULES.map(
    (module) =>
      [new RegExp(`^${WS}/${module}$`), { key: module, tabbed: true }] as const,
  ),
  ...PAGES.map(
    ([pattern, key]) =>
      [new RegExp(`^${pattern}$`), { key, tabbed: false }] as const,
  ),
  [
    /^\/dashboard\/settings(\/.*)?$/,
    { key: "settings", tabbed: false },
  ] as const,
];

/** The page a path shows, or null when it has no tours (sign-in, setup). */
export function tipPage(pathname: string): TipPage | null {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  if (path === "/dashboard/workspace/create") return null;
  for (const [pattern, page] of COMPILED) {
    if (pattern.test(path)) return page;
  }
  return null;
}

/** The tab row's open tab on this screen, if it has one. */
export function activeTab(root: ParentNode = document): string | null {
  const tab = root.querySelector<HTMLElement>(
    '[data-slot="view-tabs"] [role="tab"][aria-selected="true"]',
  );
  return tab?.closest<HTMLElement>("[data-view-tab]")?.dataset.viewTab ?? null;
}
