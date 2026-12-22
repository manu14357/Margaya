import {
  DEFAULT_ROLE_NAMES,
  GUEST_ROLE,
  isGuestRole,
  statement,
} from "@margaya/permissions";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { decodeScope } from "../api-key/scope";
import db from "../database";
import {
  apikeyTable,
  projectTable,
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

function storedScope(raw: string | null): Record<string, string[]> | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, string[]>)
      : {};
  } catch {
    return {};
  }
}

/**
 * The working API keys of the members who hold the permission whose own
 * scope lets it through too: a key acts for its owner, so it can never do
 * more than they can. A key limited to projects counts only where one of them
 * is in this workspace: a member's keys for other workspaces are not this
 * one's to list. Names and owners only, never the key or its start.
 */
async function keysThatCan(
  workspaceId: string,
  ownerIds: readonly string[],
  resource: string,
  action: string,
  now: Date,
) {
  if (ownerIds.length === 0) return [];
  const rows = await db
    .select({
      id: apikeyTable.id,
      name: apikeyTable.name,
      ownerId: sql<string>`coalesce(${apikeyTable.userId}, ${apikeyTable.referenceId})`,
      permissions: apikeyTable.permissions,
      lastRequest: apikeyTable.lastRequest,
      expiresAt: apikeyTable.expiresAt,
    })
    .from(apikeyTable)
    .where(
      and(
        or(
          inArray(apikeyTable.referenceId, [...ownerIds]),
          inArray(apikeyTable.userId, [...ownerIds]),
        ),
        eq(apikeyTable.enabled, true),
        or(isNull(apikeyTable.expiresAt), gt(apikeyTable.expiresAt, now)),
        // A chat action's key lives for one action (slack-app/acting-user.ts).
        sql`left(${apikeyTable.start}, 8) is distinct from 'mgslack_'`,
      ),
    )
    .orderBy(asc(apikeyTable.name), asc(apikeyTable.id));
  const scoped = rows.map((row) => ({
    row,
    scope: decodeScope(storedScope(row.permissions)),
  }));
  const named = [
    ...new Set(scoped.flatMap(({ scope }) => scope.projectIds ?? [])),
  ];
  const here = new Set(
    named.length === 0
      ? []
      : (
          await db
            .select({ id: projectTable.id })
            .from(projectTable)
            .where(
              and(
                eq(projectTable.workspaceId, workspaceId),
                inArray(projectTable.id, named),
              ),
            )
        ).map((project) => project.id),
  );
  return scoped.flatMap(({ row, scope }) => {
    if (scope.projectIds && !scope.projectIds.some((id) => here.has(id))) {
      return [];
    }
    const allowed =
      scope.permissions === null ||
      Boolean(scope.permissions[resource]?.includes(action));
    if (!allowed || (scope.readOnly && action !== "read")) return [];
    return [
      {
        id: row.id,
        name: row.name,
        ownerId: row.ownerId,
        access: scope.access,
        projectsOnly: scope.projectIds !== null,
        lastUsedAt: row.lastRequest,
        expiresAt: row.expiresAt,
      },
    ];
  });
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
  const apiKeys = await keysThatCan(
    input.workspaceId,
    holders.map((member) => member.id),
    resource,
    action,
    new Date(),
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
    apiKeys,
  };
}
