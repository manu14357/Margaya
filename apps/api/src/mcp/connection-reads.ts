import { and, asc, eq, inArray } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";

// The two sign-in reads the "who am I" tools use, answered for an MCP or
// A2A connection and for a scoped API key without Better Auth: neither is a
// session, and must never be turned into one. Only the person and their workspaces; no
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

export async function connectionWorkspaces(
  userId: string,
  /** A project-limited key sees the workspaces of its projects only. */
  projectIds?: string[] | null,
) {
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
    .where(
      and(
        eq(workspaceUserTable.userId, userId),
        projectIds
          ? inArray(
              workspaceTable.id,
              db
                .select({ id: projectTable.workspaceId })
                .from(projectTable)
                .where(inArray(projectTable.id, projectIds)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(workspaceTable.createdAt));
}
