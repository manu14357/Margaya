import { eq } from "drizzle-orm";
import type db from "../database";
import { controlledDocumentRevisionTable } from "../database/schema";

/** A project was restricted or opened: its approved copies remember it. */
export async function keepCopiesRestricted(
  tx: Pick<typeof db, "update">,
  projectId: string,
  restricted: boolean,
) {
  await tx
    .update(controlledDocumentRevisionTable)
    .set({ bodyRestricted: restricted })
    .where(eq(controlledDocumentRevisionTable.bodyProjectId, projectId));
}
