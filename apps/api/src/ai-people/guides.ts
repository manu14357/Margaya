// Which guide belongs to which page of the web app. The web names a page by
// its key ("sales.quotes", "settings.printing"); the longest known start of
// the key wins, so a new tab still finds its module's guide.

const F = "core/functional/";
const M = "core/manufacturing/";

export const PAGE_GUIDES: Readonly<Record<string, string>> = {
  items: `${M}items`,
  "items.changes": `${M}engineering-changes`,
  configurator: `${M}configurator-and-engineering`,
  inventory: `${M}inventory`,
  "inventory.count": `${M}inventory-counts-and-scanning`,
  "inventory.counts": `${M}inventory-counts-and-scanning`,
  "inventory.scan": `${M}inventory-counts-and-scanning`,
  lots: `${M}lots`,
  maintenance: `${M}maintenance`,
  people: `${M}people`,
  "people.clock": `${M}attendance-and-weeks`,
  "people.attendance": `${M}attendance-and-weeks`,
  "people.weeks": `${M}attendance-and-weeks`,
  training: `${M}training`,
  production: `${M}production`,
  "production.floor": `${M}production-floor`,
  "production.operation": `${M}production-floor`,
  "production.run": `${M}production-floor`,
  "production.instruction": `${M}work-instructions`,
  "production.instructions": `${M}work-instructions`,
  purchasing: `${M}purchasing`,
  "purchasing.quote": `${M}supplier-quotes`,
  "purchasing.quotes": `${M}supplier-quotes`,
  "purchasing.rfq": `${M}supplier-quotes`,
  "purchasing.rfqs": `${M}supplier-quotes`,
  quality: `${M}quality`,
  sales: `${M}sales`,
  "sales.customer": `${M}customers`,
  "sales.customers": `${M}customers`,
  service: `${M}service`,
  scheduling: `${M}scheduling`,
  planning: `${M}planning`,
  costing: `${M}costing`,
  assets: `${F}assets-and-locations`,
  home: `${F}home`,
  myWork: `${F}your-work`,
  inbox: `${F}inbox`,
  projects: `${F}create-workspace-and-project`,
  whiteboard: `${F}whiteboards`,
  whiteboards: `${F}whiteboards`,
  page: `${F}pages`,
  pages: `${F}pages`,
  task: `${F}plan-and-execute-tasks`,
  board: `${F}plan-and-execute-tasks`,
  backlog: `${F}backlog-planning`,
  inspection: `${F}inspections`,
  inspections: `${F}inspections`,
  apps: `${F}extensions`,
  settings: `${F}settings-overview`,
  "settings.agents": `${F}ai-agents`,
  "settings.ai": `${F}ai-setup`,
  "settings.ai-governance": `${F}ai-governance`,
  "settings.ai-memory": `${F}ai-skills-and-memory`,
  "settings.ai-skills": `${F}ai-skills-and-memory`,
  "settings.approvals": `${F}approval-policies`,
  "settings.audit-log": `${F}audit-log`,
  "settings.automation": `${F}workspace-automation`,
  "settings.backups": `${F}workspace-backup`,
  "settings.exports": `${F}export-workspace`,
  "settings.extensions": `${F}extensions`,
  "settings.getStarted": `${F}get-started-checklist`,
  "settings.groups": `${F}workspace-groups`,
  "settings.labelDesigner": `${M}labels-and-printers`,
  "settings.labels": `${F}manage-workspace-labels`,
  "settings.notifications": `${F}account-notifications`,
  "settings.numbering": `${M}app-records`,
  "settings.oauthApps": `${F}oauth-apps`,
  "settings.printing": `${M}labels-and-printers`,
  "settings.roles": `${F}who-can-do-what`,
  "settings.security": `${F}account-security`,
  "settings.shared-devices": `${M}shared-devices`,
  "settings.signInSecurity": `${F}sign-in-security`,
  "settings.signatures": `${M}electronic-signatures`,
  "settings.sites": `${M}inventory`,
  "settings.trash": `${F}trash-and-restore`,
  "settings.units": `${M}items`,
  "settings.webhooks": `${F}webhooks`,
};

export function guideOf(page: string | undefined): string | null {
  let key = page ?? "";
  while (key) {
    // A module's own settings page ("settings.costing") is in its guide.
    const guide =
      PAGE_GUIDES[key] ??
      (key.startsWith("settings.")
        ? PAGE_GUIDES[key.slice("settings.".length)]
        : undefined);
    if (guide) return guide;
    const dot = key.lastIndexOf(".");
    key = dot < 0 ? "" : key.slice(0, dot);
  }
  return null;
}
