import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

export const statement = {
  ...defaultStatements,
  // hold: put a project on hold (it takes no new time) and resume it.
  project: ["create", "read", "update", "delete", "share", "hold"],
  task: ["create", "read", "update", "delete", "assign"],
  label: ["create", "read", "update", "delete"],
  workspace: ["read", "update", "delete", "manage_settings"],
  cycle: ["create", "read", "update", "delete"],
  module: ["create", "read", "update", "delete"],
  view: ["create", "read", "update", "delete"],
  // create: submit requests; read: see the whole queue, not only your own;
  // triage: accept, decline, snooze, mark duplicate and reopen.
  intake: ["create", "read", "triage"],
  // Workspace and project analytics; viewers do not get it by default.
  analytics: ["read"],
  // update: edit pages, and lock, archive or move your own; delete: manage
  // (lock, archive, move, delete) any page you can see.
  page: ["create", "read", "update", "delete"],
  // Project whiteboards, with the same meaning as page: update edits a
  // board's content and locks or archives your own; delete manages (lock,
  // archive, trash, publish) any board you can see.
  whiteboard: ["create", "read", "update", "delete"],
  // The workspace audit log; owners and admins only by default.
  audit_log: ["read"],
  // use: AI features (only while AI is on for the instance, workspace and
  // project); manage: the workspace's AI settings, keys, caps and usage.
  ai: ["use", "manage"],
  // reopen: move a task out of a column whose project locks closed tasks
  // (approval records and lock-on-close), with a recorded reason. Owners and
  // admins only by default.
  locked_task: ["reopen"],
  // Project wallboards for wall screens. manage: create, edit and delete
  // them and issue, rotate or revoke their screen links; push: set a manual
  // number tile's value (for scripts). Owners and admins only by default.
  wallboard: ["manage", "push"],
  // The workspace's asset and location register: read the register and the
  // asset links on tasks; create and update items and link them to tasks;
  // delete items (admins and owners by default).
  asset: ["create", "read", "update", "delete"],
  // Costing app: money on projects and tasks (actual cost, budgets,
  // the cost ledger and cost exports). Owners and admins only by default.
  cost: ["read"],
  // Cost and bill rates per member, role and work center. Rates reveal pay,
  // so owners and admins only by default; manage adds, ends and removes them.
  cost_rate: ["read", "manage"],
  // Project expenses. create: submit your own (and see your own); read: see
  // everyone's; approve: approve (posts the cost), reject and void them.
  expense: ["create", "read", "approve"],
  // Quality app: nonconformance reports (NCRs). create: open one; update:
  // edit it, its affected material, links and typed actions, and delete an
  // undecided one; close: decide dispositions (the MRB right), close and
  // reopen. Owners and admins close by default.
  quality_issue: ["read", "create", "update", "close"],
  // Quality app: gauges on the asset register. read: gauge fields, status
  // and calibration history; update: set gauge fields and record
  // calibrations (owners and admins by default).
  gauge: ["read", "update"],
  // Maintenance app: orders, preventive plans, failure modes and KPIs.
  // create: raise an order (members, so anyone can report a breakdown);
  // read: see orders, plans, KPIs and the scoreboard; update: work orders
  // and edit plans; delete: delete orders and plans, manage failure modes
  // and the app's settings.
  maintenance: ["create", "read", "update", "delete"],
  // Work centers and processes. read never includes rates (those are
  // cost_rate rows); manage: create, edit, import, (de)activate and delete.
  work_center: ["read", "manage"],
  // Items app: the item master (parts, materials, tools, consumables,
  // services), revisions, categories and item links on tasks. delete:
  // delete items nobody uses (admins and owners by default).
  item: ["create", "read", "update", "delete"],
  // Items app: set an item's cost by hand and run the BOM cost roll-up.
  // Seeing any cost still needs cost:read. Admins and owners by default.
  item_cost: ["update"],
  // Items app settings: categories, release control and number mode.
  item_settings: ["manage"],
  // Items app: make methods (BOM and routing versions). read: see methods,
  // the exploded BOM and where-used; update: create and edit draft versions;
  // release: activate a version (archives the active one). Admins release.
  item_method: ["read", "update", "release"],
  // Items app: engineering change requests (a task with a change record).
  // create: raise one; read: see change requests, their diff and impact;
  // update: edit drafts and affected items, submit for review, cancel and
  // reopen; release: apply an approved change (also needs
  // item_method:release). Owners and admins release by default.
  change_request: ["create", "read", "update", "release"],
  // Inventory app: stock on hand, bins and movements. move: post receipts,
  // shipments, transfers and put-aways; count: run stock counts; adjust:
  // correct stock by hand, scrap, void and post counts (owners and admins by
  // default).
  stock: ["read", "move", "count", "adjust"],
  // Purchasing app: suppliers, their contacts and supplier items. approve:
  // mark a supplier approved or blocked (owners and admins by default).
  supplier: ["create", "read", "update", "delete", "approve"],
  // Purchasing app: purchase orders. receive: book received goods; release:
  // send an order out and amend a released one; close: short-close, reopen
  // and cancel. Owners and admins release and close by default. Prices show
  // to people with update or cost:read only.
  purchase_order: [
    "create",
    "read",
    "update",
    "delete",
    "release",
    "receive",
    "close",
  ],
  // Purchasing app: requests for quote and supplier quotes. send: share a
  // request with suppliers by link and award a quote (owners and admins).
  rfq: ["create", "read", "update", "delete", "send"],
  // Production app: work orders. update: edit, pause, resume and rank them,
  // and override a check with a reason; report: start, stop and finish
  // operations and log quantities, steps and material on the floor;
  // complete: finish and reopen; close: settle the rest of the cost; cancel:
  // stop for good. Owners and admins close and cancel by default. Costs need
  // cost:read.
  work_order: [
    "create",
    "read",
    "update",
    "release",
    "report",
    "complete",
    "close",
    "cancel",
    "supervise",
  ],
  // Production app: step-by-step instructions. run: go through one and
  // answer its checks; manage: write, publish and archive (owners and admins
  // by default).
  work_instruction: ["read", "run", "manage"],
  // Lots app: batches and serial units. update: numbers, dates, properties,
  // split and merge; hold: hold, release and reject; recall: run a recall
  // and hold everything it finds (owners and admins by default).
  lot: ["read", "update", "hold", "recall"],
  // Customers, shared by the Sales and Service apps. share: make and turn
  // off the customer's portal link, and mark files "share with customer".
  customer: ["create", "read", "update", "delete", "share"],
  // Prices, totals and margins of quotes, orders and price lists. Without it
  // the same screens show quantities only. Margins also need cost:read.
  // update: edit price lists and their prices (owners and admins by default).
  sales_price: ["read", "update"],
  // Sales app. send: send a quote, record its answer and turn it into an
  // order; confirm: confirm an order and put it on the way; close: close,
  // cancel and reopen orders. Owners and admins close by default.
  sales_quote: ["create", "read", "update", "delete", "send"],
  sales_order: ["create", "read", "update", "delete", "confirm", "close"],
  // Invoices are money owed: owners and admins only by default. send: send,
  // mark paid and void.
  sales_invoice: ["create", "read", "update", "send"],
  // Service app. dispatch: plan who goes where and when; bill: estimates,
  // what a job costs the customer, and its draft invoice.
  service_job: ["create", "read", "update", "delete", "dispatch", "bill"],
  service_unit: ["create", "read", "update", "delete"],
  service_return: ["create", "read", "update", "delete"],
  // People app. people: profiles, departments and shifts; attendance: other
  // people's clock times; time_week: approve and reopen weeks. A person
  // always sees their own, and a manager their own people's.
  people: ["read", "update"],
  skill: ["read", "update"],
  attendance: ["read", "update"],
  time_week: ["approve"],
  // Holidays, site calendars and work center hours.
  calendar: ["manage"],
  // Scheduling app. update: run and publish plans, pin and reorder.
  schedule: ["read", "update"],
  // read: what each machine does now and did (the Machines tab, the state
  // on work centers, MCP and API keys); manage: machine sources, their keys,
  // and time no one has claimed.
  machine_signal: ["read", "manage"],
  // Material planning. update: expected demand and planning settings; run:
  // start a planning run; apply: turn suggestions into orders or dismiss them.
  planning: ["read", "update", "run", "apply"],
  // Supplier bills and the three-way match. Money: owners and admins only by
  // default. approve: approve a bill for payment; void: void or reopen one.
  supplier_bill: ["create", "read", "update", "approve", "void"],
  // Pricing rules on quotes and orders, and project budgets. Money: owners and
  // admins only by default.
  pricing_rule: ["read", "update"],
  budget: ["read", "update"],
  // Controlled documents. approve: release a revision and retire the last.
  controlled_document: ["create", "read", "update", "approve", "delete"],
  // The quality risk register.
  risk: ["create", "read", "update", "delete"],
  // Inspection plans, sampling rules and control plans.
  inspection_plan: ["read", "update"],
  // Configurable products: their options, rules and the results they give.
  configurator: ["read", "update"],
  // Label and document templates, printers and the print queue. manage: set
  // up printers and templates; read: print with them.
  printing: ["read", "manage"],
  // Training: courses, quizzes and assignments. assign: assign courses to
  // people and grant the skills a course teaches.
  training: ["create", "read", "update", "delete", "assign"],
  // Tool crib. issue: hand tools out and take them back.
  tool: ["read", "update", "issue"],
  // Suggestion box. manage: review, answer and close ideas.
  suggestion: ["create", "read", "manage"],
  // Service contracts and what they entitle a customer to.
  service_contract: ["create", "read", "update", "delete"],
} as const;

export const ac = createAccessControl(statement);

export const viewer = ac.newRole({
  ...memberAc.statements,
  project: ["read"],
  task: ["read"],
  label: ["read"],
  workspace: ["read"],
  cycle: ["read"],
  module: ["read"],
  view: ["read"],
  intake: ["create", "read"],
  page: ["read"],
  whiteboard: ["read"],
  asset: ["read"],
  quality_issue: ["read"],
  gauge: ["read"],
  maintenance: ["read"],
  work_center: ["read"],
  item: ["read"],
  item_method: ["read"],
  change_request: ["read"],
  stock: ["read"],
  supplier: ["read"],
  purchase_order: ["read"],
  work_order: ["read"],
  work_instruction: ["read"],
  lot: ["read"],
  customer: ["read"],
  sales_quote: ["read"],
  sales_order: ["read"],
  service_job: ["read"],
  service_unit: ["read"],
  service_return: ["read"],
  people: ["read"],
  skill: ["read"],
  schedule: ["read"],
  machine_signal: ["read"],
  planning: ["read"],
  controlled_document: ["read"],
  risk: ["read"],
  inspection_plan: ["read"],
  configurator: ["read"],
  printing: ["read"],
  training: ["read"],
  tool: ["read"],
  service_contract: ["read"],
});

export const member = ac.newRole({
  ...memberAc.statements,
  project: ["create", "read"],
  task: ["create", "read", "update"],
  label: ["create", "read", "update", "delete"],
  workspace: ["read"],
  cycle: ["create", "read", "update"],
  module: ["create", "read", "update"],
  view: ["create", "read", "update"],
  intake: ["create", "read", "triage"],
  analytics: ["read"],
  page: ["create", "read", "update"],
  whiteboard: ["create", "read", "update"],
  ai: ["use"],
  asset: ["create", "read", "update"],
  quality_issue: ["read", "create", "update"],
  gauge: ["read"],
  maintenance: ["create", "read", "update"],
  work_center: ["read"],
  item: ["create", "read", "update"],
  item_method: ["read", "update"],
  change_request: ["create", "read", "update"],
  stock: ["read", "move", "count"],
  supplier: ["create", "read", "update"],
  purchase_order: ["create", "read", "update", "receive"],
  rfq: ["create", "read", "update"],
  work_order: ["create", "read", "update", "release", "report", "complete"],
  work_instruction: ["read", "run"],
  lot: ["read", "update"],
  customer: ["create", "read", "update"],
  sales_price: ["read"],
  sales_quote: ["create", "read", "update", "send"],
  sales_order: ["create", "read", "update", "confirm"],
  service_job: ["create", "read", "update"],
  service_unit: ["create", "read", "update"],
  service_return: ["create", "read", "update"],
  people: ["read"],
  skill: ["read"],
  schedule: ["read"],
  machine_signal: ["read"],
  planning: ["read"],
  controlled_document: ["create", "read", "update"],
  risk: ["create", "read", "update"],
  inspection_plan: ["read"],
  configurator: ["read"],
  printing: ["read"],
  training: ["read"],
  tool: ["read", "issue"],
  suggestion: ["create", "read"],
  service_contract: ["read"],
});

export const admin = ac.newRole({
  ...adminAc.statements,
  project: ["create", "read", "update", "delete", "share", "hold"],
  task: ["create", "read", "update", "delete", "assign"],
  label: ["create", "read", "update", "delete"],
  workspace: ["read", "update", "manage_settings"],
  cycle: ["create", "read", "update", "delete"],
  module: ["create", "read", "update", "delete"],
  view: ["create", "read", "update", "delete"],
  intake: ["create", "read", "triage"],
  analytics: ["read"],
  page: ["create", "read", "update", "delete"],
  whiteboard: ["create", "read", "update", "delete"],
  audit_log: ["read"],
  ai: ["use", "manage"],
  locked_task: ["reopen"],
  wallboard: ["manage", "push"],
  asset: ["create", "read", "update", "delete"],
  quality_issue: ["read", "create", "update", "close"],
  gauge: ["read", "update"],
  cost: ["read"],
  cost_rate: ["read", "manage"],
  expense: ["create", "read", "approve"],
  maintenance: ["create", "read", "update", "delete"],
  work_center: ["read", "manage"],
  item: ["create", "read", "update", "delete"],
  item_cost: ["update"],
  item_settings: ["manage"],
  item_method: ["read", "update", "release"],
  change_request: ["create", "read", "update", "release"],
  stock: ["read", "move", "count", "adjust"],
  supplier: ["create", "read", "update", "delete", "approve"],
  purchase_order: [
    "create",
    "read",
    "update",
    "delete",
    "release",
    "receive",
    "close",
  ],
  rfq: ["create", "read", "update", "delete", "send"],
  work_order: [
    "create",
    "read",
    "update",
    "release",
    "report",
    "complete",
    "close",
    "cancel",
    "supervise",
  ],
  work_instruction: ["read", "run", "manage"],
  lot: ["read", "update", "hold", "recall"],
  customer: ["create", "read", "update", "delete", "share"],
  sales_price: ["read", "update"],
  sales_quote: ["create", "read", "update", "delete", "send"],
  sales_order: ["create", "read", "update", "delete", "confirm", "close"],
  sales_invoice: ["create", "read", "update", "send"],
  service_job: ["create", "read", "update", "delete", "dispatch", "bill"],
  service_unit: ["create", "read", "update", "delete"],
  service_return: ["create", "read", "update", "delete"],
  people: ["read", "update"],
  skill: ["read", "update"],
  attendance: ["read", "update"],
  time_week: ["approve"],
  calendar: ["manage"],
  schedule: ["read", "update"],
  machine_signal: ["read", "manage"],
  planning: ["read", "update", "run", "apply"],
  supplier_bill: ["create", "read", "update", "approve", "void"],
  pricing_rule: ["read", "update"],
  budget: ["read", "update"],
  controlled_document: ["create", "read", "update", "approve", "delete"],
  risk: ["create", "read", "update", "delete"],
  inspection_plan: ["read", "update"],
  configurator: ["read", "update"],
  printing: ["read", "manage"],
  training: ["create", "read", "update", "delete", "assign"],
  tool: ["read", "update", "issue"],
  suggestion: ["create", "read", "manage"],
  service_contract: ["create", "read", "update", "delete"],
});

export const owner = ac.newRole({
  ...ownerAc.statements,
  project: ["create", "read", "update", "delete", "share", "hold"],
  task: ["create", "read", "update", "delete", "assign"],
  label: ["create", "read", "update", "delete"],
  workspace: ["read", "update", "delete", "manage_settings"],
  cycle: ["create", "read", "update", "delete"],
  module: ["create", "read", "update", "delete"],
  view: ["create", "read", "update", "delete"],
  intake: ["create", "read", "triage"],
  analytics: ["read"],
  page: ["create", "read", "update", "delete"],
  whiteboard: ["create", "read", "update", "delete"],
  audit_log: ["read"],
  ai: ["use", "manage"],
  locked_task: ["reopen"],
  wallboard: ["manage", "push"],
  asset: ["create", "read", "update", "delete"],
  quality_issue: ["read", "create", "update", "close"],
  gauge: ["read", "update"],
  cost: ["read"],
  cost_rate: ["read", "manage"],
  expense: ["create", "read", "approve"],
  maintenance: ["create", "read", "update", "delete"],
  work_center: ["read", "manage"],
  item: ["create", "read", "update", "delete"],
  item_cost: ["update"],
  item_settings: ["manage"],
  item_method: ["read", "update", "release"],
  change_request: ["create", "read", "update", "release"],
  stock: ["read", "move", "count", "adjust"],
  supplier: ["create", "read", "update", "delete", "approve"],
  purchase_order: [
    "create",
    "read",
    "update",
    "delete",
    "release",
    "receive",
    "close",
  ],
  rfq: ["create", "read", "update", "delete", "send"],
  work_order: [
    "create",
    "read",
    "update",
    "release",
    "report",
    "complete",
    "close",
    "cancel",
    "supervise",
  ],
  work_instruction: ["read", "run", "manage"],
  lot: ["read", "update", "hold", "recall"],
  customer: ["create", "read", "update", "delete", "share"],
  sales_price: ["read", "update"],
  sales_quote: ["create", "read", "update", "delete", "send"],
  sales_order: ["create", "read", "update", "delete", "confirm", "close"],
  sales_invoice: ["create", "read", "update", "send"],
  service_job: ["create", "read", "update", "delete", "dispatch", "bill"],
  service_unit: ["create", "read", "update", "delete"],
  service_return: ["create", "read", "update", "delete"],
  people: ["read", "update"],
  skill: ["read", "update"],
  attendance: ["read", "update"],
  time_week: ["approve"],
  calendar: ["manage"],
  schedule: ["read", "update"],
  machine_signal: ["read", "manage"],
  planning: ["read", "update", "run", "apply"],
  supplier_bill: ["create", "read", "update", "approve", "void"],
  pricing_rule: ["read", "update"],
  budget: ["read", "update"],
  controlled_document: ["create", "read", "update", "approve", "delete"],
  risk: ["create", "read", "update", "delete"],
  inspection_plan: ["read", "update"],
  configurator: ["read", "update"],
  printing: ["read", "manage"],
  training: ["create", "read", "update", "delete", "assign"],
  tool: ["read", "update", "issue"],
  suggestion: ["create", "read", "manage"],
  service_contract: ["create", "read", "update", "delete"],
});

// A guest reaches only the projects they are added to, and nothing else in
// the workspace: the API fences that (apps/api/src/project/visibility.ts), so
// no statement here can widen it. Inside a project their project role caps
// these rights, so a guest added as viewer only reads and one added as member
// can also add and edit tasks and comment. It holds no settings, invitation or
// member rights, and stays static so it can't be edited into a wider role.
export const guest = ac.newRole({
  project: ["read"],
  task: ["create", "read", "update"],
  label: ["read"],
  cycle: ["read"],
  module: ["read"],
  view: ["read"],
  page: ["read"],
  whiteboard: ["read"],
});

export const builtInRoles = { guest, viewer, member, admin, owner } as const;

export type BuiltInRoleName = keyof typeof builtInRoles;

export const GUEST_ROLE = "guest";

/** Whether a stored role ("a" or "a,b") makes its holder a guest. */
export function isGuestRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return role.split(",").some((name) => name.trim() === GUEST_ROLE);
}

// Default-role names that the API seeds per workspace. These ARE editable in
// the UI (their permissions live as rows in `workspace_role`), but their names
// are reserved and the rows are auto-created on workspace creation /
// backfilled at boot. `owner` is intentionally NOT in this list because it
// stays a true static role on the better-auth side.
export const DEFAULT_ROLE_NAMES = ["viewer", "member", "admin"] as const;
export type DefaultRoleName = (typeof DEFAULT_ROLE_NAMES)[number];

function toMutablePayload(
  statements: Record<string, readonly string[]>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [resource, actions] of Object.entries(statements)) {
    out[resource] = [...actions];
  }
  return out;
}

// Plain JSON-serializable permission payloads for the seeded default roles.
// Mirrors each role's `.statements` (including better-auth's organization/
// member/team/invitation/ac defaults) so a workspace_role row that uses one
// of these has parity with the prior static definition.
export const defaultRolePayloads: Record<
  DefaultRoleName,
  Record<string, string[]>
> = {
  viewer: toMutablePayload(viewer.statements),
  member: toMutablePayload(member.statements),
  admin: toMutablePayload(admin.statements),
};

export type PermissionStatements = Record<string, readonly string[]>;

/** Every action granted by any of the sets (a member may hold "a,b" roles). */
export function mergeStatements(
  ...sets: PermissionStatements[]
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const set of sets) {
    for (const [resource, actions] of Object.entries(set)) {
      const merged = new Set([...(out[resource] ?? []), ...actions]);
      out[resource] = [...merged];
    }
  }
  return out;
}

/**
 * The role ceiling for invitations: a role is within yours when every
 * resource action it grants is one your own role grants too. Built-in and
 * custom roles follow the same rule, so an edited `member` row that gains an
 * action an admin lacks is above that admin. Owners and instance admins skip
 * the check entirely (the caller decides that).
 */
export function grantsWithin(
  candidate: PermissionStatements,
  ceiling: PermissionStatements,
): boolean {
  for (const [resource, actions] of Object.entries(candidate)) {
    const allowed = ceiling[resource] ?? [];
    for (const action of actions) {
      if (!allowed.includes(action)) return false;
    }
  }
  return true;
}

// ---- Areas and role templates (the roles editor) ----------------------------

/** The groups the roles editor shows, in order. */
export const PERMISSION_AREAS = [
  "work",
  "make",
  "stock",
  "buy",
  "sell",
  "quality",
  "maintenance",
  "people",
  "admin",
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export type ResourceArea = {
  area: PermissionArea;
  /**
   * The apps (keys of @margaya/apps) the resource belongs to. The editor
   * hides it while none of them is on, unless "Show all" is picked. Empty:
   * always shown.
   */
  apps: readonly string[];
};

const area = (name: PermissionArea, ...apps: string[]): ResourceArea => ({
  area: name,
  apps,
});

export const resourceAreas: Record<keyof typeof statement, ResourceArea> = {
  organization: area("admin"),
  member: area("admin"),
  invitation: area("admin"),
  team: area("admin"),
  ac: area("admin"),
  workspace: area("admin"),
  audit_log: area("admin"),
  project: area("work"),
  task: area("work"),
  label: area("work"),
  cycle: area("work"),
  module: area("work"),
  view: area("work"),
  intake: area("work"),
  analytics: area("work"),
  page: area("work"),
  whiteboard: area("work"),
  ai: area("work"),
  locked_task: area("work"),
  wallboard: area("work"),
  asset: area("work"),
  cost: area("work", "costing"),
  cost_rate: area("work", "costing"),
  expense: area("work", "costing"),
  item: area("make", "items"),
  item_cost: area("make", "items"),
  item_settings: area("make", "items"),
  item_method: area("make", "items"),
  change_request: area("make", "items"),
  work_order: area("make", "production"),
  work_instruction: area("make", "production"),
  work_center: area("make", "production", "maintenance", "scheduling"),
  schedule: area("make", "scheduling"),
  calendar: area("make", "scheduling", "production", "people"),
  stock: area("stock", "inventory"),
  lot: area("stock", "lots"),
  supplier: area("buy", "purchasing"),
  purchase_order: area("buy", "purchasing"),
  rfq: area("buy", "purchasing"),
  customer: area("sell", "sales", "service"),
  sales_price: area("sell", "sales", "service"),
  sales_quote: area("sell", "sales"),
  sales_order: area("sell", "sales"),
  sales_invoice: area("sell", "sales", "service"),
  service_job: area("sell", "service"),
  service_unit: area("sell", "service"),
  service_return: area("sell", "service"),
  quality_issue: area("quality", "quality"),
  gauge: area("quality", "quality"),
  maintenance: area("maintenance", "maintenance"),
  machine_signal: area("maintenance", "maintenance"),
  people: area("people", "people"),
  skill: area("people", "people"),
  attendance: area("people", "people"),
  time_week: area("people", "people"),
  planning: area("make", "planning"),
  supplier_bill: area("buy", "purchasing"),
  pricing_rule: area("sell", "sales"),
  budget: area("work", "costing"),
  controlled_document: area("quality", "quality"),
  risk: area("quality", "quality"),
  inspection_plan: area("quality", "quality"),
  configurator: area("make", "items"),
  printing: area("admin"),
  training: area("people", "training"),
  tool: area("maintenance", "maintenance"),
  suggestion: area("people", "people"),
  service_contract: area("sell", "service"),
};

/** A resource's area; one the vocabulary doesn't know is admin. */
export function areaOfResource(resource: string): ResourceArea {
  return Object.hasOwn(resourceAreas, resource)
    ? resourceAreas[resource as keyof typeof statement]
    : { area: "admin", apps: [] };
}

export const ROLE_TEMPLATE_KEYS = [
  "planner",
  "operator",
  "warehouse",
  "buyer",
  "sales",
  "technician",
  "quality_inspector",
  "finance",
  "plant_manager",
] as const;
export type RoleTemplateKey = (typeof ROLE_TEMPLATE_KEYS)[number];

export type RoleTemplate = {
  key: RoleTemplateKey;
  /** The role name the editor suggests (role names are lowercase). */
  roleName: string;
  permissions: Record<string, string[]>;
};

// Everyone on a template role works on tasks in the projects they can see.
const TEMPLATE_WORK = {
  ...memberAc.statements,
  workspace: ["read"],
  project: ["read"],
  task: ["create", "read", "update"],
  label: ["read"],
  cycle: ["read"],
  module: ["read"],
  view: ["create", "read", "update"],
  intake: ["create", "read"],
  page: ["read"],
  whiteboard: ["read"],
  asset: ["read"],
  // Approved procedures are for everyone who works by them.
  controlled_document: ["read"],
  // Everyone clocks in, takes the courses they are assigned, prints labels
  // and can send in an idea.
  people: ["read"],
  training: ["read"],
  printing: ["read"],
  suggestion: ["create", "read"],
  // As a Member has it. Nothing shows until the server, the workspace, the
  // app and the project have AI on, and a shared device never gets it.
  ai: ["use"],
} satisfies PermissionStatements;

/** Every action of the resource, as the vocabulary lists them. */
const all = <R extends keyof typeof statement>(resource: R) => [
  ...statement[resource],
];

const templatePermissions: Record<RoleTemplateKey, PermissionStatements> = {
  // Plans the work: orders, the schedule and working hours.
  planner: {
    ...TEMPLATE_WORK,
    analytics: ["read"],
    item: ["read"],
    item_method: ["read"],
    change_request: ["read"],
    work_order: ["create", "read", "update", "release"],
    work_instruction: ["read"],
    work_center: ["read"],
    schedule: ["read", "update"],
    calendar: ["manage"],
    stock: ["read"],
    lot: ["read"],
    // Applying a planned order for a bought item creates its purchase order.
    purchase_order: ["create", "read"],
    sales_order: ["read"],
    maintenance: ["read"],
    machine_signal: ["read"],
    skill: ["read"],
    planning: all("planning"),
  },
  // Runs work on the floor.
  operator: {
    ...TEMPLATE_WORK,
    item: ["read"],
    item_method: ["read"],
    work_order: ["read", "report"],
    work_instruction: ["read", "run"],
    work_center: ["read"],
    schedule: ["read"],
    stock: ["read", "move"],
    lot: ["read"],
    // Recording a reading on an inspection lot needs both.
    quality_issue: ["read", "create"],
    inspection_plan: ["read"],
    gauge: ["read"],
    maintenance: ["create", "read"],
    machine_signal: ["read"],
    skill: ["read"],
    tool: ["read", "issue"],
  },
  // Receives, moves, counts and ships stock.
  warehouse: {
    ...TEMPLATE_WORK,
    item: ["read"],
    stock: ["read", "move", "count"],
    lot: ["read", "update"],
    supplier: ["read"],
    purchase_order: ["read", "receive"],
    // Shipping an order needs confirm; receiving finished goods, complete.
    sales_order: ["read", "confirm"],
    customer: ["read"],
    work_order: ["read", "complete"],
    work_center: ["read"],
    quality_issue: ["read", "create"],
  },
  // Buys from suppliers.
  buyer: {
    ...TEMPLATE_WORK,
    item: ["read"],
    // Receiving on a purchase order moves stock when Inventory is on.
    stock: ["read", "move"],
    lot: ["read"],
    work_order: ["read"],
    quality_issue: ["read"],
    supplier: ["create", "read", "update"],
    purchase_order: all("purchase_order"),
    rfq: all("rfq"),
    planning: ["read", "apply"],
  },
  // Sells: customers, price lists, quotes and orders.
  sales: {
    ...TEMPLATE_WORK,
    item: ["read"],
    // Shipping an order moves stock when Inventory is on.
    stock: ["read", "move"],
    work_order: ["read"],
    // The delivery date check and what is ready to ship.
    planning: ["read"],
    customer: ["create", "read", "update", "share"],
    sales_price: ["read", "update"],
    sales_quote: all("sales_quote"),
    sales_order: ["create", "read", "update", "confirm"],
    sales_invoice: ["read"],
    service_job: ["read"],
    service_unit: ["read"],
  },
  // Repairs at customers and in the plant.
  technician: {
    ...TEMPLATE_WORK,
    item: ["read"],
    stock: ["read", "move"],
    customer: ["read"],
    service_job: ["create", "read", "update"],
    service_unit: ["create", "read", "update"],
    service_return: ["create", "read", "update"],
    service_contract: ["read"],
    tool: ["read", "issue"],
    maintenance: ["create", "read", "update"],
    work_center: ["read"],
    machine_signal: ["read"],
    skill: ["read"],
  },
  // Inspects, opens and decides NCRs, holds lots, calibrates gauges.
  quality_inspector: {
    ...TEMPLATE_WORK,
    item: ["read"],
    item_method: ["read"],
    change_request: ["create", "read"],
    work_order: ["read"],
    work_center: ["read"],
    stock: ["read"],
    lot: ["read", "hold"],
    supplier: ["read"],
    purchase_order: ["read"],
    quality_issue: all("quality_issue"),
    gauge: all("gauge"),
    inspection_plan: all("inspection_plan"),
    controlled_document: ["create", "read", "update"],
    risk: ["create", "read", "update"],
  },
  // Bills customers, checks and approves supplier bills, watches costs.
  finance: {
    ...TEMPLATE_WORK,
    analytics: ["read"],
    customer: ["read"],
    supplier: ["read"],
    item: ["read"],
    stock: ["read"],
    work_order: ["read"],
    purchase_order: ["read"],
    sales_price: ["read"],
    sales_order: ["read"],
    sales_invoice: all("sales_invoice"),
    supplier_bill: all("supplier_bill"),
    cost: ["read"],
    budget: ["read"],
    expense: ["read", "approve"],
    service_job: ["read", "bill"],
    service_contract: ["read"],
  },
  // Runs the plant: every plant right, but not the workspace's members,
  // roles, settings, rates or invoices.
  plant_manager: {
    ...TEMPLATE_WORK,
    project: ["create", "read", "update"],
    // Writes in the projects they run, as any member does.
    page: ["create", "read", "update"],
    whiteboard: ["create", "read", "update"],
    analytics: ["read"],
    wallboard: ["manage"],
    cost: ["read"],
    budget: all("budget"),
    item: all("item"),
    item_cost: all("item_cost"),
    // Item and change request categories: the app's settings, not the
    // workspace's.
    item_settings: all("item_settings"),
    item_method: all("item_method"),
    change_request: all("change_request"),
    work_order: all("work_order"),
    work_instruction: all("work_instruction"),
    work_center: all("work_center"),
    schedule: all("schedule"),
    calendar: all("calendar"),
    stock: all("stock"),
    lot: all("lot"),
    supplier: all("supplier"),
    purchase_order: all("purchase_order"),
    rfq: all("rfq"),
    customer: ["read"],
    sales_order: ["read"],
    service_job: ["read"],
    quality_issue: all("quality_issue"),
    gauge: all("gauge"),
    maintenance: all("maintenance"),
    machine_signal: all("machine_signal"),
    skill: all("skill"),
    attendance: ["read"],
    time_week: all("time_week"),
    planning: all("planning"),
    controlled_document: all("controlled_document"),
    risk: all("risk"),
    inspection_plan: all("inspection_plan"),
    configurator: all("configurator"),
    training: all("training"),
    tool: all("tool"),
    suggestion: all("suggestion"),
  },
};

const TEMPLATE_ROLE_NAMES: Record<RoleTemplateKey, string> = {
  planner: "planner",
  operator: "operator",
  warehouse: "warehouse",
  buyer: "buyer",
  sales: "sales",
  technician: "technician",
  quality_inspector: "quality inspector",
  finance: "finance",
  plant_manager: "plant manager",
};

/**
 * Starting points for a custom role. "New role from template" fills the
 * editor with one; what is saved is a normal custom role, so no template is
 * ever a built-in role and nothing has to be backfilled.
 */
export const roleTemplates: readonly RoleTemplate[] = ROLE_TEMPLATE_KEYS.map(
  (key) => ({
    key,
    roleName: TEMPLATE_ROLE_NAMES[key],
    permissions: toMutablePayload(templatePermissions[key]),
  }),
);
