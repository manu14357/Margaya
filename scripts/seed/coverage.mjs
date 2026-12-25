// Does every screen have something to show? One line per tab of every
// module, and per screen of the work side, with the list it loads. After a
// seed, `pnpm db:seed --check` reads each of them and counts the rows.
// coverage.test.mjs fails when a module gets a tab that is missing here.

import { rowsOf } from "./lib/client.mjs";
import { day, mondayOffset } from "./lib/dates.mjs";

const month = () => ({ from: day(-31), to: day(31) });
const past = () => ({ from: day(-31), to: day(0) });
const week = () => ({
  from: day(mondayOffset(0)),
  to: day(mondayOffset(0) + 6),
});

/** [tab, path after the module's root, query, list key, who looks] */
const TABS = {
  quality: [
    "/quality/workspace/:ws",
    ["issues", "/issues"],
    ["actions", "/actions"],
    ["inspections", "/inspection-lots", { status: "all" }],
    ["inspections", "/inspection-plans"],
    ["documents", "/controlled-documents"],
    ["risks", "/risks"],
    ["risks", "/fmeas"],
    ["suppliers", "/scars"],
    ["suppliers", "/supplier-scorecard"],
    ["spc", "/spc"],
    ["gauges", "/gauges"],
    ["gauges", "/calibrations", past],
    ["dashboard", "/dashboard"],
  ],
  maintenance: [
    "/maintenance/workspace/:ws",
    ["orders", "/orders", { status: "all" }],
    ["plans", "/plans"],
    ["workCenters", "/work-centers"],
    ["machines", "/machine-signals/:ws/machines"],
    ["processes", "/processes"],
    ["failureModes", "/failure-modes"],
    ["tools", "/tools"],
    ["tools", "/tools/out"],
    ["kpis", "/kpis"],
    ["oee", "/oee"],
  ],
  costing: [
    "/costing/workspace/:ws",
    ["projects", "/projects"],
    ["expenses", "/expenses"],
    ["rates", "/rates"],
    ["rates", "/exchange-rates"],
    ["variance", "/finance/workspace/:ws/price-variance"],
    ["valuation", "/finance/workspace/:ws/valuation"],
    ["exports", "/exports"],
    ["billing", "/customers/:ws/customers"],
  ],
  items: [
    "/items/workspace/:ws",
    ["items", ""],
    ["categories", "/categories"],
    ["changes", "/change-request/workspace/:ws", { stage: "all" }],
    ["files", "/workspace/:ws/files"],
    ["drawings", "/drawings/workspace/:ws"],
  ],
  configurator: [
    "/configurator/:ws",
    ["families", "/families"],
    ["materials", "/materials"],
    ["substances", "/substances"],
    ["reviews", "/ebom-reviews"],
  ],
  inventory: [
    "/inventory/:ws",
    ["stock", "/stock"],
    ["documents", "/documents"],
    ["picking", "/picking-lists"],
    ["movements", "/stock/movements"],
    ["counts", "/counts"],
    ["locations", "/locations"],
    ["units", "/units"],
    ["kanban", "/kanban"],
  ],
  purchasing: [
    "/purchasing/:ws",
    ["orders", "/orders"],
    ["returns", "/returns"],
    ["requests", "/requests", { status: "all" }],
    ["suppliers", "/suppliers", { status: "all" }],
    ["quotes", "/rfqs"],
    ["quotes", "/quotes"],
    ["bills", "/finance/workspace/:ws/bills"],
    ["dashboard", "/dashboard"],
  ],
  lots: ["/lots/:ws", ["lots", "/lots"], ["recalls", "/recalls"]],
  production: [
    "/production/:ws",
    ["orders", "/orders"],
    ["queue", "/floor/queue"],
    ["batches", "/batches"],
    ["requests", "/material-requests"],
    ["instructions", "/work-instructions/:ws/instructions"],
    ["dashboard", "/dashboard"],
    ["dashboard", "/dashboard/work-in-progress"],
    ["analysis", "/analysis/time"],
  ],
  sales: [
    "/sales/:ws",
    ["orders", "/orders"],
    ["quotes", "/quotes"],
    ["invoices", "/invoices"],
    ["customers", "/customers/:ws/customers", { status: "all" }],
    ["pipeline", "/pipeline", { outcome: "all" }],
    ["prices", "/customers/:ws/price-lists"],
    ["prices", "/finance/workspace/:ws/pricing-rules"],
    ["dashboard", "/dashboard"],
  ],
  service: [
    "/service/:ws",
    ["jobs", "/jobs"],
    ["dispatch", "/dispatch"],
    ["units", "/units"],
    ["contracts", "/contracts"],
    ["plans", "/plans"],
    ["returns", "/returns"],
    ["customers", "/customers/:ws/customers"],
    ["invoices", "/sales/:ws/invoices"],
  ],
  scheduling: [
    "/scheduling/:ws",
    [
      "timeline",
      "/plan",
      () => ({
        from: new Date().toISOString(),
        to: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      }),
      "operations",
    ],
    ["board", "/floor"],
    ["staffing", "/staffing", week, "assignments"],
    [
      "capacity",
      "/capacity",
      () => ({ from: day(mondayOffset(0)) }),
      "workCenters",
    ],
  ],
  people: [
    "/people/:ws",
    ["people", "/people"],
    ["skills", "/skills"],
    ["skills", "/skills/expiring"],
    ["absences", "/absences", month, "absences"],
    ["attendance", "/attendance", past, "entries"],
    ["weeks", "/weeks", () => ({ weekStart: day(mondayOffset(-1)) }), "people"],
    ["contractors", "/contractors"],
    ["suggestions", "/suggestions", { scope: "all" }],
  ],
  planning: [
    "/planning/:ws",
    ["worklist", "/actions"],
    ["planned", "/planned-orders"],
    ["grids", "/grid", { kind: "make" }],
    ["forecast", "/forecast"],
    ["outbound", "/outbound", { days: 60 }],
    ["runs", "/runs"],
  ],
  training: [
    "/training/:ws",
    ["courses", "/courses"],
    ["my", "/my", {}, "assignments", "hana"],
  ],
};

/** Screens that belong to no module. `:web` is the website project. */
const SCREENS = [
  ["projects", "/project", { workspaceId: ":ws" }],
  ["project.cycles", "/cycle/project/:web", { view: "all" }],
  ["project.modules", "/module/project/:web"],
  ["project.pages", "/page/project/:web"],
  ["project.intake", "/intake/project/:fac"],
  ["project.updates", "/project-update/project/:npd"],
  ["project.inspections", "/inspection/project/:mnt/runs"],
  ["project.automations", "/automation-rule/:app"],
  ["project.wallboards", "/wallboard/project/:plant"],
  ["project.trash", "/trash/project/:web/tasks"],
  ["project.trash", "/trash/project/:web/pages"],
  ["project.trash", "/trash/project/:web/whiteboards"],
  ["views", "/view", { workspaceId: ":ws" }],
  ["whiteboards", "/whiteboard/workspace/:ws", {}],
  ["page collections", "/page-collection/workspace/:ws"],
  ["inbox", "/notification/inbox", { workspaceId: ":ws" }],
  [
    "approvals",
    "/task-approval/mine",
    { workspaceId: ":ws", filter: "awaiting" },
  ],
  ["drafts", "/task-draft", { workspaceId: ":ws" }],
  ["stickies", "/sticky", { workspaceId: ":ws" }],
  ["quick links", "/quick-link", { workspaceId: ":ws" }],
  ["favorites", "/favorite", { workspaceId: ":ws" }],
  ["recent", "/recent-visit", { workspaceId: ":ws" }],
  ["assets", "/asset-register/workspace/:ws"],
  ["reports", "/analytics-report", { workspaceId: ":ws" }],
  ["archives", "/archive/project", { workspaceId: ":ws" }],
  ["trash.projects", "/trash/projects", { workspaceId: ":ws" }],
  ["settings.sites", "/workspace/:ws/sites"],
  ["settings.groups", "/workspace/:ws/groups"],
  ["settings.approvals", "/workspace/:ws/approval-policies"],
  ["settings.automation", "/workspace-automation/:ws"],
  ["settings.printing", "/printing/workspace/:ws/label-templates"],
  ["settings.printing", "/printing/workspace/:ws/printers"],
  ["settings.shared-devices", "/shared-device/workspace/:ws"],
  ["settings.operators", "/floor-operator/workspace/:ws"],
  ["settings.audit-log", "/audit-log", { workspaceId: ":ws" }],
];

/** The tabs a module's list covers, for the test. */
export const COVERED = Object.fromEntries(
  Object.entries(TABS).map(([module, [, ...rows]]) => [
    module,
    [...new Set(rows.map(([tab]) => tab))],
  ]),
);

function checks() {
  const all = SCREENS.map(([screen, path, query, key]) => ({
    group: "work",
    screen,
    path,
    query,
    key,
  }));
  for (const [module, [root, ...rows]] of Object.entries(TABS)) {
    for (const [tab, path, query, key, who] of rows) {
      const own = /^\/[a-z-]+\/(workspace\/)?:ws/.test(path);
      all.push({
        group: module,
        screen: tab,
        path: own ? path : root + path,
        query,
        key,
        who,
      });
    }
  }
  return all;
}

export async function checkCoverage(ctx) {
  const ids = { ws: ctx.id };
  for (const key of ["web", "fac", "npd", "mnt", "app", "plant"]) {
    ids[key] = ctx.find(`project.${key}`)?.id;
  }
  const fill = (text) =>
    String(text).replace(
      /:(ws|web|fac|npd|mnt|app|plant)\b/g,
      (_, key) => ids[key],
    );
  return ctx.all(
    checks().map((check) => async () => {
      const query = Object.fromEntries(
        Object.entries(
          typeof check.query === "function"
            ? check.query()
            : (check.query ?? {}),
        ).map(([key, value]) => [key, fill(value)]),
      );
      const row = {
        group: check.group,
        screen: check.screen,
        path: check.path,
        count: 0,
      };
      try {
        const answer = await ctx
          .as(check.who ?? "elena")
          .get(fill(check.path), query);
        row.count = count(answer, check.key);
      } catch (error) {
        row.reason = error.message;
      }
      row.missing = row.count === 0;
      return row;
    }),
    4,
  );
}

/** Rows of the list; for a dashboard, how many of its lists are not empty. */
function count(answer, key) {
  if (key) return rowsOf(answer, key).length;
  if (Array.isArray(answer)) return answer.length;
  const lists = Object.values(answer ?? {}).filter(Array.isArray);
  return Math.max(0, ...lists.map((list) => list.length));
}

export function printCoverage(rows, log) {
  log("\nWhat the screens show now");
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group).push(row);
  }
  for (const [group, list] of groups) {
    const parts = new Map();
    for (const row of list)
      parts.set(row.screen, [...(parts.get(row.screen) ?? []), row.count]);
    log(
      `  ${group.padEnd(12)} ${[...parts].map(([screen, counts]) => `${screen} ${counts.join("+")}`).join(", ")}`,
    );
  }
  const missing = rows.filter((row) => row.missing);
  if (missing.length === 0) return log(`  All ${rows.length} lists have rows.`);
  log(`\n  Empty (${missing.length} of ${rows.length}):`);
  for (const row of missing)
    log(
      `    ${row.group}.${row.screen} ${row.path}${row.reason ? `: ${row.reason}` : ""}`,
    );
}
