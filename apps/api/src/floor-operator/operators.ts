import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit } from "../audit-log/record";
import { syncWorkspaceSeats } from "../billing/controllers/sync-seats";
import db from "../database";
import {
  floorOperatorTable,
  projectMemberTable,
  userDevicePinTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { jsonHttpError } from "../estimate/write";
import { publishEvent } from "../events";
import { clearMemberProjectRoles } from "../project/people";
import {
  hiddenProjectIds,
  isWorkspaceManagerRole,
} from "../project/visibility";
import { hashPin } from "../shared-device/pin";
import { clearPinBudget, personBudgetKey } from "../shared-device/pin-budget";
import { endSharedDeviceSessions } from "../shared-device/session";
import {
  BADGE_CODE_MAX_LENGTH,
  hashBadgeCode,
  normalizeBadgeCode,
} from "../shared-device/tokens";
import { personLockoutKey } from "../shared-device/unlock";
import { stopTimersOfAccount } from "../time-entry/removed-member";
import { roleCeilingError, splitRoles } from "../utils/role-ceiling";
import { clearSignInAttempts } from "../utils/sign-in-lockout";
import { afterWorkspaceMemberRemoved } from "../utils/workspace-member-removed";
import { publishMembersChanged } from "../workspace/members-realtime";
import { floorOperatorEmail, generateOperatorPin } from "./identity";

// The admin side of floor operators. Routes check a signed-in session (never
// a key, connection or shared device) and the member:* permission first.
// A PIN is made here and shown to the admin once; only its hash is kept.

/** A workspace has at most this many floor operators at a time. */
export const MAX_FLOOR_OPERATORS = 500;

/** The stable codes the web translates. */
export const OPERATOR_NAME_TAKEN = "OPERATOR_NAME_TAKEN";
export const OPERATOR_BADGE_TAKEN = "OPERATOR_BADGE_TAKEN";

// The same lock class agents use for member names (ai-agent/identity.ts), so
// an agent and an operator created at once can't both take a name.
const MEMBER_NAME_LOCK = 1530;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const operatorColumns = {
  id: floorOperatorTable.userId,
  name: userTable.name,
  role: workspaceUserTable.role,
  createdAt: floorOperatorTable.createdAt,
  deactivatedAt: floorOperatorTable.deactivatedAt,
  pinUpdatedAt: userDevicePinTable.updatedAt,
  badgeCodeHash: userDevicePinTable.badgeCodeHash,
};

type OperatorRow = {
  id: string;
  name: string;
  role: string;
  createdAt: Date;
  deactivatedAt: Date | null;
  pinUpdatedAt: Date | null;
  badgeCodeHash: string | null;
};

function present(row: OperatorRow) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    active: row.deactivatedAt === null,
    hasPin: row.pinUpdatedAt !== null,
    hasBadge: Boolean(row.badgeCodeHash),
    createdAt: row.createdAt,
    deactivatedAt: row.deactivatedAt,
    pinUpdatedAt: row.pinUpdatedAt,
  };
}

/** Operators still in the workspace: membership kept, not removed. */
function operatorQuery(workspaceId: string) {
  return db
    .select(operatorColumns)
    .from(floorOperatorTable)
    .innerJoin(userTable, eq(userTable.id, floorOperatorTable.userId))
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, floorOperatorTable.userId),
        eq(workspaceUserTable.workspaceId, floorOperatorTable.workspaceId),
      ),
    )
    .leftJoin(
      userDevicePinTable,
      eq(userDevicePinTable.userId, floorOperatorTable.userId),
    )
    .$dynamic()
    .where(
      and(
        eq(floorOperatorTable.workspaceId, workspaceId),
        isNull(floorOperatorTable.removedAt),
      ),
    );
}

export async function listOperators(workspaceId: string) {
  const rows = (await operatorQuery(workspaceId)
    .orderBy(asc(userTable.name))
    .limit(MAX_FLOOR_OPERATORS)) as OperatorRow[];
  return { operators: rows.map(present) };
}

/** One operator of the workspace; any other id reads as unknown (404). */
async function findOperator(workspaceId: string, userId: string) {
  const [row] = (await db
    .select(operatorColumns)
    .from(floorOperatorTable)
    .innerJoin(userTable, eq(userTable.id, floorOperatorTable.userId))
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, floorOperatorTable.userId),
        eq(workspaceUserTable.workspaceId, floorOperatorTable.workspaceId),
      ),
    )
    .leftJoin(
      userDevicePinTable,
      eq(userDevicePinTable.userId, floorOperatorTable.userId),
    )
    .where(
      and(
        eq(floorOperatorTable.userId, userId),
        eq(floorOperatorTable.workspaceId, workspaceId),
        isNull(floorOperatorTable.removedAt),
      ),
    )
    .limit(1)) as OperatorRow[];
  if (!row) throw new HTTPException(404, { message: "Operator not found" });
  return row;
}

/**
 * An operator's role: never owner or admin, and within the caller's own
 * (the same ceiling as invitations). The device ceiling caps it further.
 */
async function assertOperatorRole(input: {
  workspaceId: string;
  actorId: string;
  instanceAdmin: boolean;
  role: string;
}) {
  const roles = splitRoles(input.role);
  if (roles.length !== 1 || isWorkspaceManagerRole(input.role)) {
    throw new HTTPException(400, {
      message: "role: an operator holds one role, never owner or admin",
    });
  }
  const ceiling = await roleCeilingError({
    workspaceId: input.workspaceId,
    userId: input.actorId,
    roles,
    instanceAdmin: input.instanceAdmin,
  });
  if (ceiling) {
    throw new HTTPException(ceiling.status, { message: ceiling.message });
  }
}

/**
 * A PIN reset hands the caller a way to work as the operator, so every change
 * to an existing operator needs the caller to reach all they reach: a role
 * within the caller's own, and no restricted project hidden from the caller.
 */
async function assertActorCovers(
  input: { workspaceId: string; actorId: string; instanceAdmin: boolean },
  operator: { id: string; role: string },
) {
  await assertOperatorRole({ ...input, role: operator.role });
  const hidden = await hiddenProjectIds(input.actorId, input.workspaceId);
  if (hidden.length === 0) return;
  const [inHidden] = await db
    .select({ projectId: projectMemberTable.projectId })
    .from(projectMemberTable)
    .where(
      and(
        eq(projectMemberTable.userId, operator.id),
        inArray(projectMemberTable.projectId, hidden),
      ),
    )
    .limit(1);
  if (inHidden) {
    throw new HTTPException(403, {
      message: "This operator works in projects you can't see",
    });
  }
}

/**
 * Names show on the lock screen and in pickers, so an operator's must not
 * match another member's of the workspace (ignoring case). Serialized per
 * workspace with agents' names.
 */
async function assertNameFree(
  tx: Tx,
  workspaceId: string,
  name: string,
  exceptUserId?: string,
) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${MEMBER_NAME_LOCK}, hashtext(${workspaceId}))`,
  );
  const [clash] = await tx
    .select({ id: userTable.id })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        sql`lower(trim(${userTable.name})) = lower(${name})`,
        exceptUserId ? ne(userTable.id, exceptUserId) : undefined,
      ),
    )
    .limit(1);
  if (clash) {
    throw jsonHttpError(409, {
      code: OPERATOR_NAME_TAKEN,
      message: `A member of this workspace is already named "${name}"`,
    });
  }
}

/** A badge must pick one member of the workspace, or it picks nobody. */
async function badgeHashFor(
  tx: Tx,
  workspaceId: string,
  rawCode: string,
  exceptUserId?: string,
) {
  const code = normalizeBadgeCode(rawCode);
  if (!code || code.length > BADGE_CODE_MAX_LENGTH) {
    throw new HTTPException(400, { message: "badgeCode: invalid" });
  }
  const badgeHash = hashBadgeCode(code);
  const [clash] = await tx
    .select({ userId: userDevicePinTable.userId })
    .from(userDevicePinTable)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, userDevicePinTable.userId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .where(
      and(
        eq(userDevicePinTable.badgeCodeHash, badgeHash),
        exceptUserId ? ne(userDevicePinTable.userId, exceptUserId) : undefined,
      ),
    )
    .limit(1);
  if (clash) {
    throw jsonHttpError(409, {
      code: OPERATOR_BADGE_TAKEN,
      message: "Another member of this workspace has this badge",
    });
  }
  return badgeHash;
}

function auditTarget(row: { id: string; name: string }) {
  return { type: "floor_operator", id: row.id, label: row.name };
}

/** Everything that held the operator's old PIN or sessions starts afresh. */
async function endOperatorAccess(userId: string) {
  await endSharedDeviceSessions({ userId });
  await clearPinBudget(personBudgetKey(userId));
  await clearSignInAttempts(personLockoutKey(userId));
}

export async function createOperator(input: {
  workspaceId: string;
  actorId: string;
  instanceAdmin: boolean;
  operator: { name: string; role?: string; badgeCode?: string | null };
}) {
  const name = input.operator.name.trim();
  const role = input.operator.role ?? "member";
  await assertOperatorRole({ ...input, role });
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(floorOperatorTable)
    .where(
      and(
        eq(floorOperatorTable.workspaceId, input.workspaceId),
        isNull(floorOperatorTable.removedAt),
      ),
    );
  if (Number(count) >= MAX_FLOOR_OPERATORS) {
    throw new HTTPException(409, {
      message: `A workspace can have at most ${MAX_FLOOR_OPERATORS} floor operators`,
    });
  }

  const pin = generateOperatorPin();
  const pinHash = await hashPin(pin);
  const userId = createId();
  await db.transaction(async (tx) => {
    await assertNameFree(tx, input.workspaceId, name);
    const badgeCodeHash = input.operator.badgeCode
      ? await badgeHashFor(tx, input.workspaceId, input.operator.badgeCode)
      : null;
    await tx.insert(userTable).values({
      id: userId,
      name,
      email: floorOperatorEmail(userId),
      emailVerified: false,
      kind: "human",
    });
    await tx.insert(floorOperatorTable).values({
      userId,
      workspaceId: input.workspaceId,
      createdBy: input.actorId,
    });
    await tx.insert(workspaceUserTable).values({
      workspaceId: input.workspaceId,
      userId,
      role,
      joinedAt: new Date(),
    });
    await tx
      .insert(userDevicePinTable)
      .values({ userId, pinHash, badgeCodeHash });
  });

  const row = await findOperator(input.workspaceId, userId);
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "shared_device.operator_created",
    target: auditTarget(row),
    metadata: { role, badge: Boolean(row.badgeCodeHash) },
  });
  await publishMembersChanged({ workspaceId: input.workspaceId, userId });
  void syncWorkspaceSeats(input.workspaceId).catch((error) => {
    console.error("Seat sync after adding a floor operator failed:", error);
  });
  return { operator: present(row), pin };
}

export async function updateOperator(input: {
  workspaceId: string;
  userId: string;
  actorId: string;
  instanceAdmin: boolean;
  patch: { name?: string; role?: string; badgeCode?: string | null };
}) {
  const before = await findOperator(input.workspaceId, input.userId);
  const name = input.patch.name?.trim();
  const role = input.patch.role;
  // Neither the current role nor a new one may be above the caller's.
  await assertActorCovers(input, before);
  if (role !== undefined && role !== before.role) {
    await assertOperatorRole({ ...input, role });
  }

  await db.transaction(async (tx) => {
    if (name !== undefined && name !== before.name) {
      await assertNameFree(tx, input.workspaceId, name, input.userId);
      await tx
        .update(userTable)
        .set({ name })
        .where(eq(userTable.id, input.userId));
    }
    if (role !== undefined && role !== before.role) {
      await tx
        .update(workspaceUserTable)
        .set({ role })
        .where(
          and(
            eq(workspaceUserTable.userId, input.userId),
            eq(workspaceUserTable.workspaceId, input.workspaceId),
          ),
        );
    }
    if (input.patch.badgeCode !== undefined) {
      const badgeCodeHash = input.patch.badgeCode
        ? await badgeHashFor(
            tx,
            input.workspaceId,
            input.patch.badgeCode,
            input.userId,
          )
        : null;
      await tx
        .update(userDevicePinTable)
        .set({ badgeCodeHash, updatedAt: new Date() })
        .where(eq(userDevicePinTable.userId, input.userId));
    }
  });

  const after = await findOperator(input.workspaceId, input.userId);
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "shared_device.operator_updated",
    target: auditTarget(after),
    metadata: {
      ...(after.name !== before.name ? { name: after.name } : {}),
      ...(after.role !== before.role
        ? { roleBefore: before.role, role: after.role }
        : {}),
      ...(input.patch.badgeCode !== undefined
        ? { badge: Boolean(after.badgeCodeHash) }
        : {}),
    },
  });
  if (after.name !== before.name) {
    await publishEvent("user.profile_changed", { userId: input.userId });
  }
  if (after.role !== before.role) {
    await publishMembersChanged({
      workspaceId: input.workspaceId,
      userId: input.userId,
      accessEnded: true,
    });
  }
  return present(after);
}

/** A new PIN, shown once; every device the old one opened locks. */
export async function resetOperatorPin(input: {
  workspaceId: string;
  userId: string;
  actorId: string;
  instanceAdmin: boolean;
}) {
  const before = await findOperator(input.workspaceId, input.userId);
  await assertActorCovers(input, before);
  const pin = generateOperatorPin();
  const pinHash = await hashPin(pin);
  await db
    .insert(userDevicePinTable)
    .values({ userId: input.userId, pinHash })
    .onConflictDoUpdate({
      target: userDevicePinTable.userId,
      set: { pinHash, updatedAt: new Date() },
    });
  await endOperatorAccess(input.userId);
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "shared_device.operator_pin_reset",
    target: auditTarget(before),
  });
  return {
    operator: present(await findOperator(input.workspaceId, input.userId)),
    pin,
  };
}

/** Off: the operator leaves every lock screen and every device locks. */
export async function setOperatorActive(input: {
  workspaceId: string;
  userId: string;
  actorId: string;
  instanceAdmin: boolean;
  active: boolean;
}) {
  const before = await findOperator(input.workspaceId, input.userId);
  await assertActorCovers(input, before);
  if ((before.deactivatedAt === null) !== input.active) {
    await db
      .update(floorOperatorTable)
      .set({ deactivatedAt: input.active ? null : new Date() })
      .where(eq(floorOperatorTable.userId, input.userId));
    if (!input.active) {
      await endSharedDeviceSessions({ userId: input.userId });
      // They can't unlock a device to stop a timer themselves.
      await stopTimersOfAccount(input.userId).catch((error) => {
        console.error("Stopping an operator's timers failed:", error);
      });
    }
    await recordAudit({
      workspaceId: input.workspaceId,
      action: input.active
        ? "shared_device.operator_reactivated"
        : "shared_device.operator_deactivated",
      target: auditTarget(before),
    });
    await publishMembersChanged({
      workspaceId: input.workspaceId,
      userId: input.userId,
    });
  }
  return present(await findOperator(input.workspaceId, input.userId));
}

/**
 * Takes the operator out of the workspace for good: membership and PIN go,
 * every device locks. The user row stays, still marked, so their tasks,
 * comments and time keep their author and the account never opens.
 */
export async function removeOperator(input: {
  workspaceId: string;
  userId: string;
  actorId: string;
  instanceAdmin: boolean;
}) {
  const before = await findOperator(input.workspaceId, input.userId);
  await assertActorCovers(input, before);
  await db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .update(floorOperatorTable)
      .set({ removedAt: now, deactivatedAt: before.deactivatedAt ?? now })
      .where(eq(floorOperatorTable.userId, input.userId));
    await tx
      .delete(workspaceUserTable)
      .where(
        and(
          eq(workspaceUserTable.userId, input.userId),
          eq(workspaceUserTable.workspaceId, input.workspaceId),
        ),
      );
    await tx
      .delete(userDevicePinTable)
      .where(eq(userDevicePinTable.userId, input.userId));
  });
  await clearMemberProjectRoles(input.workspaceId, input.userId).catch(
    (error) => {
      console.error(
        "Project role cleanup after operator removal failed:",
        error,
      );
    },
  );
  // The same follow-up as any member leaving: access, sockets, seats.
  await afterWorkspaceMemberRemoved(input.workspaceId, input.userId, {
    byThemselves: false,
  });
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "shared_device.operator_removed",
    target: auditTarget(before),
  });
  return { id: input.userId };
}
