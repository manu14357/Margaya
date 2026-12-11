import {
  DEFAULT_ROLE_NAMES,
  GUEST_ROLE,
  isGuestRole,
  statement,
} from "@margaya/permissions";
import { asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  userTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import { roleStatements, splitRoles } from "../utils/role-ceiling";

// "Who can do X": the members whose workspace role grants one permission,
// by the same rule every request is checked with (the workspace's stored
// role row first, else the built-in role; require-workspace-permission.ts).
// Read-only; it explains access, it changes none.

export const UNKNOWN_PERMISSION = "Unknown permission";

/** "resource:action" split and checked against the vocabulary. */
export function parsePermission(value: string): {
  resource: string;
  action: string;
} {
  const [resource = "", action = "", ...rest] = value.split(":");
  const actions = (statement as Record<string, readonly string[]>)[resource];
  if (rest.length > 0 || !actions?.includes(action)) {
    throw new HTTPException(400, { message: UNKNOWN_PERMISSION });
  }
  return { resource, action };
}

/** Owner first, then admin, member and viewer, then custom roles by name. */
const ROLE_ORDER = ["owner", ...[...DEFAULT_ROLE_NAMES].reverse(), GUEST_ROLE];

function roleRank(role: string) {
  const index = ROLE_ORDER.indexOf(role);
  return index === -1 ? ROLE_ORDER.length : index;
}

export function sortRoles(roles: readonly string[]): string[] {
  return [...roles].sort(
    (a, b) => roleRank(a) - roleRank(b) || a.localeCompare(b),
  );
}

/** Each role a member holds; a guest is a guest, whatever else is stored. */
const rolesOf = (role: string) =>
  isGuestRole(role) ? [GUEST_ROLE] : [...new Set(splitRoles(role))];

export async function whoCan(input: {
  workspaceId: string;
  permission: string;
  seesEmails: boolean;
  userId: string;
}) {
  const { resource, action } = parsePermission(input.permission);
  const [members, customRoles] = await Promise.all([
    db
      .select({
        id: userTable.id,
        name: userTable.name,
        email: userTable.email,
        image: userTable.image,
        kind: userTable.kind,
        role: workspaceUserTable.role,
      })
      .from(workspaceUserTable)
      .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
      .where(eq(workspaceUserTable.workspaceId, input.workspaceId))
      .orderBy(asc(userTable.name), asc(userTable.id)),
    db
      .select({ role: workspaceRoleTable.role })
      .from(workspaceRoleTable)
      .where(eq(workspaceRoleTable.workspaceId, input.workspaceId)),
  ]);

  const names = new Set<string>([
    "owner",
    ...DEFAULT_ROLE_NAMES,
    GUEST_ROLE,
    ...customRoles.map((row) => row.role),
    ...members.flatMap((member) => rolesOf(member.role)),
  ]);
  const grants = new Map<string, boolean>();
  for (const role of names) {
    const statements = await roleStatements(input.workspaceId, role);
    grants.set(role, Boolean(statements?.[resource]?.includes(action)));
  }

  const counts = new Map<string, number>();
  for (const member of members) {
    for (const role of rolesOf(member.role)) {
      counts.set(role, (counts.get(role) ?? 0) + 1);
    }
  }
  const holders = members.filter((member) =>
    rolesOf(member.role).some((role) => grants.get(role)),
  );

  return {
    permission: `${resource}:${action}`,
    roles: sortRoles([...names]).map((role) => ({
      role,
      grants: grants.get(role) ?? false,
      memberCount: counts.get(role) ?? 0,
    })),
    members: holders.map((member) => ({
      id: member.id,
      name: member.name,
      email:
        input.seesEmails || member.id === input.userId ? member.email : null,
      image: member.image,
      kind: member.kind === "agent" ? ("agent" as const) : ("person" as const),
      role: member.role,
      // A guest's rights apply only inside the projects they were added to.
      projectsOnly: isGuestRole(member.role),
    })),
  };
}
