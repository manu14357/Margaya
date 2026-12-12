import { eq } from "drizzle-orm";
import { auditContext, requestActor } from "../audit-log/context";
import db from "../database";
import { userTable } from "../database/schema";

// Kept apart from yes-no.ts so reading the words needs no database.

/** The importing person's language: given, else the request's caller. */
export async function importerLocale(userId?: string | null) {
  const id = userId ?? requestActor(auditContext.getStore())?.userId ?? null;
  if (!id) return null;
  const [user] = await db
    .select({ locale: userTable.locale })
    .from(userTable)
    .where(eq(userTable.id, id))
    .limit(1);
  return user?.locale ?? null;
}
