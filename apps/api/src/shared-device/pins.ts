import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  floorOperatorTable,
  sharedDeviceSettingsTable,
  userDevicePinTable,
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";
import { clearSignInAttempts } from "../utils/sign-in-lockout";
import { hashPin, pinProblem } from "./pin";
import { clearPinBudget, personBudgetKey } from "./pin-budget";
import { endSharedDeviceSessions } from "./session";
import { hashBadgeCode, normalizeBadgeCode } from "./tokens";
import { personLockoutKey } from "./unlock";

// A person's own PIN and badge code. Only they set or remove them, from a
// signed-in session (never a key, connection or shared device).

const PIN_MESSAGES = {
  format: "pin: use 6 to 8 digits",
  weak: "pin: choose a PIN that is harder to guess",
} as const;

export async function pinStatus(userId: string) {
  const [[row], workspaces] = await Promise.all([
    db
      .select({
        badgeCodeHash: userDevicePinTable.badgeCodeHash,
        updatedAt: userDevicePinTable.updatedAt,
      })
      .from(userDevicePinTable)
      .where(eq(userDevicePinTable.userId, userId))
      .limit(1),
    db
      .select({
        id: workspaceTable.id,
        name: workspaceTable.name,
        pinRequired: sharedDeviceSettingsTable.pinRequired,
      })
      .from(workspaceUserTable)
      .innerJoin(
        workspaceTable,
        eq(workspaceTable.id, workspaceUserTable.workspaceId),
      )
      .innerJoin(
        sharedDeviceSettingsTable,
        and(
          eq(sharedDeviceSettingsTable.workspaceId, workspaceTable.id),
          eq(sharedDeviceSettingsTable.enabled, true),
        ),
      )
      .where(eq(workspaceUserTable.userId, userId))
      .orderBy(asc(workspaceTable.name)),
  ]);
  return {
    hasPin: Boolean(row),
    hasBadge: Boolean(row?.badgeCodeHash),
    updatedAt: row?.updatedAt ?? null,
    requiredBy: workspaces
      .filter((workspace) => workspace.pinRequired)
      .map(({ id, name }) => ({ id, name })),
    usedBy: workspaces.map(({ id, name }) => ({ id, name })),
  };
}

export async function setPin(userId: string, pin: string) {
  const problem = pinProblem(pin);
  if (problem) throw new HTTPException(400, { message: PIN_MESSAGES[problem] });
  // An agent account never unlocks anything.
  const [user] = await db
    .select({ kind: userTable.kind })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  if (user?.kind !== "human") {
    throw new HTTPException(403, { message: "A person's account is required" });
  }
  const pinHash = await hashPin(pin);
  await db
    .insert(userDevicePinTable)
    .values({ userId, pinHash })
    .onConflictDoUpdate({
      target: userDevicePinTable.userId,
      set: { pinHash, updatedAt: new Date() },
    });
  // A new PIN locks every device the old one opened, and starts the
  // person's wrong-PIN counts afresh: guesses at the old one mean nothing.
  await endSharedDeviceSessions({ userId });
  await clearPinBudget(personBudgetKey(userId));
  await clearSignInAttempts(personLockoutKey(userId));
  return pinStatus(userId);
}

/** Removes the PIN and badge; every device the person is unlocked on locks. */
export async function removePin(userId: string) {
  await db
    .delete(userDevicePinTable)
    .where(eq(userDevicePinTable.userId, userId));
  await endSharedDeviceSessions({ userId });
  return pinStatus(userId);
}

export async function setBadge(userId: string, rawCode: string) {
  const code = normalizeBadgeCode(rawCode);
  if (!code) throw new HTTPException(400, { message: "badgeCode: required" });
  const [row] = await db
    .update(userDevicePinTable)
    .set({ badgeCodeHash: hashBadgeCode(code), updatedAt: new Date() })
    .where(eq(userDevicePinTable.userId, userId))
    .returning({ userId: userDevicePinTable.userId });
  if (!row) {
    throw new HTTPException(409, { message: "Set a PIN before a badge code" });
  }
  return pinStatus(userId);
}

export async function removeBadge(userId: string) {
  await db
    .update(userDevicePinTable)
    .set({ badgeCodeHash: null, updatedAt: new Date() })
    .where(eq(userDevicePinTable.userId, userId));
  return pinStatus(userId);
}

/**
 * Who the lock screen lists: members of the workspace with a PIN, leaving
 * out floor operators an admin deactivated.
 */
export async function lockScreenPeople(workspaceId: string) {
  return db
    .select({ id: userTable.id, name: userTable.name })
    .from(userDevicePinTable)
    .innerJoin(userTable, eq(userTable.id, userDevicePinTable.userId))
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, userDevicePinTable.userId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .leftJoin(
      floorOperatorTable,
      eq(floorOperatorTable.userId, userDevicePinTable.userId),
    )
    .where(
      and(
        eq(userTable.kind, "human"),
        isNull(floorOperatorTable.deactivatedAt),
        sql`(${userTable.banned} is not true or (${userTable.banExpires} is not null and ${userTable.banExpires} <= now()))`,
      ),
    )
    .orderBy(asc(userTable.name))
    .limit(500);
}
