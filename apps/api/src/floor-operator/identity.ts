import { randomInt } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import db from "../database";
import {
  floorOperatorTable,
  userDevicePinTable,
  userTable,
} from "../database/schema";
import { PIN_MIN_LENGTH, pinProblem } from "../shared-device/pin";

// Floor operators (D5): people who work only on the workspace's shared
// devices. They have a name, a role and a PIN, and no email, password,
// sign-in method, API key or connection. Their user row is an ordinary
// person's (kind "human"), so assignee pickers, @mentions and history work
// unchanged; the floor_operator row and the reserved address tell them apart.

/** Operators get a synthetic address that can never receive mail (RFC 2606). */
export const FLOOR_OPERATOR_EMAIL_DOMAIN = "floor.margaya.invalid";

export function floorOperatorEmail(id: string): string {
  return `operator-${id}@${FLOOR_OPERATOR_EMAIL_DOMAIN}`;
}

export function isFloorOperatorEmail(email: string | null | undefined) {
  return Boolean(
    email?.trim().toLowerCase().endsWith(`@${FLOOR_OPERATOR_EMAIL_DOMAIN}`),
  );
}

/**
 * Whether the account is a floor operator's: marked by its row (kept even
 * after removal) or by its reserved address, whichever is left.
 */
export async function isFloorOperator(
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) return false;
  const [row] = await db
    .select({
      email: userTable.email,
      operator: floorOperatorTable.userId,
    })
    .from(userTable)
    .leftJoin(floorOperatorTable, eq(floorOperatorTable.userId, userTable.id))
    .where(eq(userTable.id, userId))
    .limit(1);
  if (row) return Boolean(row.operator) || isFloorOperatorEmail(row.email);
  // No user row: an orphaned operator row still counts.
  const [orphan] = await db
    .select({ userId: floorOperatorTable.userId })
    .from(floorOperatorTable)
    .where(eq(floorOperatorTable.userId, userId))
    .limit(1);
  return Boolean(orphan);
}

/**
 * An operator removed through the general member screen instead of the
 * operator list: mark them removed and drop their PIN, as removeOperator
 * does, so they leave the operator count and no PIN is left behind.
 */
export async function retireRemovedOperator(
  workspaceId: string,
  userId: string | null | undefined,
) {
  if (!userId) return;
  const [retired] = await db
    .update(floorOperatorTable)
    .set({
      removedAt: sql`now()`,
      deactivatedAt: sql`coalesce(${floorOperatorTable.deactivatedAt}, now())`,
    })
    .where(
      and(
        eq(floorOperatorTable.userId, userId),
        eq(floorOperatorTable.workspaceId, workspaceId),
        isNull(floorOperatorTable.removedAt),
      ),
    )
    .returning({ userId: floorOperatorTable.userId });
  if (!retired) return;
  await db
    .delete(userDevicePinTable)
    .where(eq(userDevicePinTable.userId, userId));
}

/** Whether an address belongs to a floor operator. */
export async function isFloorOperatorAddress(
  email: string | null | undefined,
): Promise<boolean> {
  if (!email) return false;
  if (isFloorOperatorEmail(email)) return true;
  const [row] = await db
    .select({ userId: floorOperatorTable.userId })
    .from(userTable)
    .innerJoin(floorOperatorTable, eq(floorOperatorTable.userId, userTable.id))
    .where(sql`lower(${userTable.email}) = lower(${email.trim()})`)
    .limit(1);
  return Boolean(row);
}

/**
 * A new operator PIN: six random digits, never one of the easily guessed
 * shapes a person's own PIN refuses. Shown to the admin once; only its hash
 * is stored.
 */
export function generateOperatorPin(): string {
  for (;;) {
    let pin = "";
    for (let i = 0; i < PIN_MIN_LENGTH; i += 1) pin += String(randomInt(10));
    if (!pinProblem(pin)) return pin;
  }
}
