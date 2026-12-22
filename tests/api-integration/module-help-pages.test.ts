import { beforeEach, describe, expect, it } from "vitest";
import { defaultRolePayloads } from "../../apps/api/node_modules/@margaya/permissions";
import db, { type schema } from "../../apps/api/src/database";
import {
  trainingCourseTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";

// The intro card checklists of Planning, Training and the Configurator page
// (a page under Items with its own card).

type User = typeof schema.userTable.$inferSelect;
type Setup = {
  appKey: string;
  steps: { key: string; done: boolean }[];
  sampleData: { available: boolean; loaded: boolean };
};

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene(apps: string[]) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  for (const appKey of apps) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey,
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { app } = createApp();
  const setup = (as: User, key: string) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/workspace/${workspace.id}/apps/${key}/setup`);
  };
  return { owner, viewer, workspace, setup };
}

async function ok(response: Response) {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Setup;
}

const keys = (setup: Setup) => setup.steps.map((step) => step.key);

describe("intro card checklists of Planning, Training and Configurator", () => {
  it("lists each one's steps for readers, without sample data", async () => {
    const s = await scene(["items", "planning", "training"]);
    const planning = await ok(await s.setup(s.viewer, "planning"));
    expect(keys(planning)).toEqual(["settings", "itemPlanning", "firstRun"]);
    expect(planning.sampleData.available).toBe(false);

    const training = await ok(await s.setup(s.viewer, "training"));
    expect(keys(training)).toEqual(["firstCourse", "firstAssignment"]);

    const configurator = await ok(await s.setup(s.viewer, "configurator"));
    expect(configurator.appKey).toBe("configurator");
    expect(keys(configurator)).toEqual([
      "firstFamily",
      "materialProperty",
      "substance",
    ]);
    expect(configurator.steps.every((step) => !step.done)).toBe(true);
  });

  it("ticks a step once its record exists", async () => {
    const s = await scene(["training"]);
    await db.insert(trainingCourseTable).values({
      workspaceId: s.workspace.id,
      title: "Forklift basics",
    });
    const training = await ok(await s.setup(s.viewer, "training"));
    expect(training.steps).toEqual([
      { key: "firstCourse", done: true },
      { key: "firstAssignment", done: false },
    ]);
  });

  it("follows the Items switch for the Configurator page", async () => {
    const s = await scene(["training"]);
    const off = await s.setup(s.owner, "configurator");
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("APP_DISABLED");
  });

  it("needs the app's read permission", async () => {
    const s = await scene(["items", "training"]);
    const { training: _t, item: _i, ...rest } = defaultRolePayloads.viewer;
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "viewer",
      permission: JSON.stringify(rest),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect((await s.setup(s.viewer, "training")).status).toBe(403);
    expect((await s.setup(s.viewer, "configurator")).status).toBe(403);
    expect((await s.setup(s.owner, "training")).status).toBe(200);
  });

  it("refuses an unknown page", async () => {
    const s = await scene(["items"]);
    expect((await s.setup(s.owner, "nowhere")).status).toBe(400);
  });
});
