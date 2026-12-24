import { statement } from "@margaya/permissions";
import { auditContext } from "../audit-log/context";

// Scoped API keys (4.10). A key may be limited to reading, to chosen
// permission areas, and to chosen projects. The scope lives in the key's
// `permissions` column, which only the server can write (Better Auth refuses
// it from clients), so neither the key nor its owner's browser can widen it
// afterwards. Two marker entries sit beside the permission statements and
// are removed before any permission check:
//   "margaya:access":   ["full" | "read" | "custom"]
//   "margaya:projects": [projectId, ...]
// Keys created before scoping have no permissions and keep full access.

export const ACCESS_MARKER = "margaya:access";
export const PROJECTS_MARKER = "margaya:projects";

export const API_KEY_AREAS = [
  "project",
  "task",
  "label",
  "cycle",
  "module",
  "view",
  "intake",
  "page",
  "whiteboard",
  "analytics",
  "workspace",
  "audit_log",
  // AI features (use) and AI settings (manage); write-only: AI calls are
  // POSTs, so a read-only key never reaches them.
  "ai",
  // Wallboards: write-only. A script pushes number tile values with it;
  // creating screen links needs a signed-in session anyway.
  "wallboard",
  // The asset and location register.
  "asset",
  // Reopening locked (closed) tasks; write-only, reopening is a POST.
  "locked_task",
  // The Quality app's NCRs, and its gauges and calibrations.
  "quality_issue",
  "gauge",
  // The Maintenance app (orders, plans, KPIs) and its work centers.
  "maintenance",
  "work_center",
  // The Items app's item master (items, revisions, categories, task links).
  "item",
  // The Items app's engineering change requests.
  "change_request",
  // The Items app's make methods (BOM and routing versions).
  "item_method",
  // The Inventory app's stock, bins, documents and counts.
  "stock",
  // The Purchasing app's suppliers, orders and requests for quote.
  "supplier",
  "purchase_order",
  "rfq",
  // The Production app's work orders and work instructions.
  "work_order",
  "work_instruction",
  // The Lots app's batches, serial units, trace and recalls.
  "lot",
  // Customers, the Sales app and the Service app.
  "customer",
  "sales_quote",
  "sales_order",
  "sales_invoice",
  "service_job",
  "service_unit",
  "service_return",
  "service_contract",
  // The People and Scheduling apps.
  "people",
  "skill",
  "attendance",
  "schedule",
  // What machines do now and did. Read only: machine sources and
  // their keys are managed in the app.
  "machine_signal",
  // Material planning, controlled documents, the risk register, inspection
  // plans, configurable items, printing, training, the tool crib and the
  // suggestion box.
  "planning",
  "controlled_document",
  "risk",
  "inspection_plan",
  "configurator",
  "printing",
  "training",
  "tool",
  "suggestion",
  // Left out on purpose, so no chosen or read-only key holds them: cost,
  // cost_rate, expense, item_cost, sales_price, pricing_rule, budget and
  // supplier_bill. They are money through and through. Sales quotes, orders
  // and invoices are offered because they answer without amounts for such a
  // key: the right to see sales prices is one of those left out.
] as const;
export type ApiKeyArea = (typeof API_KEY_AREAS)[number];

export const API_KEY_ACCESS = ["full", "read", "custom"] as const;
export type ApiKeyAccess = (typeof API_KEY_ACCESS)[number];

export type AreaLevel = "read" | "write";

export const MAX_SCOPED_PROJECTS = 50;

const areaActions = statement as unknown as Record<
  ApiKeyArea,
  readonly string[]
>;

// Areas a key may only read, whatever level is asked for.
const READ_ONLY_AREAS: ReadonlySet<ApiKeyArea> = new Set(["machine_signal"]);

/** Every action of an area at a level ("write" is all of them). */
export function actionsFor(area: ApiKeyArea, level: AreaLevel): string[] {
  const all = [...(areaActions[area] ?? [])];
  return level === "write" && !READ_ONLY_AREAS.has(area)
    ? all
    : all.filter((action) => action === "read");
}

/** The stored permissions of a scope, or null for full, unlimited access. */
export function encodeScope(input: {
  access: ApiKeyAccess;
  areas?: Partial<Record<ApiKeyArea, AreaLevel>>;
  projectIds?: string[];
}): Record<string, string[]> | null {
  const projectIds = [...new Set(input.projectIds ?? [])];
  if (input.access === "full" && projectIds.length === 0) return null;

  const stored: Record<string, string[]> = {
    [ACCESS_MARKER]: [input.access],
  };
  if (input.access !== "full") {
    for (const area of API_KEY_AREAS) {
      const level = input.access === "read" ? "read" : input.areas?.[area];
      if (!level) continue;
      const actions = actionsFor(area, level);
      if (actions.length > 0) stored[area] = actions;
    }
  }
  if (projectIds.length > 0) stored[PROJECTS_MARKER] = projectIds;
  return stored;
}

export type DecodedScope = {
  access: ApiKeyAccess;
  /** Statements every request must satisfy, or null for none. */
  permissions: Record<string, string[]> | null;
  projectIds: string[] | null;
  readOnly: boolean;
};

/**
 * Splits stored permissions into statements and scope. A key whose
 * permissions predate scoping (no marker) is "custom" with those statements.
 */
export function decodeScope(
  stored: Record<string, string[]> | null,
): DecodedScope {
  if (!stored) {
    return {
      access: "full",
      permissions: null,
      projectIds: null,
      readOnly: false,
    };
  }
  const {
    [ACCESS_MARKER]: accessMarker,
    [PROJECTS_MARKER]: projects,
    ...rest
  } = stored;
  const marked = accessMarker?.[0];
  const access: ApiKeyAccess = (API_KEY_ACCESS as readonly string[]).includes(
    marked ?? "",
  )
    ? (marked as ApiKeyAccess)
    : "custom";
  const projectIds = projects && projects.length > 0 ? projects : null;
  return {
    access,
    permissions: access === "full" ? null : rest,
    projectIds,
    readOnly: access === "read",
  };
}

/**
 * Takes projects out of a stored scope. Null when the key isn't limited to any
 * of them. "no-projects-left" when nothing would remain: the key must go,
 * because an empty list reads as no project limit at all.
 */
export function removeScopedProjects(
  stored: Record<string, string[]>,
  projectIds: ReadonlySet<string>,
): Record<string, string[]> | "no-projects-left" | null {
  const projects = stored[PROJECTS_MARKER];
  if (!projects || projects.length === 0) return null;
  const kept = projects.filter((id) => !projectIds.has(id));
  if (kept.length === projects.length) return null;
  if (kept.length === 0) return "no-projects-left";
  return { ...stored, [PROJECTS_MARKER]: kept };
}

/** The areas and levels of decoded statements, for display. */
export function areasOf(
  permissions: Record<string, string[]> | null,
): Partial<Record<ApiKeyArea, AreaLevel>> {
  const areas: Partial<Record<ApiKeyArea, AreaLevel>> = {};
  if (!permissions) return areas;
  for (const area of API_KEY_AREAS) {
    const granted = permissions[area];
    if (!granted || granted.length === 0) continue;
    areas[area] = granted.some((action) => action !== "read")
      ? "write"
      : "read";
  }
  return areas;
}

export type RequestApiKey = {
  id: string;
  userId: string;
  enabled: boolean;
  permissions: Record<string, string[]> | null;
  projectIds?: string[] | null;
  readOnly?: boolean;
  /** Set for a person's session on a shared device (shared-device/scope.ts). */
  sharedDevice?: { id: string; name: string; workspaceId: string } | null;
  /**
   * Set for a workspace OAuth app's token (workspace-security/app-token.ts):
   * the only workspace it reaches.
   */
  appWorkspaceId?: string | null;
};

/** The API key of the request in flight, read from the request store. */
export function currentRequestApiKey(): RequestApiKey | undefined {
  const c = auditContext.getStore()?.c;
  return c?.get("apiKey") as RequestApiKey | undefined;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// POST routes that only read, which read-only keys may call.
const READ_ONLY_POSTS = [
  /^\/api\/task-query\/?$/,
  // Runs the rules of a configurable item on the sent answers.
  /^\/api\/configurator\/item\/[^/]+\/preview$/,
];

/** Whether a read-only key may make this request. */
export function readOnlyKeyAllows(method: string, path: string): boolean {
  const upper = method.toUpperCase();
  return (
    SAFE_METHODS.has(upper) ||
    (upper === "POST" && READ_ONLY_POSTS.some((route) => route.test(path)))
  );
}

// Reads every member may make, whatever their role: these routes check no
// permission, so a custom key's areas are held here (any of the ones named).
// A route that checks its own right stays out, as it may ask for another
// one: tests/api/authz/route-inventory.test.ts holds the list to that. The
// project list, a project's own details and the member list stay open, as a
// key needs them to find its way.
const OPEN_READS: readonly (readonly [RegExp, readonly ApiKeyArea[]])[] = [
  [/^\/api\/task\/(?:tasks|export|description-matches)\/[^/]+$/, ["task"]],
  [/^\/api\/task\/by-key\/[^/]+\/[^/]+$/, ["task"]],
  [/^\/api\/task\/[^/]+(?:\/description)?$/, ["task"]],
  [/^\/api\/(?:task-link|task-attachment)\/[^/]+$/, ["task"]],
  [/^\/api\/task-relation\/(?:project\/)?[^/]+$/, ["task"]],
  [/^\/api\/task-draft(?:\/[^/]+)?$/, ["task"]],
  [/^\/api\/comment\/[^/]+(?:\/page)?$/, ["task"]],
  [/^\/api\/activity\/(?!mine$)[^/]+$/, ["task"]],
  [/^\/api\/external-link\/task\/[^/]+$/, ["task"]],
  [/^\/api\/time-entry\/(?!(?:running|report)$)(?:task\/)?[^/]+$/, ["task"]],
  [/^\/api\/notification(?:\/|$)/, ["task"]],
  [/^\/api\/import-run\/[^/]+$/, ["task", "project"]],
  // A board's statuses and their rules describe the project.
  [/^\/api\/(?:column|workflow-rule)\/[^/]+$/, ["project", "task"]],
  [/^\/api\/[a-z-]+-integration\/project\/[^/]+$/, ["project"]],
  [/^\/api\/label\/(?:(?:task|workspace)\/)?[^/]+$/, ["label"]],
];

/** The areas that open a read whose route checks none, or null for the rest. */
export function openReadAreas(path: string): readonly ApiKeyArea[] | null {
  const plain = path.length > 1 ? path.replace(/\/$/, "") : path;
  return OPEN_READS.find(([route]) => route.test(plain))?.[1] ?? null;
}

/** Whether a custom key's areas cover this read; writes check their own right. */
export function customKeyMayRead(
  permissions: Record<string, string[]>,
  method: string,
  path: string,
): boolean {
  if (!SAFE_METHODS.has(method.toUpperCase())) return true;
  const areas = openReadAreas(path);
  return (
    !areas || areas.some((area) => Boolean(permissions[area]?.includes("read")))
  );
}

// Workspace-wide routes that a project-limited key may still call; their
// handlers narrow the answer to the key's projects.
const PROJECT_SCOPED_WORKSPACE_ROUTES = new Set([
  "GET /api/project",
  "GET /api/project/",
]);

export function projectScopedWorkspaceRouteAllowed(
  method: string,
  path: string,
): boolean {
  return PROJECT_SCOPED_WORKSPACE_ROUTES.has(`${method.toUpperCase()} ${path}`);
}
