import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultRolePayloads } from "../../apps/api/node_modules/@margaya/permissions";
import { listAuditLog } from "../../apps/api/src/audit-log/controllers/list-audit-log";
import db, { schema } from "../../apps/api/src/database";
import {
  failureModeTable,
  gaugeTable,
  maintenanceOrderTable,
  moduleSampleRecordTable,
  registerItemTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { syncOrdersForTasks } from "../../apps/api/src/maintenance/orders";
import { auditRows } from "./helpers/audit-log";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Module help (the intro card's setup checklist and sample data), the CSV
// imports of gauges and failure modes on the shared record import, and the
// audit log of maintenance orders.

type User = typeof schema.userTable.$inferSelect;
type AppKey = "quality" | "maintenance" | "costing";

beforeEach(async () => {
  await resetTestDatabase();
});

async function ok<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

type Setup = {
  appKey: string;
  steps: { key: string; done: boolean }[];
  sampleData: { available: boolean; loaded: boolean; recordCount: number };
};
type Report = {
  dryRun: boolean;
  committed: boolean;
  total: number;
  create: number;
  update: number;
  skip: number;
  created: number;
  updated: number;
  ignoredColumns: string[];
  problems: { row: number; column: string | null; message: string }[];
};

async function scene(apps: AppKey[] = ["quality", "maintenance", "costing"]) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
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
  const ws = workspace.id;
  return {
    owner,
    admin,
    member,
    viewer,
    guest,
    workspace,
    project,
    call,
    setup: (as: User, appKey: string) =>
      call(as, "GET", `/workspace/${ws}/apps/${appKey}/setup`),
    load: (as: User, appKey: string) =>
      call(as, "POST", `/workspace/${ws}/apps/${appKey}/sample-data`, {
        locale: "en-US",
      }),
    remove: (as: User, appKey: string) =>
      call(as, "DELETE", `/workspace/${ws}/apps/${appKey}/sample-data`),
    importGauges: (as: User, csv: string, dryRun?: boolean) =>
      call(as, "POST", `/quality/workspace/${ws}/gauges/import`, {
        csv,
        ...(dryRun ? { dryRun } : {}),
      }),
    importFailureModes: (as: User, csv: string, dryRun?: boolean) =>
      call(as, "POST", `/maintenance/workspace/${ws}/failure-modes/import`, {
        csv,
        ...(dryRun ? { dryRun } : {}),
      }),
    asset: async (code: string, kind: "asset" | "location" = "asset") => {
      const [item] = await db
        .insert(registerItemTable)
        .values({ workspaceId: ws, kind, name: `Asset ${code}`, code })
        .returning();
      if (!item) throw new Error("register item");
      return item;
    },
  };
}

describe("module setup checklist", () => {
  it("lists the steps for readers, and refuses guests and switched-off modules", async () => {
    const s = await scene(["quality"]);
    const setup = await ok<Setup>(await s.setup(s.viewer, "quality"));
    expect(setup.steps.map((step) => step.key)).toEqual([
      "issueType",
      "firstIssue",
      "firstGauge",
    ]);
    expect(setup.steps.find((step) => step.key === "firstIssue")?.done).toBe(
      false,
    );
    expect(setup.sampleData).toMatchObject({
      available: true,
      loaded: false,
      recordCount: 0,
    });

    expect((await s.setup(s.guest, "quality")).status).toBe(404);
    const off = await s.setup(s.owner, "maintenance");
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");
  });

  it("ticks a step once its record exists", async () => {
    const s = await scene(["quality"]);
    await ok(
      await s.call(
        s.owner,
        "POST",
        `/quality/workspace/${s.workspace.id}/issues`,
        {
          projectId: s.project.id,
          title: "Real defect",
        },
      ),
    );
    const setup = await ok<Setup>(await s.setup(s.member, "quality"));
    expect(setup.steps.find((step) => step.key === "firstIssue")?.done).toBe(
      true,
    );
  });
});

describe("module sample data", () => {
  it("loads Quality samples once for admins, then removes them", async () => {
    const s = await scene();
    expect((await s.load(s.member, "quality")).status).toBe(403);
    expect((await s.remove(s.member, "quality")).status).toBe(403);
    expect((await s.remove(s.owner, "quality")).status).toBe(404);

    const loaded = await ok<Setup>(await s.load(s.admin, "quality"));
    expect(loaded.sampleData.loaded).toBe(true);
    expect(loaded.sampleData.recordCount).toBe(2);
    expect(loaded.steps.find((step) => step.key === "firstIssue")?.done).toBe(
      true,
    );
    const issues = await ok<{ issues: { task: { title: string } }[] }>(
      await s.call(
        s.viewer,
        "GET",
        `/quality/workspace/${s.workspace.id}/issues`,
      ),
    );
    expect(issues.issues.map((issue) => issue.task.title).sort()).toEqual([
      "Sample: Bore diameter over tolerance",
      "Sample: Supplier lot with scratched housings",
    ]);
    expect(await db.select().from(gaugeTable)).toHaveLength(1);

    const again = await s.load(s.owner, "quality");
    expect(again.status).toBe(409);

    const removed = await ok<{ removed: number; kept: number; setup: Setup }>(
      await s.remove(s.owner, "quality"),
    );
    expect(removed).toMatchObject({ removed: 2, kept: 0 });
    expect(removed.setup.sampleData).toMatchObject({
      loaded: false,
      recordCount: 0,
    });
    expect(await db.select().from(gaugeTable)).toHaveLength(0);
    const sampleProject = await db
      .select({ deletedAt: schema.projectTable.deletedAt })
      .from(schema.projectTable)
      .where(eq(schema.projectTable.name, "Sample: Nonconformances"));
    expect(sampleProject[0]?.deletedAt).toBeTruthy();
    expect(await db.select().from(moduleSampleRecordTable)).toHaveLength(0);

    // Removed, it can be loaded again.
    expect((await s.load(s.owner, "quality")).status).toBe(200);

    const audit = await auditRows(s.workspace.id);
    expect(
      audit
        .map((row) => row.action)
        .filter((action) => action.startsWith("workspace.sample_data")),
    ).toEqual([
      "workspace.sample_data_loaded",
      "workspace.sample_data_removed",
      "workspace.sample_data_loaded",
    ]);
  });

  it("keeps Maintenance samples that real work uses", async () => {
    const s = await scene();
    const loaded = await ok<Setup>(await s.load(s.owner, "maintenance"));
    expect(loaded.sampleData.recordCount).toBe(6);
    expect(loaded.steps.every((step) => step.key)).toBe(true);
    expect(loaded.steps.find((step) => step.key === "workCenter")?.done).toBe(
      true,
    );

    // A real order names a sample failure mode: that one must stay.
    const [mode] = await db
      .select()
      .from(failureModeTable)
      .where(
        and(
          eq(failureModeTable.workspaceId, s.workspace.id),
          eq(failureModeTable.name, "Sample: Spindle overheating"),
        ),
      );
    if (!mode) throw new Error("sample failure mode");
    await ok(
      await s.call(s.owner, "POST", "/maintenance/orders", {
        projectId: s.project.id,
        title: "Real repair",
        impact: "planned",
        suspectedFailureModeId: mode.id,
      }),
    );

    const removed = await ok<{ removed: number; kept: number }>(
      await s.remove(s.owner, "maintenance"),
    );
    expect(removed).toEqual(expect.objectContaining({ removed: 5, kept: 1 }));
    const modes = await db
      .select({ name: failureModeTable.name })
      .from(failureModeTable)
      .where(eq(failureModeTable.workspaceId, s.workspace.id));
    expect(modes.map((row) => row.name)).toEqual([
      "Sample: Spindle overheating",
    ]);
    const orders = await db
      .select({ id: maintenanceOrderTable.id })
      .from(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.workspaceId, s.workspace.id));
    expect(orders).toHaveLength(1);
  });

  it("loads a Costing sample budget and refuses a switched-off module", async () => {
    const s = await scene(["costing"]);
    const loaded = await ok<Setup>(await s.load(s.owner, "costing"));
    expect(loaded.sampleData.recordCount).toBe(1);
    expect(loaded.steps.find((step) => step.key === "budget")?.done).toBe(true);
    expect(loaded.steps.find((step) => step.key === "rate")?.done).toBe(false);
    const off = await s.load(s.owner, "quality");
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");
    expect(
      (await ok<{ removed: number }>(await s.remove(s.owner, "costing")))
        .removed,
    ).toBe(1);
  });
});

describe("module sample data rights", () => {
  // The workspace's admin role, edited: everything admins have but `drop`.
  async function adminWithout(
    workspaceId: string,
    drop: Record<string, string[] | "all">,
  ) {
    const statements: Record<string, string[]> = {};
    for (const [resource, actions] of Object.entries(
      defaultRolePayloads.admin as Record<string, string[]>,
    )) {
      const dropped = drop[resource];
      if (dropped === "all") continue;
      statements[resource] = actions.filter(
        (action) => !dropped?.includes(action),
      );
    }
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId,
      role: "admin",
      permission: JSON.stringify(statements),
    });
  }

  it("needs the module's own create rights to load its samples", async () => {
    const s = await scene();
    await adminWithout(s.workspace.id, {
      maintenance: ["create"],
      quality_issue: ["create"],
    });
    expect((await s.load(s.admin, "maintenance")).status).toBe(403);
    expect((await s.load(s.admin, "quality")).status).toBe(403);
    expect(await db.select().from(moduleSampleRecordTable)).toHaveLength(0);
    // Costing's sample needs cost:read and project:update, which it keeps.
    expect((await s.load(s.admin, "costing")).status).toBe(200);
  });

  it("needs work_center:manage to load the Maintenance samples", async () => {
    const s = await scene();
    await adminWithout(s.workspace.id, { work_center: ["manage"] });
    expect((await s.load(s.admin, "maintenance")).status).toBe(403);
  });

  it("needs project:delete to remove samples", async () => {
    const s = await scene();
    await ok(await s.load(s.owner, "costing"));
    await adminWithout(s.workspace.id, { project: ["delete"] });
    expect((await s.remove(s.admin, "costing")).status).toBe(403);
    expect((await s.remove(s.owner, "costing")).status).toBe(200);
  });
});

describe("gauge CSV import", () => {
  it("dry-runs, then makes and updates gauges by asset code", async () => {
    const s = await scene(["quality"]);
    const mic = await s.asset("MIC-1");
    await s.asset("CAL-2");
    await s.asset("ROOM-1", "location");
    await ok(await s.call(s.owner, "PUT", `/quality/gauge/${mic.id}`, {}));

    const csv = [
      "code,role,calibration_interval_days,owner,status",
      `mic-1,master,365,${s.member.email},due`,
      "CAL-2,,90,,",
    ].join("\n");
    const dry = await ok<Report>(await s.importGauges(s.owner, csv, true));
    expect(dry).toMatchObject({
      dryRun: true,
      committed: false,
      total: 2,
      create: 1,
      update: 1,
      problems: [],
    });
    expect(dry.ignoredColumns).toEqual(["status"]);
    expect(await db.select().from(gaugeTable)).toHaveLength(1);

    const done = await ok<Report>(await s.importGauges(s.owner, csv));
    expect(done).toMatchObject({ committed: true, created: 1, updated: 1 });
    const gauges = await db.select().from(gaugeTable);
    const byItem = new Map(gauges.map((row) => [row.registerItemId, row]));
    expect(byItem.get(mic.id)).toMatchObject({
      gaugeRole: "master",
      calibrationIntervalDays: 365,
      ownerId: s.member.id,
    });

    // Imported again unchanged, every row is skipped.
    const again = await ok<Report>(await s.importGauges(s.owner, csv));
    expect(again).toMatchObject({ skip: 2, created: 0, updated: 0 });
  });

  it("reports every problem and writes nothing", async () => {
    const s = await scene(["quality"]);
    await s.asset("MIC-1");
    await s.asset("ROOM-1", "location");
    const report = await ok<Report>(
      await s.importGauges(
        s.owner,
        [
          "code,role,calibration_interval_days,owner",
          "MIC-1,boss,0,nobody@example.test",
          "NOPE,,,",
          "ROOM-1,,,",
          "MIC-1,,,",
        ].join("\n"),
      ),
    );
    expect(report.committed).toBe(false);
    expect(report.problems.map((p) => [p.row, p.column])).toEqual([
      [2, "role"],
      [2, "calibration_interval_days"],
      [2, "owner"],
      [3, "code"],
      [4, "code"],
      [5, null],
    ]);
    expect(await db.select().from(gaugeTable)).toHaveLength(0);
    const missing = await ok<Report>(
      await s.importGauges(s.owner, "role\nmaster"),
    );
    expect(missing.problems[0]?.column).toBe("code");
  });

  it("needs gauge:update and the Quality module", async () => {
    const s = await scene(["maintenance"]);
    const off = await s.importGauges(s.owner, "code\nX");
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");
    const on = await scene(["quality"]);
    expect((await on.importGauges(on.viewer, "code\nX")).status).toBe(403);
    expect((await on.importGauges(on.guest, "code\nX")).status).toBe(404);
  });
});

describe("failure mode CSV import", () => {
  it("adds, updates and skips failure modes by name", async () => {
    const s = await scene(["maintenance"]);
    await ok(
      await s.call(
        s.owner,
        "POST",
        `/maintenance/workspace/${s.workspace.id}/failure-modes`,
        { name: "Leak" },
      ),
    );
    const csv = [
      "Failure mode,Type,Active",
      "leak,,no",
      "Overheating,quality,",
      "Belt wear,,",
    ].join("\n");
    const dry = await ok<Report>(
      await s.importFailureModes(s.owner, csv, true),
    );
    expect(dry).toMatchObject({ create: 2, update: 1, committed: false });
    const done = await ok<Report>(await s.importFailureModes(s.owner, csv));
    expect(done).toMatchObject({ committed: true, created: 2, updated: 1 });
    const rows = await db
      .select()
      .from(failureModeTable)
      .where(eq(failureModeTable.workspaceId, s.workspace.id));
    const byName = new Map(rows.map((row) => [row.name, row]));
    expect(byName.get("Leak")?.active).toBe(false);
    expect(byName.get("Overheating")?.type).toBe("quality");
    expect(byName.get("Belt wear")?.type).toBe("maintenance");
    const again = await ok<Report>(await s.importFailureModes(s.owner, csv));
    expect(again).toMatchObject({ skip: 3, created: 0, updated: 0 });

    const bad = await ok<Report>(
      await s.importFailureModes(s.owner, "name,type,active\n,odd,maybe"),
    );
    expect(bad.problems.map((p) => p.column)).toEqual([
      "name",
      "type",
      "active",
    ]);
  });

  it("needs maintenance:delete and the Maintenance module", async () => {
    const s = await scene(["maintenance"]);
    expect((await s.importFailureModes(s.member, "name\nX")).status).toBe(403);
    const off = await scene(["quality"]);
    const response = await off.importFailureModes(off.owner, "name\nX");
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("APP_DISABLED");
  });
});

describe("maintenance order audit log", () => {
  it("records create, update, status change and delete, by number", async () => {
    const s = await scene(["maintenance"]);
    const order = await ok<{
      id: string;
      number: string;
      task: { id: string };
    }>(
      await s.call(s.owner, "POST", "/maintenance/orders", {
        projectId: s.project.id,
        title: "Replace the belt",
        impact: "planned",
      }),
    );
    await ok(
      await s.call(s.owner, "PATCH", `/maintenance/orders/${order.id}`, {
        impact: "impact",
      }),
    );
    const [row] = await db
      .select({ taskId: maintenanceOrderTable.taskId })
      .from(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.id, order.id));
    if (!row) throw new Error("order");
    await db
      .update(schema.taskTable)
      .set({ userId: s.member.id })
      .where(eq(schema.taskTable.id, row.taskId));
    await syncOrdersForTasks([row.taskId], s.owner.id);
    await ok(
      await s.call(s.owner, "DELETE", `/maintenance/orders/${order.id}`),
    );

    const entries = (await auditRows(s.workspace.id)).filter((entry) =>
      entry.action.startsWith("maintenance."),
    );
    expect(entries.map((entry) => entry.action)).toEqual([
      "maintenance.order_created",
      "maintenance.order_updated",
      "maintenance.order_status_changed",
      "maintenance.order_deleted",
    ]);
    for (const entry of entries) {
      expect(entry.targetType).toBe("maintenance_order");
      expect(entry.targetId).toBe(order.id);
      expect(entry.targetLabel).toBe(order.number);
      expect(entry.metadata).toMatchObject({ projectId: s.project.id });
    }
    expect(entries[1]?.metadata).toMatchObject({ changed: ["impact"] });
    expect(entries[2]?.metadata).toMatchObject({
      from: "open",
      to: "assigned",
    });
    // Never the title.
    expect(JSON.stringify(entries)).not.toContain("Replace the belt");
  });

  it("tags entries with the project, so readers who can't see it never get them", async () => {
    const s = await scene(["maintenance"]);
    await ok(
      await s.call(s.owner, "POST", "/maintenance/orders", {
        projectId: s.project.id,
        title: "Secret repair",
        impact: "planned",
      }),
    );
    await auditRows(s.workspace.id);
    // Only owners and admins read the log, and they see every project, so
    // the reader's hidden projects are passed as the route would.
    const actions = async (hiddenProjectIds: string[]) =>
      (
        await listAuditLog(s.workspace.id, {
          action: "maintenance.",
          hiddenProjectIds,
        } as Parameters<typeof listAuditLog>[1])
      ).items.map((entry) => entry.action);
    expect(await actions([])).toEqual(["maintenance.order_created"]);
    expect(await actions([s.project.id])).toEqual([]);
  });
});
