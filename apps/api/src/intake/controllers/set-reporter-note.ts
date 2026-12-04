import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { intakeItemTable } from "../../database/schema";
import { setReporterNote } from "../../intake-form/reporter";
import { publishIntakeItemUpdated } from "../events";
import { loadIntakeItem } from "../queries";

/** The public note on a request-form report; realtime hint, no email. */
export async function setIntakeReporterNote({
  itemId,
  workspaceId,
  userId,
  note,
}: {
  itemId: string;
  workspaceId: string;
  userId: string;
  note: string;
}) {
  const [row] = await db
    .select({ statusToken: intakeItemTable.statusToken })
    .from(intakeItemTable)
    .where(eq(intakeItemTable.id, itemId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Request not found" });
  if (!row.statusToken) {
    throw new HTTPException(400, {
      message: "Only request-form reports have a note for the reporter",
    });
  }
  await setReporterNote(itemId, note);
  const item = await loadIntakeItem(itemId);
  if (!item) throw new HTTPException(404, { message: "Request not found" });
  // "edited" adds no activity row; it refreshes open intake views.
  await publishIntakeItemUpdated({
    item,
    workspaceId,
    userId,
    action: "edited",
    previousStatus: item.status,
  });
  return item;
}
