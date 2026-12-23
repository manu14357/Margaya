import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { userTable, workspaceUserTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { PERSON_NOT_FOUND } from "./types";

// The people of a workspace: its members without AI agents. Guests are
// outside the company, so they are nobody's colleague here.

/** SQL: the joined member is a person of the company. */
export const isPersonSql = sql`${userTable.kind} <> 'agent' and ${workspaceUserTable.role} <> 'guest'`;

export async function peopleOf(
  executor: Executor,
  workspaceId: string,
  userIds?: readonly string[],
): Promise<
  { id: string; name: string; email: string; image: string | null }[]
> {
  if (userIds?.length === 0) return [];
  return executor
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      image: userTable.image,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        isPersonSql,
        userIds ? inArray(userTable.id, [...userIds]) : undefined,
      ),
    )
    .orderBy(asc(userTable.name), asc(userTable.id));
}

/** 404 for someone who isn't a person of the workspace. */
export async function assertPerson(
  executor: Executor,
  workspaceId: string,
  userId: string,
) {
  const [person] = await peopleOf(executor, workspaceId, [userId]);
  if (!person) throw new HTTPException(404, { message: PERSON_NOT_FOUND });
  return person;
}
