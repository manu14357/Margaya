import { and, eq } from "drizzle-orm";
import { vi } from "vitest";
import db from "../../../apps/api/src/database";
import {
  attendanceEntryTable,
  memberProfileTable,
  peopleSettingsTable,
  taskTable,
  timeEntryTable,
  timeWeekTable,
  userTable,
  workspaceAppTable,
} from "../../../apps/api/src/database/schema";
import { createApp } from "../../../apps/api/src/index";
import { mockAuthenticatedSession } from "./auth";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./fixtures";
import type { Json, User } from "./production-floor";

/** A Monday far enough back that everything in its week is over. */
export const MONDAY = "2026-03-02";

/**
 * A workspace with People, attendance and week sign-off on: an owner, an
 * admin, a lead who manages Mia, Mia and Noah (both plain members) and a
 * viewer and a guest. One project with one task.
 */
export async function hoursScene(options: { apps?: string[] } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  await db.insert(workspaceAppTable).values(
    ["people", ...(options.apps ?? [])].map((appKey) => ({
      workspaceId,
      appKey: appKey as "people",
      enabled: true,
      enabledBy: owner.id,
    })),
  );
  await db.insert(peopleSettingsTable).values({
    workspaceId,
    attendance: true,
    weekSignOff: true,
  });
  const member = async (role: string, name: string): Promise<User> => {
    const { id } = await addWorkspaceMember(workspaceId, role);
    const [named] = await db
      .update(userTable)
      .set({ name })
      .where(eq(userTable.id, id))
      .returning();
    if (!named) throw new Error("member");
    return named;
  };
  const admin = await member("admin", "Ana Admin");
  const lead = await member("member", "Lee Lead");
  const mia = await member("member", "Mia Maker");
  const noah = await member("member", "Noah Nobody");
  const viewer = await member("viewer", "Vic Viewer");
  const guest = await member("guest", "Gus Guest");
  await db
    .insert(memberProfileTable)
    .values({ workspaceId, userId: mia.id, managerId: lead.id });
  const { project } = await createProjectFixture({
    workspaceId,
    name: "Line one",
    slug: "ONE",
  });
  const task = async (title: string, projectId = project.id, number = 1) => {
    const [row] = await db
      .insert(taskTable)
      .values({ projectId, title, number, status: "to-do", position: number })
      .returning();
    if (!row) throw new Error("task");
    return row;
  };
  const first = await task("Build the frame");
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: Json,
    headers: Record<string, string> = {},
  ) => {
    vi.restoreAllMocks();
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const people = `/people/${workspaceId}`;
  /** Logs time through the real route. */
  const log = (
    as: User,
    start: string,
    end: string | undefined,
    taskId = first.id,
  ) =>
    request(as, "POST", "/time-entry", {
      taskId,
      startTime: start,
      ...(end ? { endTime: end } : {}),
    });
  const submit = (as: User, weekStart = MONDAY) =>
    request(as, "POST", `${people}/weeks/submit`, { weekStart });
  const decide = (
    as: User,
    weekId: string,
    action: "approve" | "return" | "reopen" | "withdraw",
    reason?: string,
  ) =>
    request(
      as,
      "POST",
      `${people}/weeks/${weekId}/${action}`,
      reason ? { reason } : {},
    );
  const correct = (
    as: User,
    entryId: string,
    seconds: number,
    reason = "Typo",
  ) =>
    request(as, "POST", `${people}/weeks/entries/${entryId}/correct`, {
      seconds,
      reason,
    });
  const week = (as: User, userId: string, weekStart = MONDAY) =>
    request(as, "GET", `${people}/weeks/${userId}/${weekStart}`);
  return {
    app,
    workspaceId,
    owner,
    admin,
    lead,
    mia,
    noah,
    viewer,
    guest,
    project,
    first,
    task,
    request,
    people,
    log,
    submit,
    decide,
    correct,
    week,
  };
}

export type HoursScene = Awaited<ReturnType<typeof hoursScene>>;

export const weekRowOf = async (workspaceId: string, userId: string) => {
  const [row] = await db
    .select()
    .from(timeWeekTable)
    .where(
      and(
        eq(timeWeekTable.workspaceId, workspaceId),
        eq(timeWeekTable.userId, userId),
      ),
    );
  return row;
};

export const entriesOf = (userId: string) =>
  db
    .select()
    .from(timeEntryTable)
    .where(eq(timeEntryTable.userId, userId))
    .orderBy(timeEntryTable.createdAt);

export const attendanceOf = (userId: string) =>
  db
    .select()
    .from(attendanceEntryTable)
    .where(eq(attendanceEntryTable.userId, userId))
    .orderBy(attendanceEntryTable.clockIn);

/** Puts an entry in as the clock would have, at some earlier time. */
export async function clocked(
  scene: Pick<HoursScene, "workspaceId">,
  userId: string,
  clockIn: Date | string,
  clockOut: Date | string | null = null,
) {
  const [row] = await db
    .insert(attendanceEntryTable)
    .values({
      workspaceId: scene.workspaceId,
      userId,
      clockIn: new Date(clockIn),
      clockOut: clockOut === null ? null : new Date(clockOut),
    })
    .returning();
  if (!row) throw new Error("attendance");
  return row;
}
