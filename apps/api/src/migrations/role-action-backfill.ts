import {
  DEFAULT_ROLE_NAMES,
  type DefaultRoleName,
  defaultRolePayloads,
} from "@margaya/permissions";
import { eq, inArray, sql } from "drizzle-orm";
import db, { schema } from "../database";

// New actions on resources existing role rows already hold. The resource
// backfill (utils/backfill-role-permissions.ts) never touches a resource a
// row has, so an action added later would answer 403 in every existing
// workspace. Each action listed here is added once, to the default role
// rows whose built-in role grants it and whose stored list for the resource
// lacks it, then recorded in `role_permission_backfill` as
// "<resource>:<action>" and never touched again: an admin who later removes
// it keeps that decision. Custom roles are left alone. Idempotent and safe
// to run from several instances (advisory lock).

export const BACKFILLED_ACTIONS: readonly {
  resource: string;
  action: string;
}[] = [
  // Project on hold (owners and admins by default).
  { resource: "project", action: "hold" },
];

/**
 * Rights split off from older ones. A role that could do the thing with the
 * old rights keeps it, so these go to every stored role that holds `needs`,
 * custom ones too. Each is given once and recorded under its own marker.
 */
export const DERIVED_RIGHTS: readonly {
  resource: string;
  action: string;
  needs: readonly (readonly [resource: string, action: string])[];
}[] = [
  // Seeing a project's budget used to come with seeing costs.
  { resource: "budget", action: "read", needs: [["cost", "read"]] },
  // Setting it used to come with seeing costs and editing the project.
  {
    resource: "budget",
    action: "update",
    needs: [
      ["cost", "read"],
      ["project", "update"],
    ],
  },
];

type Payload = Record<string, string[]>;

/** Adds `action` to `resource` when the defaults grant it and it is missing. */
export function addMissingAction(
  stored: Payload,
  defaults: Payload,
  resource: string,
  action: string,
): Payload | null {
  if (!defaults[resource]?.includes(action)) return null;
  const current = stored[resource];
  // A row without the resource at all was decided by an admin; leave it.
  if (!current || current.includes(action)) return null;
  return { ...stored, [resource]: [...current, action] };
}

/** Adds each right the row lacks while holding everything it came from. */
export function addDerivedRights(
  stored: Payload,
  rights: typeof DERIVED_RIGHTS,
): Payload | null {
  const has = (payload: Payload, resource: string, action: string) =>
    Array.isArray(payload[resource]) && payload[resource].includes(action);
  let next: Payload | null = null;
  for (const { resource, action, needs } of rights) {
    const row: Payload = next ?? stored;
    if (has(row, resource, action)) continue;
    if (!needs.every(([name, needed]) => has(stored, name, needed))) continue;
    next = { ...row, [resource]: [...(row[resource] ?? []), action] };
  }
  return next;
}

function isDefaultRoleName(role: string): role is DefaultRoleName {
  return (DEFAULT_ROLE_NAMES as readonly string[]).includes(role);
}

function parseStored(permission: string): Payload | null {
  try {
    const stored: unknown = JSON.parse(permission);
    return stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Payload)
      : null;
  } catch {
    return null;
  }
}

/** Gives every stored role the rights split off from ones it holds. */
export async function backfillDerivedRights(rights = DERIVED_RIGHTS) {
  const marker = (right: (typeof DERIVED_RIGHTS)[number]) =>
    `${right.resource}:${right.action}`;
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('role_permission_backfill'))`,
    );
    const applied = new Set(
      (
        await tx
          .select({ resource: schema.rolePermissionBackfillTable.resource })
          .from(schema.rolePermissionBackfillTable)
          .where(
            inArray(
              schema.rolePermissionBackfillTable.resource,
              rights.map(marker),
            ),
          )
      ).map((row) => row.resource),
    );
    const pending = rights.filter((right) => !applied.has(marker(right)));
    if (pending.length === 0) return { pending: [], updated: 0 };

    // Locked, so a role saved while this runs is not overwritten.
    const rows = await tx
      .select({
        id: schema.workspaceRoleTable.id,
        permission: schema.workspaceRoleTable.permission,
      })
      .from(schema.workspaceRoleTable)
      .orderBy(schema.workspaceRoleTable.id)
      .for("update");
    let updated = 0;
    for (const row of rows) {
      const stored = parseStored(row.permission);
      const next = stored && addDerivedRights(stored, pending);
      if (!next) continue;
      await tx
        .update(schema.workspaceRoleTable)
        .set({ permission: JSON.stringify(next) })
        .where(eq(schema.workspaceRoleTable.id, row.id));
      updated++;
    }
    await tx
      .insert(schema.rolePermissionBackfillTable)
      .values(pending.map((right) => ({ resource: marker(right) })))
      .onConflictDoNothing();
    return { pending: pending.map(marker), updated };
  });
  if (result.pending.length > 0) {
    console.log(
      `✅ Backfilled role rights (${result.pending.join(", ")}) into ${result.updated} role row(s).`,
    );
  }
  return result;
}

export async function backfillRoleActions(
  actions = BACKFILLED_ACTIONS,
  payloads: Record<DefaultRoleName, Payload> = defaultRolePayloads,
) {
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('role_permission_backfill'))`,
    );
    const markers = actions.map((item) => `${item.resource}:${item.action}`);
    const applied = new Set(
      (
        await tx
          .select({ resource: schema.rolePermissionBackfillTable.resource })
          .from(schema.rolePermissionBackfillTable)
          .where(inArray(schema.rolePermissionBackfillTable.resource, markers))
      ).map((row) => row.resource),
    );
    const pending = actions.filter(
      (item) => !applied.has(`${item.resource}:${item.action}`),
    );
    if (pending.length === 0) return { pending: [], updated: 0 };

    const rows = await tx
      .select({
        id: schema.workspaceRoleTable.id,
        role: schema.workspaceRoleTable.role,
        permission: schema.workspaceRoleTable.permission,
      })
      .from(schema.workspaceRoleTable)
      .where(inArray(schema.workspaceRoleTable.role, [...DEFAULT_ROLE_NAMES]));

    let updated = 0;
    for (const row of rows) {
      if (!isDefaultRoleName(row.role)) continue;
      const stored = parseStored(row.permission);
      if (!stored) continue;
      let next: Payload | null = null;
      for (const item of pending) {
        next =
          addMissingAction(
            next ?? stored,
            payloads[row.role],
            item.resource,
            item.action,
          ) ?? next;
      }
      if (!next) continue;
      await tx
        .update(schema.workspaceRoleTable)
        .set({ permission: JSON.stringify(next) })
        .where(eq(schema.workspaceRoleTable.id, row.id));
      updated++;
    }

    await tx
      .insert(schema.rolePermissionBackfillTable)
      .values(
        pending.map((item) => ({
          resource: `${item.resource}:${item.action}`,
        })),
      )
      .onConflictDoNothing();
    return { pending, updated };
  });

  if (result.pending.length > 0) {
    const names = result.pending.map(
      (item) => `${item.resource}:${item.action}`,
    );
    console.log(
      `✅ Backfilled role actions (${names.join(", ")}) into ${result.updated} default role row(s).`,
    );
  }
  await backfillDerivedRights();
  return result;
}
