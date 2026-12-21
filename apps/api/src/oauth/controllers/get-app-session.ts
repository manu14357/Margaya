import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../../database";

/**
 * Who a workspace OAuth app acts for, and where: the person who connected
 * it and the app's workspace. Answers only an app's own token.
 */
async function getAppSession(input: {
  userId: string;
  workspaceId: string | null | undefined;
  readOnly: boolean;
}) {
  if (!input.workspaceId) {
    throw new HTTPException(403, {
      message: "Only an OAuth app's token can read this",
    });
  }
  const [user] = await db
    .select({
      id: schema.userTable.id,
      name: schema.userTable.name,
      email: schema.userTable.email,
      image: schema.userTable.image,
    })
    .from(schema.userTable)
    .where(eq(schema.userTable.id, input.userId))
    .limit(1);
  const [workspace] = await db
    .select({ id: schema.workspaceTable.id, name: schema.workspaceTable.name })
    .from(schema.workspaceTable)
    .where(eq(schema.workspaceTable.id, input.workspaceId))
    .limit(1);
  if (!user || !workspace)
    throw new HTTPException(401, { message: "Unauthorized" });
  return { user, workspace, write: !input.readOnly };
}

export default getAppSession;
