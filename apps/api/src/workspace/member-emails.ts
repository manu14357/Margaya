import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import {
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";
import {
  builtInRoleStatements,
  customRoleStatements,
  hasWorkspacePermission,
} from "../utils/require-workspace-permission";

// Who sees other members' email addresses. "everyone" keeps every
// member's view as it was; "admins" leaves them to the people who manage
// members, who need them to invite, change roles and remove people. Everyone
// always sees their own.

export const MEMBER_EMAIL_VISIBILITIES = ["everyone", "admins"] as const;
export type MemberEmailVisibility = (typeof MEMBER_EMAIL_VISIBILITIES)[number];

/** The permission that keeps other members' emails visible under "admins". */
export const SEE_MEMBER_EMAILS = { member: ["update"] };

/** A stored value; anything unexpected reads as the narrower setting. */
export function memberEmailVisibilityOf(
  value: string | null | undefined,
): MemberEmailVisibility {
  return value === "everyone" ? "everyone" : "admins";
}

export async function memberEmailVisibility(
  workspaceId: string,
): Promise<MemberEmailVisibility> {
  const [row] = await db
    .select({ value: workspaceTable.memberEmailVisibility })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  // No workspace, no members to hide.
  return row ? memberEmailVisibilityOf(row.value) : "everyone";
}

/** For a request whose workspace middleware set `workspaceId`. */
export async function canSeeMemberEmails(c: Context): Promise<boolean> {
  const workspaceId = c.get("workspaceId") as string | undefined;
  if (!workspaceId) return false;
  if ((await memberEmailVisibility(workspaceId)) === "everyone") return true;
  return hasWorkspacePermission(c, SEE_MEMBER_EMAILS);
}

/**
 * For a signed-in person outside a Hono request (the auth server's member
 * reads): instance admins, and members whose role grants member:update.
 */
export async function userCanSeeMemberEmails(
  userId: string,
  workspaceId: string,
): Promise<boolean> {
  if ((await memberEmailVisibility(workspaceId)) === "everyone") return true;
  const [user] = await db
    .select({ role: userTable.role })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  if (user?.role === "admin") return true;
  const role = await memberRole(userId, workspaceId);
  if (!role) return false;
  const statements =
    (await customRoleStatements(workspaceId, role)) ??
    builtInRoleStatements(role);
  return Object.entries(SEE_MEMBER_EMAILS).every(([resource, actions]) =>
    actions.every((action) => statements?.[resource]?.includes(action)),
  );
}

async function memberRole(userId: string, workspaceId: string) {
  const [member] = await db
    .select({ role: workspaceUserTable.role })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  return member?.role ?? null;
}

/** The row without its email, unless the viewer may see it or it is theirs. */
export function withVisibleEmail<T extends { email?: string }>(
  row: T,
  rowUserId: string,
  viewer: { userId: string | undefined; seesEmails: boolean },
): T {
  if (viewer.seesEmails || rowUserId === viewer.userId) return row;
  const { email: _hidden, ...rest } = row;
  return rest as T;
}
