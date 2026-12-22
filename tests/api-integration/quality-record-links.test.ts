import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemTable,
  qualityIssueLinkTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// NCR links to app records: the caller must be able to read the record
// through its own app, the record's name is read the same way (hidden
// otherwise), old free-text references stay as they were, and a record's
// page lists the NCRs that name it.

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
  // Reads NCRs but not items.
  await db.insert(workspaceRoleTable).values({
    workspaceId,
    role: "inspector",
    permission: JSON.stringify({
      workspace: ["read"],
      project: ["read"],
      task: ["read"],
      quality_issue: ["read"],
    }),
  });
  const inspector = await addWorkspaceMember(workspaceId, "member");
  await db
    .update(workspaceUserTable)
    .set({ role: "inspector" })
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, inspector.id),
      ),
    );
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
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: "BR-100",
      kind: "part",
      name: "Bracket",
      unitId: each?.id ?? "",
    })
    .returning();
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
  const issue = await ok(
    owner,
    "POST",
    `/quality/workspace/${workspaceId}/issues`,
    { projectId: project.id, title: "Bent bracket" },
  );
  return {
    owner,
    member,
    inspector,
    workspaceId,
    itemId: item?.id ?? "",
    issue,
    request,
    ok,
  };
}

describe("NCR record links", () => {
  it("links a readable record and names it for those who may read it", async () => {
    const s = await scene();
    const links = `/quality/issue/${s.issue.id}/links`;

    // An unknown record is not found.
    const missing = await s.request(s.member, "POST", links, {
      targetType: "record",
      recordType: "item",
      recordId: "nope",
    });
    expect(missing.status).toBe(404);

    const linked = await s.ok(s.member, "POST", links, {
      targetType: "record",
      recordType: "item",
      recordId: s.itemId,
    });
    const link = linked.links.find((row: Json) => row.targetType === "record");
    expect(link).toMatchObject({
      recordType: "item",
      targetId: s.itemId,
      label: null,
    });

    // Twice is refused.
    const again = await s.request(s.member, "POST", links, {
      targetType: "record",
      recordType: "item",
      recordId: s.itemId,
    });
    expect(again.status).toBe(409);

    const named = await s.ok(
      s.member,
      "GET",
      `/quality/issue/${s.issue.id}/record-links`,
    );
    expect(named.links).toEqual([
      expect.objectContaining({
        linkId: link.id,
        recordType: "item",
        recordId: s.itemId,
        hidden: false,
        number: "BR-100",
      }),
    ]);

    // Someone who reads NCRs but not items sees that a record is linked,
    // not which one.
    const blind = await s.ok(
      s.inspector,
      "GET",
      `/quality/issue/${s.issue.id}/record-links`,
    );
    expect(blind.links).toEqual([
      expect.objectContaining({ hidden: true, number: null, title: null }),
    ]);

    // The record's page lists the NCR.
    const listed = await s.ok(
      s.member,
      "GET",
      `/quality/workspace/${s.workspaceId}/issues?recordType=item&recordId=${s.itemId}`,
    );
    expect(listed.issues.map((row: Json) => row.id)).toEqual([s.issue.id]);
    const none = await s.ok(
      s.member,
      "GET",
      `/quality/workspace/${s.workspaceId}/issues?recordType=customer&recordId=${s.itemId}`,
    );
    expect(none.issues).toEqual([]);
  });

  it("needs the record's read permission and its app", async () => {
    const s = await scene();
    const links = `/quality/issue/${s.issue.id}/links`;
    const body = {
      targetType: "record",
      recordType: "item",
      recordId: s.itemId,
    };

    // The inspector may not edit NCRs at all.
    expect((await s.request(s.inspector, "POST", links, body)).status).toBe(
      403,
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
    expect((await s.request(s.member, "POST", links, body)).status).toBe(403);
  });

  it("keeps old free-text references readable", async () => {
    const s = await scene();
    await db.insert(qualityIssueLinkTable).values({
      issueId: s.issue.id,
      workspaceId: s.workspaceId,
      targetType: "reference",
      referenceKind: "po_line",
      referenceText: "PO-0042 line 3",
    });
    const detail = await s.ok(s.member, "GET", `/quality/issue/${s.issue.id}`);
    expect(detail.links).toEqual([
      expect.objectContaining({
        targetType: "reference",
        recordType: null,
        referenceKind: "po_line",
        referenceText: "PO-0042 line 3",
      }),
    ]);
  });
});
