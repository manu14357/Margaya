import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  changeRequestItemTable,
  itemMethodTable,
  itemTable,
  recordTaskLinkTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Starting a change request from an NCR: the request's task is made from
// the NCR, so each lists the other; only items on the NCR's lines can be
// attached, and the usual change request rights and the Items app apply.

beforeEach(async () => {
  await resetTestDatabase();
});

type User = Awaited<ReturnType<typeof createWorkspaceMember>>["user"];
// biome-ignore lint/suspicious/noExplicitAny: answers read as plain JSON
type Json = Record<string, any>;

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const workspaceId = workspace.id;
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const { project } = await createProjectFixture({ workspaceId });
  for (const appKey of ["items", "quality"]) {
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId, appKey, enabled: true, enabledBy: owner.id });
  }
  const [each] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const item = async (number: string) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `Part ${number}`,
        unitId: each?.id ?? "",
        supply: "make",
        revisionStatus: "released",
      })
      .returning();
    await db.insert(itemMethodTable).values({
      workspaceId,
      itemId: row?.id ?? "",
      version: 1,
      status: "active",
    });
    return row?.id ?? "";
  };
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    const res = await app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      json = { message: text };
    }
    return { status: res.status, json, text };
  };
  const ok = async (...args: Parameters<typeof request>) => {
    const res = await request(...args);
    expect(res.status < 300, res.text).toBe(true);
    return res.json;
  };
  return { owner, member, viewer, workspaceId, project, item, request, ok };
}

describe("starting a change request from an NCR", () => {
  it("raises it linked both ways with the NCR's items", async () => {
    const s = await scene();
    const bracket = await s.item("BR-1");
    const other = await s.item("OT-1");
    const issue = await s.ok(
      s.owner,
      "POST",
      `/quality/workspace/${s.workspaceId}/issues`,
      {
        projectId: s.project.id,
        title: "Cracked bracket",
        lines: [
          { itemId: bracket, description: "Bracket", quantity: 2 },
          { description: "Loose screws" },
        ],
      },
    );
    const path = `/quality/issue/${issue.id}/change-request`;

    // An item that is not on the NCR's lines is refused.
    const wrong = await s.request(s.member, "POST", path, {
      itemIds: [other],
    });
    expect(wrong.status).toBe(400);

    // A viewer may not.
    expect((await s.request(s.viewer, "POST", path, {})).status).toBe(403);

    const started = await s.ok(s.member, "POST", path, {
      reason: "Thicker wall",
      itemIds: [bracket],
    });
    expect(started.changeRequest.number).toMatch(/^CR-/);
    expect(started.issue.changeRequests).toEqual([
      expect.objectContaining({
        id: started.changeRequest.id,
        number: started.changeRequest.number,
        stage: "draft",
        taskId: started.changeRequest.taskId,
      }),
    ]);

    const change = await s.ok(
      s.member,
      "GET",
      `/change-request/${started.changeRequest.id}`,
    );
    expect(change.title ?? change.task?.title).toBe(
      `${issue.number} Cracked bracket`,
    );
    const items = await db
      .select({ itemId: changeRequestItemTable.itemId })
      .from(changeRequestItemTable)
      .where(
        eq(changeRequestItemTable.changeRequestId, started.changeRequest.id),
      );
    expect(items.map((row) => row.itemId)).toEqual([bracket]);

    // The request's task lists the NCR.
    const [link] = await db
      .select()
      .from(recordTaskLinkTable)
      .where(
        and(
          eq(recordTaskLinkTable.recordType, "quality_issue"),
          eq(recordTaskLinkTable.recordId, issue.id),
          eq(recordTaskLinkTable.taskId, started.changeRequest.taskId),
        ),
      );
    expect(link?.role).toBe("created_from");
    const records = await s.ok(
      s.member,
      "GET",
      `/workspace/${s.workspaceId}/tasks/${started.changeRequest.taskId}/records`,
    );
    expect(JSON.stringify(records)).toContain(issue.id);

    // The NCR's detail keeps listing it.
    const detail = await s.ok(s.member, "GET", `/quality/issue/${issue.id}`);
    expect(detail.changeRequests).toHaveLength(1);
  });

  it("needs the Items app", async () => {
    const s = await scene();
    const issue = await s.ok(
      s.owner,
      "POST",
      `/quality/workspace/${s.workspaceId}/issues`,
      { projectId: s.project.id, title: "Burr" },
    );
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "items"),
        ),
      );
    const off = await s.request(
      s.owner,
      "POST",
      `/quality/issue/${issue.id}/change-request`,
      {},
    );
    expect(off.status).toBe(403);
  });
});
