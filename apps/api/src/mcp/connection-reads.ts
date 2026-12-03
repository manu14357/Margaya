import { asc, eq } from "drizzle-orm";
import db from "../database";
import {
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";

// The two sign-in reads the "who am I" tools use, answered for an MCP or
// A2A connection without Better Auth: a connection is not a session, and
// must never be turned into one. Only the person and their workspaces; no
// token, no account or security fields.

export async function connectionIdentity(userId: string) {
  const [user] = await db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      emailVerified: userTable.emailVerified,
      image: userTable.image,
      createdAt: userTable.createdAt,
      updatedAt: userTable.updatedAt,
    })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  if (!user) return null;
  return { session: { userId: user.id }, user };
}

export async function connectionWorkspaces(userId: string) {
  return db
    .select({
      id: workspaceTable.id,
      name: workspaceTable.name,
      slug: workspaceTable.slug,
      logo: workspaceTable.logo,
      createdAt: workspaceTable.createdAt,
    })
    .from(workspaceUserTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, workspaceUserTable.workspaceId),
    )
    .where(eq(workspaceUserTable.userId, userId))
    .orderBy(asc(workspaceTable.createdAt));
}
