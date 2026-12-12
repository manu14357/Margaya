import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db from "../../apps/api/src/database";
import {
  maintenanceOrderTable,
  maintenanceSettingsTable,
  qualityIssueTemplateTable,
  workCenterTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { loadClosures } from "../../apps/api/src/schedule/closures";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { switchMaintenance } from "./helpers/machine-signals";
import { floorScene, type Json, ok, refused } from "./helpers/production-floor";
import { instructionScene } from "./helpers/work-instructions";

// Wave 7 production and quality decisions that have no older file of their
// own: NCR templates (E-5), the floor's finish with a work instruction open
// (P4-2) and a machine marked down from the floor (E-7).

let storageDir: string;
const events: { type: string; data: Json }[] = [];

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-w7-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  for (const type of [
    "maintenance.work_center_down",
    "quality.issue_templates_changed",
  ]) {
    await subscribeToEvent<Json>(type, async (data) => {
      events.push({ type, data });
    });
  }
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase();
  events.length = 0;
});

describe("NCR templates (E-5)", () => {
  async function scene() {
    const s = await floorScene();
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId: s.workspaceId, appKey: "quality", enabled: true })
      .onConflictDoUpdate({
        target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
        set: { enabled: true },
      });
    const w = `/quality/workspace/${s.workspaceId}`;
    return { ...s, member, viewer, w };
  }

  it("is read by anyone who reads NCRs and kept by settings managers", async () => {
    const s = await scene();
    const type = await ok(
      await s.request(s.owner, "POST", `${s.w}/issue-types`, {
        name: "Dimensional",
      }),
    );
    const body = {
      name: "B burr on cut edge",
      title: "Burr on the cut edge",
      description: "Deburr and check the next five.",
      source: "internal",
      severity: "major",
      issueTypeId: type.id,
      lineDescription: "Cut bracket",
    };
    for (const as of [s.member, s.viewer]) {
      expect(
        (await s.request(as, "POST", `${s.w}/issue-templates`, body)).status,
      ).toBe(403);
    }
    const made = await ok(
      await s.request(s.owner, "POST", `${s.w}/issue-templates`, body),
    );
    expect(made).toMatchObject({ ...body, id: expect.any(String) });
    expect(events.map((e) => e.type)).toContain(
      "quality.issue_templates_changed",
    );
    // Events say who and where, never what the template holds.
    expect(JSON.stringify(events)).not.toContain("Burr");

    const listed = await ok(
      await s.request(s.viewer, "GET", `${s.w}/issue-templates`),
    );
    expect(listed.templates.map((t: Json) => t.name)).toEqual([body.name]);

    // Names are unique ignoring case.
    expect(
      (
        await s.request(s.owner, "POST", `${s.w}/issue-templates`, {
          name: "b BURR on cut edge",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await s.request(s.owner, "POST", `${s.w}/issue-templates`, {
          name: "B unknown type",
          issueTypeId: "nope",
        })
      ).status,
    ).toBe(400);
    await ok(
      await s.request(s.owner, "PATCH", `/quality/issue-type/${type.id}`, {
        archived: true,
      }),
    );
    expect(
      (
        await s.request(s.owner, "POST", `${s.w}/issue-templates`, {
          name: "B archived type",
          issueTypeId: type.id,
        })
      ).status,
    ).toBe(400);

    const one = `${s.w}/issue-templates/${made.id}`;
    expect(
      (await s.request(s.member, "PATCH", one, { title: "Mine" })).status,
    ).toBe(403);
    const changed = await ok(
      await s.request(s.owner, "PATCH", one, { severity: null }),
    );
    expect(changed).toMatchObject({ severity: null, title: body.title });
    expect((await s.request(s.member, "DELETE", one)).status).toBe(403);
    expect(await ok(await s.request(s.owner, "DELETE", one))).toEqual({
      id: made.id,
    });
    expect((await s.request(s.owner, "DELETE", one)).status).toBe(404);
  });

  it("fills a new NCR with what the body leaves out", async () => {
    const s = await scene();
    const type = await ok(
      await s.request(s.owner, "POST", `${s.w}/issue-types`, {
        name: "Visual",
      }),
    );
    const template = await ok(
      await s.request(s.owner, "POST", `${s.w}/issue-templates`, {
        name: "B scratched paint",
        title: "Scratched paint",
        description: "Polish or repaint.",
        source: "customer",
        severity: "critical",
        issueTypeId: type.id,
        lineDescription: "Painted bracket",
      }),
    );
    const filled = await ok(
      await s.request(s.member, "POST", `${s.w}/issues`, {
        projectId: s.project.id,
        templateId: template.id,
      }),
    );
    expect(filled).toMatchObject({
      task: { title: "Scratched paint" },
      source: "customer",
      severity: "critical",
      issueType: { id: type.id },
      lineItems: [{ description: "Painted bracket" }],
    });

    // What the body says wins.
    const own = await ok(
      await s.request(s.member, "POST", `${s.w}/issues`, {
        projectId: s.project.id,
        templateId: template.id,
        title: "Paint run on the lid",
        severity: "minor",
        lines: [{ description: "Lid" }],
      }),
    );
    expect(own).toMatchObject({
      task: { title: "Paint run on the lid" },
      severity: "minor",
      source: "customer",
      lineItems: [{ description: "Lid" }],
    });

    // An archived type is left out, the rest still fills.
    await ok(
      await s.request(s.owner, "PATCH", `/quality/issue-type/${type.id}`, {
        archived: true,
      }),
    );
    const archived = await ok(
      await s.request(s.member, "POST", `${s.w}/issues`, {
        projectId: s.project.id,
        templateId: template.id,
      }),
    );
    expect(archived).toMatchObject({ issueType: null, severity: "critical" });

    // A template of another workspace is as good as none.
    const { user: stranger, workspace } = await createWorkspaceMember({
      role: "owner",
    });
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId: workspace.id, appKey: "quality", enabled: true });
    const { project } = await createProjectFixture({
      workspaceId: workspace.id,
    });
    const theirs = await s.request(
      stranger,
      "POST",
      `/quality/workspace/${workspace.id}/issues`,
      { projectId: project.id, templateId: template.id },
    );
    expect(theirs.status).toBe(404);
    expect(
      (
        await s.request(
          stranger,
          "PATCH",
          `/quality/workspace/${workspace.id}/issue-templates/${template.id}`,
          { title: "Taken" },
        )
      ).status,
    ).toBe(404);
    const [row] = await db
      .select()
      .from(qualityIssueTemplateTable)
      .where(eq(qualityIssueTemplateTable.id, template.id));
    expect(row?.title).toBe("Scratched paint");
  });
});

describe("finishing at the floor with a work instruction open (P4-2)", () => {
  it("passes the required steps only for work_order:supervise", async () => {
    const s = await instructionScene();
    const made = await s.instruction([{ title: "Check", required: true }]);
    const operation = await s.operation(made.versionId);
    const finish = `/production/${s.workspaceId}/floor/operations/${operation.id}/finish`;

    const plain = await s.request(s.member, "POST", finish, { good: "5" });
    expect(plain.status).toBe(422);
    expect(plain.text).toMatch(/instruction_not_(started|finished)/);

    // A member may update work orders, but not supervise them.
    const member = await s.request(s.member, "POST", finish, {
      good: "5",
      overrideReason: "Gauge is broken",
    });
    expect(member.status).toBe(403);
    expect(member.text).toContain("work_order:supervise");

    const admin = await s.request(s.admin, "POST", finish, {
      good: "5",
      overrideReason: "Gauge is broken",
    });
    expect(admin.status, admin.text).toBe(200);
  });
});

describe("a machine marked down from the floor (E-7)", () => {
  async function scene({ project = true } = {}) {
    const s = await floorScene();
    await switchMaintenance(s.workspaceId, true);
    if (project) {
      await db.insert(maintenanceSettingsTable).values({
        workspaceId: s.workspaceId,
        requestProjectId: s.project.id,
      });
    }
    const operator = await addWorkspaceMember(s.workspaceId, "operator");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    const down = (as = operator, workCenterId = s.saw, body: Json = {}) =>
      s.request(as, "POST", `${s.floor}/work-centers/${workCenterId}/down`, {
        note: "Spindle noise",
        ...body,
      });
    return { ...s, operator, viewer, down };
  }

  it("lets an operator stop work at the machine, the same way as other down signals", async () => {
    const s = await scene();
    const answer = await ok(await s.down());
    expect(answer).toEqual({
      workCenterId: s.saw,
      down: true,
      alreadyDown: false,
    });
    const orders = await db.select().from(maintenanceOrderTable);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      workCenterId: s.saw,
      impact: "down",
    });
    // The answer names nothing of the request project the operator may not see.
    expect(JSON.stringify(answer)).not.toContain(s.project.id);
    expect(events.map((e) => e.type)).toContain("maintenance.work_center_down");

    // The floor stops sending work there, and so does the plan.
    expect(
      await refused(await s.act(s.owner, s.first.cut, "start")),
    ).toMatchObject({ status: 422, codes: ["work_center_down"] });
    const centers = await ok(
      await s.request(s.operator, "GET", `${s.floor}/work-centers`),
    );
    expect(
      centers.workCenters.find((one: Json) => one.id === s.saw)?.down,
    ).toBe(true);
    const now = Date.now();
    const closures = await loadClosures(db, {
      workspaceId: s.workspaceId,
      now,
      horizon: now + 7 * 86_400_000,
    });
    expect(closures.get(s.saw)?.length).toBeGreaterThan(0);
    expect(closures.has(s.laser)).toBe(false);

    // A second press, or a second person, adds nothing.
    expect(await ok(await s.down(s.owner))).toMatchObject({
      alreadyDown: true,
    });
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(1);
  });

  it("refuses people without the floor right, unknown machines and bad notes", async () => {
    const s = await scene();
    expect((await s.down(s.viewer)).status).toBe(403);
    expect((await s.down(s.operator, "nope")).status).toBe(404);
    const other = await floorScene();
    expect((await s.down(s.operator, other.saw)).status).toBe(404);
    await db
      .update(workCenterTable)
      .set({ active: false })
      .where(eq(workCenterTable.id, s.laser));
    expect((await s.down(s.operator, s.laser)).status).toBe(404);
    expect((await s.down(s.operator, s.saw, { note: "  " })).status).toBe(400);
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(0);
  });

  it("says why when nobody can be told yet", async () => {
    const s = await scene({ project: false });
    const none = await s.down();
    expect(none.status).toBe(409);
    expect(await none.text()).toContain("Maintenance settings");
    await switchMaintenance(s.workspaceId, false);
    const off = await s.down();
    expect(off.status).toBe(409);
    expect(await off.text()).toContain("Maintenance app");
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(0);
  });
});
