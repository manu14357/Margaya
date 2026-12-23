import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  projectMemberTable,
  registerItemTable,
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

// CSV export of the module lists (NCRs, gauges, maintenance orders) through
// the shared record export route: the list's own filters, role visibility,
// restricted projects, other workspaces and the module switch.

type User = typeof schema.userTable.$inferSelect;
type AppKey = "quality" | "maintenance";

beforeEach(async () => {
  await resetTestDatabase();
});

async function ok<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

/** The CSV as rows of cells: quoted cells, "" escapes, CRLF rows. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (quoted) {
      if (char === '"' && body[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) rows.push([...row, cell]);
  return rows;
}

async function scene(apps: AppKey[] = ["quality", "maintenance"]) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const guest = await addWorkspaceMember(workspace.id, "guest");
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  for (const appKey of apps) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey,
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const exportList = (as: User, type: string, query = "") =>
    call(
      as,
      "GET",
      `/workspace/${workspace.id}/records/${type}/export${query ? `?${query}` : ""}`,
    );
  const csv = async (as: User, type: string, query = "") => {
    const res = await exportList(as, type, query);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    return parseCsv(await res.text());
  };
  const openIssue = async (title: string, body: Record<string, unknown> = {}) =>
    ok<{ id: string; number: string }>(
      await call(owner, "POST", `/quality/workspace/${workspace.id}/issues`, {
        projectId: project.id,
        title,
        ...body,
      }),
    );
  const raiseOrder = async (
    title: string,
    body: Record<string, unknown> = {},
  ) =>
    ok<{ id: string; number: string }>(
      await call(owner, "POST", "/maintenance/orders", {
        projectId: project.id,
        title,
        ...body,
      }),
    );
  const restrictProject = async () => {
    const insider = await addWorkspaceMember(workspace.id, "member");
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: insider.id,
      role: "member",
    });
    return insider;
  };
  return {
    owner,
    member,
    viewer,
    guest,
    workspace,
    project,
    call,
    exportList,
    csv,
    openIssue,
    raiseOrder,
    restrictProject,
  };
}

describe("NCR export", () => {
  it("exports the list with its filters, for every role that reads NCRs", async () => {
    const s = await scene();
    const first = await s.openIssue("Bore out of tolerance", {
      severity: "major",
    });
    await s.openIssue("Scratched housing", { severity: "minor" });

    const all = await s.csv(s.viewer, "quality_issue");
    expect(all[0]?.slice(0, 7)).toEqual([
      "number",
      "title",
      "task",
      "project",
      "assignees",
      "due_date",
      "status",
    ]);
    expect(all).toHaveLength(3);
    // Newest first, like the list.
    expect(all[1]?.[1]).toBe("Scratched housing");
    expect(all[2]?.[0]).toBe(first.number);
    expect(all[2]?.[6]).toBe("open");

    const major = await s.csv(s.member, "quality_issue", "severity=major");
    expect(major.slice(1).map((row) => row[1])).toEqual([
      "Bore out of tolerance",
    ]);
    const searched = await s.csv(s.owner, "quality_issue", "q=scratch");
    expect(searched.slice(1).map((row) => row[1])).toEqual([
      "Scratched housing",
    ]);
    // A value the list would refuse is ignored, not an error.
    const stale = await s.csv(s.owner, "quality_issue", "severity=bogus");
    expect(stale).toHaveLength(3);
  });

  it("hides the export from guests, and answers APP_DISABLED while Quality is off", async () => {
    const s = await scene(["maintenance"]);
    const off = await s.exportList(s.owner, "quality_issue");
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");

    // Workspace-wide routes answer 404 to a guest, as they do elsewhere.
    const on = await scene();
    expect((await on.exportList(on.guest, "quality_issue")).status).toBe(404);
  });

  it("leaves out NCRs of projects the caller can't see, and other workspaces'", async () => {
    const s = await scene();
    await s.openIssue("Secret supplier defect");
    const insider = await s.restrictProject();
    const other = await scene();
    await other.openIssue("Elsewhere defect");

    const outside = await s.csv(s.member, "quality_issue");
    expect(outside).toHaveLength(1);
    const inside = await s.csv(insider, "quality_issue");
    expect(inside.slice(1).map((row) => row[1])).toEqual([
      "Secret supplier defect",
    ]);
    const owner = await s.csv(s.owner, "quality_issue");
    expect(owner.map((row) => row[1])).not.toContain("Elsewhere defect");
  });
});

describe("gauge export", () => {
  it("exports gauges with their status filter; no project hides a gauge", async () => {
    const s = await scene();
    for (const code of ["MIC-1", "CAL-2"]) {
      const [item] = await db
        .insert(registerItemTable)
        .values({
          workspaceId: s.workspace.id,
          kind: "asset",
          name: `Gauge ${code}`,
          code,
        })
        .returning();
      if (!item) throw new Error("register item");
      await ok(await s.call(s.owner, "PUT", `/quality/gauge/${item.id}`, {}));
    }
    await s.restrictProject();

    const rows = await s.csv(s.member, "gauge");
    expect(rows[0]?.slice(0, 5)).toEqual([
      "number",
      "code",
      "name",
      "location",
      "status",
    ]);
    expect(
      rows
        .slice(1)
        .map((row) => row[1])
        .sort(),
    ).toEqual(["CAL-2", "MIC-1"]);
    expect(await s.csv(s.viewer, "gauge", "status=overdue")).toHaveLength(1);
    expect(await s.csv(s.viewer, "gauge", "q=mic")).toHaveLength(2);
    expect((await s.exportList(s.guest, "gauge")).status).toBe(404);
  });
});

describe("maintenance order export", () => {
  it("exports active orders by default and honours the status and search filters", async () => {
    const s = await scene();
    const order = await s.raiseOrder("Hydraulic leak", { impact: "planned" });
    await s.raiseOrder("Grease the spindle");

    const rows = await s.csv(s.viewer, "maintenance_order");
    expect(rows[0]?.slice(0, 5)).toEqual([
      "number",
      "title",
      "task",
      "project",
      "status",
    ]);
    expect(rows).toHaveLength(3);
    const leak = rows.find((row) => row[0] === order.number);
    expect(leak?.[1]).toBe("Hydraulic leak");
    expect(leak?.[7]).toBe("planned");
    expect(rows[0]).not.toContain("cost");

    const searched = await s.csv(s.member, "maintenance_order", "q=spindle");
    expect(searched.slice(1).map((row) => row[1])).toEqual([
      "Grease the spindle",
    ]);
    expect(
      await s.csv(s.member, "maintenance_order", "status=closed"),
    ).toHaveLength(1);
  });

  it("hides orders of restricted projects, other workspaces', hides them from guests and while the module is off", async () => {
    const s = await scene();
    await s.raiseOrder("Secret press repair");
    const insider = await s.restrictProject();
    const other = await scene();
    await other.raiseOrder("Elsewhere repair");

    expect(await s.csv(s.member, "maintenance_order")).toHaveLength(1);
    expect(
      (await s.csv(insider, "maintenance_order")).slice(1).map((r) => r[1]),
    ).toEqual(["Secret press repair"]);
    expect(
      (await s.csv(s.owner, "maintenance_order")).map((row) => row[1]),
    ).not.toContain("Elsewhere repair");
    expect((await s.exportList(s.guest, "maintenance_order")).status).toBe(404);

    const off = await scene(["quality"]);
    const res = await off.exportList(off.owner, "maintenance_order");
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("APP_DISABLED");
  });
});
