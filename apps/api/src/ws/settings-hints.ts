import { eq } from "drizzle-orm";
import db from "../database";
import { projectTable } from "../database/schema";
import { publishEvent, subscribeToEvent } from "../events";
import { broadcastToProject, PROJECT_ACCESS_CHANGED } from "./index";
import { hintRecordReaders } from "./record-hints";

// Workspace settings, roles and the workspace type on the user socket: every
// member's open tabs (and the desktop app) refetch what the hint names, so
// settings pages, the rail and the buttons a right shows or hides follow
// within a moment. Hints carry a type and ids only. A burst (a type switch
// turns several apps on, a template fills a role) is coalesced per
// workspace in ws/record-hints.ts. An empty need means every member.

const EVERY_MEMBER = {};

function hintMembers(
  workspaceId: string,
  type: string,
  recordType?: string,
  recordId?: string | null,
) {
  return hintRecordReaders(
    { workspaceId, type, recordType, recordId },
    EVERY_MEMBER,
  );
}

// --- Roles --------------------------------------------------------------------

/** Better Auth's custom-role endpoints have no hooks of their own. */
export const ROLE_WRITE_PATHS = new Set([
  "/organization/create-role",
  "/organization/update-role",
  "/organization/delete-role",
]);

export type RolesChanged = {
  workspaceId: string;
  roleId?: string | null;
  userId?: string | null;
};

export async function publishRolesChanged(input: RolesChanged) {
  await publishEvent("workspace.roles_changed", input);
}

/**
 * Called from the Better Auth after hook. A successful create, update or
 * delete of a custom role publishes workspace.roles_changed.
 */
export async function afterRoleWrite(input: {
  path: string;
  body?: Record<string, unknown>;
  returned: unknown;
  activeWorkspaceId?: string | null;
  userId?: string | null;
}) {
  if (!ROLE_WRITE_PATHS.has(input.path)) return;
  const returned = input.returned as Record<string, unknown> | null;
  if (!returned || returned instanceof Error || "status" in returned) return;
  const role = (returned.roleData ?? {}) as Record<string, unknown>;
  const workspaceId =
    str(input.body?.organizationId) ??
    str(role.organizationId) ??
    input.activeWorkspaceId ??
    null;
  if (!workspaceId) return;
  await publishRolesChanged({
    workspaceId,
    roleId: str(role.id) ?? str(input.body?.roleId),
    userId: input.userId ?? null,
  });
}

const str = (value: unknown) =>
  typeof value === "string" && value ? value : null;

// What a role grants changed: everyone's rights refetch (the people holding
// it see buttons appear or go), and every open project socket is checked
// again, since a role can lose a project's access.
subscribeToEvent<RolesChanged>(
  "workspace.roles_changed",
  async ({ workspaceId, roleId }) => {
    if (!workspaceId) return;
    await hintMembers(workspaceId, "WORKSPACE_ROLES_UPDATED", "role", roleId);
    const projects = await db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(eq(projectTable.workspaceId, workspaceId));
    for (const { id } of projects) {
      broadcastToProject(id, { type: PROJECT_ACCESS_CHANGED, projectId: id });
    }
  },
);

// --- Workspace type -------------------------------------------------------------

// The type picks the apps and the home: both refetch. The apps that went on
// or off publish their own events, which coalesce with this hint.
subscribeToEvent<{ workspaceId?: string }>(
  "workspace.kind_changed",
  async ({ workspaceId }) => {
    if (!workspaceId) return;
    await hintMembers(workspaceId, "WORKSPACE_UPDATED");
    await hintMembers(workspaceId, "WORKSPACE_APPS_UPDATED");
  },
);

// --- Workspace-wide settings ------------------------------------------------------

// Settings that every member's screens read (the company block on PDFs,
// public pages, numbering, approval policies, AI switches, page templates).
const SETTINGS_HINTS: [string, string, string?, string?][] = [
  ["workspace.company_profile_changed", "WORKSPACE_UPDATED"],
  ["workspace.public_pages_changed", "WORKSPACE_UPDATED"],
  ["numbering.sequence_updated", "NUMBERING_UPDATED"],
  [
    "approval_policy.created",
    "APPROVAL_POLICIES_UPDATED",
    "approval_policy",
    "policyId",
  ],
  [
    "approval_policy.updated",
    "APPROVAL_POLICIES_UPDATED",
    "approval_policy",
    "policyId",
  ],
  [
    "approval_policy.deleted",
    "APPROVAL_POLICIES_UPDATED",
    "approval_policy",
    "policyId",
  ],
  ["ai.settings_updated", "AI_SETTINGS_UPDATED"],
  ["page_template.changed", "PAGE_TEMPLATES_UPDATED"],
];

for (const [eventName, type, recordType, idField] of SETTINGS_HINTS) {
  subscribeToEvent<Record<string, unknown>>(eventName, async (data) => {
    const workspaceId = str(data?.workspaceId);
    if (!workspaceId) return;
    await hintMembers(
      workspaceId,
      type,
      recordType,
      idField ? str(data[idField]) : null,
    );
  });
}

// --- Wallboards -----------------------------------------------------------------

// A project's wallboard list (Settings): people who can see the project
// refetch it. Names no token.
subscribeToEvent<Record<string, unknown>>(
  "project.wallboards_updated",
  async (data) => {
    const workspaceId = str(data?.workspaceId);
    const projectId = str(data?.projectId);
    if (!workspaceId || !projectId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "WALLBOARDS_UPDATED",
        recordType: "wallboard",
        recordId: str(data.wallboardId),
        projectId,
      },
      {},
    );
  },
);

// --- Exchange rates ---------------------------------------------------------------

export const EXCHANGE_RATES_CHANGED_EVENT =
  "costing.exchange_rates_changed" as const;

/**
 * A rate was added or removed. The event and the hint name the rate's id
 * only, never its currency or value; screens refetch through the route.
 */
export async function announceExchangeRatesChanged(
  workspaceId: string,
  exchangeRateId: string,
) {
  await publishEvent(EXCHANGE_RATES_CHANGED_EVENT, {
    workspaceId,
    exchangeRateId,
  });
}

subscribeToEvent<Record<string, unknown>>(
  EXCHANGE_RATES_CHANGED_EVENT,
  async (data) => {
    const workspaceId = str(data?.workspaceId);
    if (!workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "EXCHANGE_RATES_UPDATED",
        recordType: "exchange_rate",
        recordId: str(data.exchangeRateId),
      },
      { cost: ["read"] },
    );
  },
);

// --- Reasons --------------------------------------------------------------------

/** Reason lists have no event of their own; their writers call this. */
export async function announceReasonsChanged(
  workspaceId: string,
  area: "production",
) {
  await publishEvent(`${area}.reasons_changed`, { workspaceId });
}
