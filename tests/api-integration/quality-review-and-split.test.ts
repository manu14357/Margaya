import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  controlledDocumentRevisionTable,
  pageTable,
  registerItemTable,
  taskAssigneeTable,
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

// Splitting an NCR line: part of a pending line's quantity moves to a new
// line with the same material, the parts add up, and a decided line or a
// quantity that is not strictly inside the line's is refused. Periodic review
// of a controlled document: due an interval after it took effect or was last
// reviewed, recorded only by someone who may approve documents.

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
  const reader = await addWorkspaceMember(workspaceId, "member");
  await db
    .update(workspaceUserTable)
    .set({ role: "inspector" })
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, reader.id),
      ),
    );
  const { project } = await createProjectFixture({ workspaceId });
  await db.insert(workspaceAppTable).values({
    workspaceId,
    appKey: "quality",
    enabled: true,
    enabledBy: owner.id,
  });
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
    return {
      status: res.status,
      json,
      text,
      type: res.headers.get("content-type") ?? "",
    };
  };
  const issue = (
    await request(owner, "POST", `/quality/workspace/${workspaceId}/issues`, {
      projectId: project.id,
      title: "Scratched covers",
      lines: [
        { description: "Cover, painted", lotOrSerial: "B-7", quantity: 10 },
      ],
    })
  ).json;
  const member = await addWorkspaceMember(workspaceId, "member");
  return { owner, member, reader, workspaceId, issue, request };
}

describe("NCR line split", () => {
  it("moves part of a pending line to a new line with the same material", async () => {
    const { owner, reader, issue, request } = await scene();
    const line = issue.lineItems[0];
    expect(line.quantity).toBe(10);
    const path = `/quality/issue/${issue.id}/lines/${line.id}/split`;

    const denied = await request(reader, "POST", path, { quantity: 4 });
    expect(denied.status).toBe(403);

    for (const quantity of [10, 12, 0]) {
      const refused = await request(owner, "POST", path, { quantity });
      expect(refused.status, String(quantity)).toBe(400);
    }

    const split = await request(owner, "POST", path, {
      quantity: 2.5,
      note: "Only the edge",
    });
    expect(split.status, split.text).toBe(200);
    const lines = split.json.lineItems as Json[];
    expect(lines).toHaveLength(2);
    const kept = lines.find((row) => row.id === line.id);
    const added = lines.find((row) => row.id !== line.id);
    expect(kept?.quantity).toBe(7.5);
    expect(added).toMatchObject({
      description: "Cover, painted",
      lotOrSerial: "B-7",
      quantity: 2.5,
      note: "Only the edge",
      disposition: "pending",
    });
  });

  it("refuses a decided line", async () => {
    const { owner, issue, request } = await scene();
    const line = issue.lineItems[0];
    const decided = await request(
      owner,
      "PUT",
      `/quality/issue/${issue.id}/lines/${line.id}/disposition`,
      { disposition: "use_as_is" },
    );
    expect(decided.status, decided.text).toBe(200);
    const refused = await request(
      owner,
      "POST",
      `/quality/issue/${issue.id}/lines/${line.id}/split`,
      { quantity: 3 },
    );
    expect(refused.status).toBe(409);
  });
});

describe("periodic review of a controlled document", () => {
  it("falls due an interval after it took effect and starts again when reviewed", async () => {
    const { owner, member, workspaceId, request } = await scene();
    const [page] = await db
      .insert(pageTable)
      .values({ workspaceId, title: "Cleaning steps", ownerId: owner.id })
      .returning();
    const list = `/quality/workspace/${workspaceId}/controlled-documents`;
    const made = (
      await request(member, "POST", list, {
        title: "Cleaning procedure",
        bodyPageId: page?.id,
      })
    ).json;
    const path = `/quality/controlled-document/${made.id}`;
    const first = `${path}/revisions/${made.revisions[0].id}`;

    // A draft has nothing in force to review.
    expect((await request(owner, "POST", `${path}/review`, {})).status).toBe(
      409,
    );
    expect((await request(member, "POST", `${first}/submit`)).status).toBe(200);
    expect((await request(owner, "POST", `${first}/approve`, {})).status).toBe(
      200,
    );

    expect(
      (await request(member, "PATCH", path, { reviewIntervalMonths: 0 }))
        .status,
    ).toBe(400);
    const set = await request(member, "PATCH", path, {
      reviewIntervalMonths: 12,
    });
    expect(set.status, set.text).toBe(200);
    expect(set.json.review).toMatchObject({ intervalMonths: 12, due: false });
    expect(set.json.review.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Thirteen months in force: due, and listed as due.
    await db
      .update(controlledDocumentRevisionTable)
      .set({ effectiveAt: new Date(Date.now() - 400 * 86_400_000) })
      .where(eq(controlledDocumentRevisionTable.id, made.revisions[0].id));
    const due = await request(owner, "GET", path);
    expect(due.json.review.due).toBe(true);
    const listed = await request(owner, "GET", `${list}?state=review_due`);
    expect(listed.json.documents.map((row: Json) => row.id)).toEqual([made.id]);

    // Recording it needs controlled_document:approve.
    expect((await request(member, "POST", `${path}/review`, {})).status).toBe(
      403,
    );
    const reviewed = await request(owner, "POST", `${path}/review`, {
      note: "Still matches the line",
    });
    expect(reviewed.status, reviewed.text).toBe(200);
    expect(reviewed.json.review).toMatchObject({
      due: false,
      lastReviewedBy: { id: owner.id },
    });
    expect(reviewed.json.review.dueOn > due.json.review.dueOn).toBe(true);
    const after = await request(owner, "GET", `${list}?state=review_due`);
    expect(after.json.documents).toEqual([]);

    // No interval: no review day.
    const off = await request(member, "PATCH", path, {
      reviewIntervalMonths: null,
    });
    expect(off.json.review).toMatchObject({ dueOn: null, due: false });
  });
});

describe("calibration summary PDF", () => {
  it("prints a gauge's calibrations for whoever may read gauges", async () => {
    const { owner, reader, workspaceId, request } = await scene();
    const [asset] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "asset", name: "Micrometer", code: "MIC-1" })
      .returning();
    const gauge = `/quality/gauge/${asset?.id}`;
    expect(
      (await request(owner, "PUT", gauge, { calibrationIntervalDays: 365 }))
        .status,
    ).toBe(200);
    const recorded = await request(owner, "POST", `${gauge}/calibrations`, {
      calibratedAt: new Date().toISOString(),
      result: "pass",
      standardUsed: "Gauge block set GB-2",
      asFound: [{ label: "25 mm", nominal: 25, reading: 25.002, unit: "mm" }],
      asLeft: [{ label: "25 mm", nominal: 25, reading: 25.0, unit: "mm" }],
    });
    expect(recorded.status, recorded.text).toBe(200);
    const pdf = `/workspace/${workspaceId}/records/gauge/${asset?.id}/pdf/calibration`;
    const printed = await request(owner, "GET", pdf);
    expect(printed.status, printed.text.slice(0, 200)).toBe(200);
    expect(printed.type).toContain("application/pdf");
    // Every gauge's records in one list, with filters.
    const all = `/quality/workspace/${workspaceId}/calibrations`;
    const listed = await request(owner, "GET", all);
    expect(listed.status, listed.text).toBe(200);
    expect(listed.json.records).toHaveLength(1);
    expect(listed.json.records[0]).toMatchObject({
      registerItemId: asset?.id,
      gaugeName: "Micrometer",
      result: "pass",
      standardUsed: "Gauge block set GB-2",
    });
    expect(listed.json.records[0].gaugeNumber).toBeTruthy();
    expect(
      (await request(owner, "GET", `${all}?result=fail`)).json.records,
    ).toEqual([]);
    expect(
      (await request(owner, "GET", `${all}?q=GB-2`)).json.records,
    ).toHaveLength(1);
    expect((await request(owner, "GET", `${all}?from=2-1-2026`)).status).toBe(
      400,
    );
    expect((await request(reader, "GET", all)).status).toBe(403);
    // The reader's role has no gauge:read.
    expect([403, 404]).toContain((await request(reader, "GET", pdf)).status);
  });
});

describe("quality dashboard period and my NCRs", () => {
  it("counts NCRs opened in a period and lists the caller's own", async () => {
    const { owner, member, reader, workspaceId, issue, request } =
      await scene();
    const board = `/quality/workspace/${workspaceId}/dashboard`;
    const today = new Date().toISOString().slice(0, 10);

    const now = await request(owner, "GET", board);
    expect(now.status, now.text).toBe(200);
    expect(now.json.period).toBeNull();
    expect(Array.isArray(now.json.bySupplier)).toBe(true);

    const inside = await request(
      owner,
      "GET",
      `${board}?from=${today}&to=${today}`,
    );
    expect(inside.json.period).toMatchObject({
      from: today,
      to: today,
      opened: 1,
      closed: 0,
    });
    const before = await request(
      owner,
      "GET",
      `${board}?from=2000-01-01&to=2000-01-31`,
    );
    expect(before.json.period.opened).toBe(0);
    expect(before.json.bySeverity.every((row: Json) => row.count === 0)).toBe(
      true,
    );
    expect((await request(owner, "GET", `${board}?from=1-1-2000`)).status).toBe(
      400,
    );
    // Without supplier:read, no supplier names.
    expect((await request(reader, "GET", board)).json.bySupplier).toBeNull();

    await db
      .insert(taskAssigneeTable)
      .values({ taskId: issue.task.id, userId: member.id });
    const list = `/quality/workspace/${workspaceId}/issues?mine=true`;
    const mine = await request(member, "GET", list);
    expect(mine.status, mine.text).toBe(200);
    expect(mine.json.issues.map((row: Json) => row.id)).toEqual([issue.id]);
    expect((await request(reader, "GET", list)).json.issues).toEqual([]);
  });
});
