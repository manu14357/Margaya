import { eq } from "drizzle-orm";
import { expect } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createProjectFixture } from "./fixtures";

const STARTED_MINUTES_AGO = 90;

/** A timer someone started 90 minutes ago in the workspace; its entry id. */
export async function startTimer(workspaceId: string, userId: string) {
  const { project } = await createProjectFixture({ workspaceId });
  const [task] = await db
    .insert(schema.taskTable)
    .values({ projectId: project.id, title: "Timed", status: "to-do" })
    .returning();
  const [entry] = await db
    .insert(schema.timeEntryTable)
    .values({
      taskId: task?.id ?? "",
      userId,
      startTime: new Date(Date.now() - STARTED_MINUTES_AGO * 60_000),
    })
    .returning();
  return entry?.id ?? "";
}

async function timer(entryId: string) {
  const [entry] = await db
    .select()
    .from(schema.timeEntryTable)
    .where(eq(schema.timeEntryTable.id, entryId));
  return entry;
}

export async function expectRunning(entryId: string) {
  expect((await timer(entryId))?.endTime).toBeNull();
}

/** Stopped just now, with its hours kept. Returns whose it still is. */
export async function expectStopped(entryId: string) {
  const entry = await timer(entryId);
  expect(entry?.endTime).toBeInstanceOf(Date);
  expect(entry?.duration).toBeGreaterThanOrEqual(STARTED_MINUTES_AGO * 60);
  expect(entry?.duration).toBeLessThan((STARTED_MINUTES_AGO + 5) * 60);
  return entry?.userId ?? null;
}
