import { eq } from "drizzle-orm";
import db from "../database";
import { userTable } from "../database/schema";

/** Who a drafted message is from. */
export async function personName(userId: string): Promise<string> {
  const [user] = await db
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return user?.name ?? "";
}
