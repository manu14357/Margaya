import { and, asc, eq, gt, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { userTable, workspaceUserTable } from "../../database/schema";
import { withVisibleEmail } from "../member-emails";

export const UNKNOWN_MEMBER_CURSOR = "Unknown cursor";

/** The page size when only a cursor is given. */
export const DEFAULT_PAGED_LIMIT = 100;
export const MAX_MEMBERS_PAGE = 500;

type MembersPage = {
  /** Page size; without it every member is returned, as before paging. */
  limit?: number;
  /** The id of the last member of the previous page. */
  cursor?: string;
};

/**
 * The workspace's members, by name then id when paged. Emails the viewer may
 * not see (workspace/member-emails.ts) are left out; their own always stays.
 */
async function getWorkspaceMembers(
  workspaceId: string,
  viewer: { userId: string | undefined; seesEmails: boolean },
  page: MembersPage = {},
) {
  const inWorkspace = eq(workspaceUserTable.workspaceId, workspaceId);
  let after: ReturnType<typeof or> | undefined;
  if (page.cursor !== undefined) {
    const [last] = await db
      .select({ id: userTable.id, name: userTable.name })
      .from(workspaceUserTable)
      .innerJoin(userTable, eq(workspaceUserTable.userId, userTable.id))
      .where(and(inWorkspace, eq(workspaceUserTable.userId, page.cursor)))
      .limit(1);
    if (!last) {
      throw new HTTPException(400, { message: UNKNOWN_MEMBER_CURSOR });
    }
    after = or(
      gt(userTable.name, last.name),
      and(eq(userTable.name, last.name), gt(userTable.id, last.id)),
    );
  }

  const query = db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      image: userTable.image,
      role: workspaceUserTable.role,
      kind: userTable.kind,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(workspaceUserTable.userId, userTable.id))
    .where(after ? and(inWorkspace, after) : inWorkspace);

  const members =
    page.limit === undefined && page.cursor === undefined
      ? await query
      : await query
          .orderBy(asc(userTable.name), asc(userTable.id))
          .limit(page.limit ?? DEFAULT_PAGED_LIMIT);

  return members.map((member) => withVisibleEmail(member, member.id, viewer));
}

export default getWorkspaceMembers;
