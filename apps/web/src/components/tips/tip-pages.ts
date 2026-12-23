import { TIP_SETS } from "./tip-sets";

// Which screen a path is, for hints. A page key names one screen; pages with
// tabs ("tabbed") add the open tab, published by the tab row, so each tab has
// hints and a bulb of its own (production.orders, sales.quotes …).

export type TipPage = {
  key: string;
  tabbed: boolean;
  /** One of several screens that share a key: each has its own bulb. */
  part?: string;
};

const WS = "/dashboard/workspace/[^/]+";
const PROJECT = `${WS}/project/[^/]+`;
const ID = "[^/]+";

/** Module index pages: hints per tab. */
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
  "configurator",
] as const;

/** Work pages whose tabs are screens of their own, with shared hints. */
const TABBED: readonly [string, string][] = [
  [`${WS}/my-work`, "myWork"],
  [`${WS}/archives`, "archives"],
  [`${WS}/profile/${ID}`, "profile"],
];

/** Detail and side pages of the modules, then the work pages. */
const PAGES: readonly [string, string][] = [
  [`${WS}/items/item/${ID}`, "items.item"],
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
  [`${WS}/quality/drawings/${ID}`, "quality.drawing"],
  [`${WS}/quality/gauges/${ID}/studies/${ID}`, "quality.study"],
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
  [`${WS}/agents`, "agents"],
  [`${WS}/ai`, "ask"],
  [`${WS}/analytics`, "analytics"],
  [`${WS}/drafts`, "drafts"],
  [`${WS}/files`, "files"],
  [`${WS}/search`, "search"],
  [`${WS}/stickies`, "stickies"],
  [`${WS}/views(?:/${ID})?`, "views"],
  ["/dashboard/invitations", "invitations"],
  // Members keeps its workspace address but is a settings page.
  [`${WS}/members`, "settings.members"],
  [`${WS}/inbox`, "inbox"],
  [`${WS}/projects`, "projects"],
  [`${WS}/whiteboards`, "whiteboards"],
  [`${WS}/page-collections/${ID}`, "pages"],
  [`${WS}/task/${ID}`, "task"],
  [`${PROJECT}/board`, "board"],
  [`${PROJECT}/backlog`, "backlog"],
  [`${PROJECT}/task/${ID}`, "task"],
  [`${PROJECT}/spreadsheet`, "spreadsheet"],
  [`${PROJECT}/calendar`, "calendar"],
  [`${PROJECT}/gantt`, "gantt"],
  [`${PROJECT}/cycles`, "cycles"],
  [`${PROJECT}/cycles/${ID}`, "cycle"],
  [`${PROJECT}/modules`, "modules"],
  [`${PROJECT}/modules/${ID}`, "module"],
  [`${PROJECT}/views`, "projectViews"],
  [`${PROJECT}/views/${ID}`, "projectView"],
  [`${PROJECT}/intake`, "intake"],
  [`${PROJECT}/updates`, "updates"],
  [`${PROJECT}/analytics`, "projectAnalytics"],
  [`${PROJECT}/archives`, "projectArchives"],
  [`${PROJECT}/pages`, "pages"],
  [`${PROJECT}/pages/${ID}`, "page"],
  [`${PROJECT}/whiteboards`, "whiteboards"],
  [`${PROJECT}/whiteboards/${ID}`, "whiteboard"],
  [`${PROJECT}/inspections`, "inspections"],
  [`${PROJECT}/inspections/${ID}`, "inspection"],
  [`${PROJECT}/apps`, "apps"],
];

/** Settings pages by address. */
const SETTINGS: readonly [string, string][] = [
  ["", "settings"],
  ["/account/information", "settings.account.information"],
  ["/account/preferences", "settings.account.preferences"],
  ["/account/notifications", "settings.account.notifications"],
  ["/account/security", "settings.account.security"],
  ["/account/developer", "settings.account.developer"],
  ["/account/slack", "settings.account.slack"],
  ["/workspace/general", "settings.general"],
  ["/workspace/get-started", "settings.getStarted"],
  ["/workspace/groups", "settings.groups"],
  ["/workspace/labels", "settings.labels"],
  ["/workspace/numbering", "settings.numbering"],
  ["/workspace/roles", "settings.roles"],
  ["/workspace/billing", "settings.billing"],
  ["/workspace/exports", "settings.exports"],
  ["/workspace/backups", "settings.backups"],
  ["/workspace/trash", "settings.trash"],
  ["/workspace/approvals", "settings.approvals"],
  ["/workspace/automation", "settings.automation"],
  ["/workspace/ai", "settings.ai"],
  ["/workspace/ai-governance", "settings.aiGovernance"],
  ["/workspace/ai-skills", "settings.aiSkills"],
  ["/workspace/ai-memory", "settings.aiMemory"],
  ["/workspace/agents", "settings.agents"],
  ["/workspace/audit-log", "settings.auditLog"],
  ["/workspace/webhooks", "settings.webhooks"],
  ["/workspace/oauth-apps", "settings.oauthApps"],
  ["/workspace/extensions", "settings.extensions"],
  ["/workspace/sign-in-security", "settings.signInSecurity"],
  ["/workspace/shared-devices", "settings.sharedDevices"],
  ["/workspace/sites", "settings.sites"],
  ["/workspace/units", "settings.units"],
  ["/workspace/slack", "settings.slack"],
  ["/workspace/signatures", "settings.signatures"],
  ["/workspace/printing", "settings.printing"],
  [`/workspace/webhooks/${ID}`, "settings.webhook"],
  [`/workspace/printing/labels/${ID}`, "settings.labelDesigner"],
  // Every module's own settings page.
  ["/workspace/([a-z]+)", "settings.module"],
  ["/projects", "settings.project"],
  [`/projects/${ID}/general`, "settings.project.general"],
  [`/projects/${ID}/features`, "settings.project.features"],
  [`/projects/${ID}/workflow`, "settings.project.workflow"],
  [`/projects/${ID}/estimates`, "settings.project.estimates"],
  [`/projects/${ID}/intake`, "settings.project.intake"],
  [`/projects/${ID}/integrations`, "settings.project.integrations"],
  [`/projects/${ID}/visibility`, "settings.project.visibility"],
  [`/projects/${ID}/inspections`, "settings.project.inspections"],
  [`/projects/${ID}/wallboards`, "settings.project.wallboards"],
  [`/projects/${ID}/trash`, "settings.project.trash"],
  ["/instance/general", "settings.instance.general"],
  ["/instance/health", "settings.instance.health"],
  ["/instance/authentication", "settings.instance.authentication"],
  ["/instance/email", "settings.instance.email"],
  ["/instance/integrations", "settings.instance.integrations"],
  ["/instance/ai", "settings.instance.ai"],
  ["/instance/workspaces", "settings.instance.workspaces"],
  ["/instance/users", "settings.instance.users"],
  ["/instance/public-boards", "settings.instance.publicBoards"],
  ["/instance/admins", "settings.instance.admins"],
  ["/instance/feedback", "settings.instance.feedback"],
];

const compile = (pattern: string, page: TipPage) =>
  [new RegExp(`^${pattern}$`), page] as const;

const COMPILED = [
  ...MODULES.map((key) => compile(`${WS}/${key}`, { key, tabbed: true })),
  ...TABBED.map(([pattern, key]) => compile(pattern, { key, tabbed: true })),
  ...PAGES.map(([pattern, key]) => compile(pattern, { key, tabbed: false })),
  ...SETTINGS.map(([pattern, key]) =>
    compile(`/dashboard/settings${pattern}`, { key, tabbed: false }),
  ),
];

/** The page a path shows, or null when it has no hints (sign-in, setup). */
export function tipPage(pathname: string): TipPage | null {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  // The form that makes a workspace is not a workspace's home.
  if (path === "/dashboard/workspace/create") return null;
  for (const [pattern, page] of COMPILED) {
    const match = pattern.exec(path);
    if (match) return match[1] ? { ...page, part: match[1] } : page;
  }
  return null;
}

/**
 * The screen a path and open tab show: `id` names it (its bulb is lit apart
 * from every other screen's), `set` its hints. Null when it has none.
 */
export function hintScreen(
  pathname: string,
  tab: string | null,
): { id: string; set: string } | null {
  const page = tipPage(pathname);
  if (!page) return null;
  const { part } = page;
  // Board and List share an address; the open tab tells them apart.
  const key = page.key === "board" && tab === "view:list" ? "list" : page.key;
  if (page.tabbed && tab) {
    const id = `${key}.${tab}`;
    if (TIP_SETS[id]) return { id, set: id };
    return TIP_SETS[key] ? { id, set: key } : null;
  }
  if (!TIP_SETS[key]) return null;
  return { id: part ? `${key}/${part}` : key, set: key };
}

/** The tab row's open tab on this screen, if it has one. */
export function activeTab(root: ParentNode = document): string | null {
  const tab = root.querySelector<HTMLElement>(
    '[data-slot="view-tabs"] [role="tab"][aria-selected="true"]',
  );
  return tab?.closest<HTMLElement>("[data-view-tab]")?.dataset.viewTab ?? null;
}
