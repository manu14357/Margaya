import { afterEach, describe, expect, it } from "vitest";
import { getVisibleProjectSections } from "./project-sections";
import {
  forgetSharedDeviceBrowser,
  idleRemainingMs,
  isSharedDeviceBrowser,
  isSharedDeviceMode,
  isSharedDeviceSession,
  markSharedDeviceBrowser,
  recentDevicePeople,
  rememberDevicePerson,
  setSharedDeviceMode,
  sharedDeviceLandingPath,
  sharedDeviceOf,
  sharedDevicePathAllowed,
} from "./shared-device";

afterEach(() => {
  forgetSharedDeviceBrowser();
});

describe("isSharedDeviceSession", () => {
  it("recognises only device-session tokens", () => {
    expect(isSharedDeviceSession({ session: { token: "mgys_abc" } })).toBe(
      true,
    );
    expect(isSharedDeviceSession({ session: { token: "AbC123" } })).toBe(false);
    expect(isSharedDeviceSession({ session: null })).toBe(false);
    expect(isSharedDeviceSession(null)).toBe(false);
  });
});

describe("shared device browser flag", () => {
  it("is set and cleared", () => {
    expect(isSharedDeviceBrowser()).toBe(false);
    markSharedDeviceBrowser();
    expect(isSharedDeviceBrowser()).toBe(true);
    forgetSharedDeviceBrowser();
    expect(isSharedDeviceBrowser()).toBe(false);
  });
});

describe("recent device people", () => {
  it("keeps the last six, newest first, and forgets them with the device", () => {
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "c"])
      rememberDevicePerson(id);
    expect(recentDevicePeople()).toEqual(["c", "g", "f", "e", "d", "b"]);
    forgetSharedDeviceBrowser();
    expect(recentDevicePeople()).toEqual([]);
  });
});

describe("sharedDeviceOf", () => {
  it("reads the device from event data and ignores anything else", () => {
    expect(
      sharedDeviceOf({ sharedDevice: { id: "d1", name: "Line 3" } }),
    ).toEqual({ id: "d1", name: "Line 3" });
    expect(sharedDeviceOf({ sharedDevice: { id: 1, name: "x" } })).toBeNull();
    expect(sharedDeviceOf({})).toBeNull();
    expect(sharedDeviceOf(null)).toBeNull();
    expect(sharedDeviceOf("text")).toBeNull();
  });
});

describe("idleRemainingMs", () => {
  it("counts down from the last activity", () => {
    expect(idleRemainingMs(0, 60_000, 2)).toBe(60_000);
    expect(idleRemainingMs(0, 120_000, 2)).toBe(0);
    expect(idleRemainingMs(0, 130_000, 2)).toBeLessThan(0);
  });
});

describe("sharedDeviceLandingPath", () => {
  it("opens the only project's board, else the projects list", () => {
    expect(
      sharedDeviceLandingPath({ workspaceId: "w1", projectId: "p1" }),
    ).toBe("/dashboard/workspace/w1/project/p1/board");
    expect(
      sharedDeviceLandingPath({ workspaceId: "w1", projectId: null }),
    ).toBe("/dashboard/workspace/w1/projects");
  });

  it("opens the shop floor where Production is on", () => {
    expect(
      sharedDeviceLandingPath({
        workspaceId: "w1",
        projectId: null,
        floor: true,
      }),
    ).toBe("/dashboard/workspace/w1/production/floor");
    expect(
      sharedDeviceLandingPath({
        workspaceId: "w1",
        projectId: "p1",
        floor: true,
      }),
    ).toBe("/dashboard/workspace/w1/project/p1/board");
  });
});

describe("sharedDevicePathAllowed", () => {
  const base = "/dashboard/workspace/w1";

  it("allows task work in the device's workspace", () => {
    for (const path of [
      `${base}/projects`,
      `${base}/search`,
      `${base}/views/all`,
      `${base}/task/LIN-4`,
      `${base}/project/p1`,
      `${base}/project/p1/board`,
      `${base}/project/p1/backlog`,
      `${base}/project/p1/spreadsheet`,
      `${base}/project/p1/task/t1`,
      `${base}/project/p1/views/v1`,
      `${base}/project/p1/inspections`,
      `${base}/project/p1/inspections/r1`,
      `${base}/assets`,
      `${base}/assets/a1`,
      `${base}/maintenance`,
      `${base}/maintenance/request`,
      `${base}/maintenance/scoreboard`,
      `${base}/maintenance/orders/o1`,
      `${base}/inventory`,
      `${base}/inventory/scan`,
      `${base}/production`,
      `${base}/people/clock`,
      `${base}/service/floor`,
      `${base}/service/floor/jobs/j1`,
      `${base}/production/floor`,
      `${base}/production/floor/operations/o1`,
      `${base}/production/floor/units/l1`,
      `${base}/production/floor/runs/r1`,
    ]) {
      expect(sharedDevicePathAllowed(path, "w1"), path).toBe(true);
    }
  });

  it("refuses everything else", () => {
    for (const path of [
      "/dashboard",
      "/dashboard/settings/account/security",
      "/dashboard/settings/workspace/shared-devices",
      base,
      `${base}/inbox`,
      `${base}/my-work`,
      `${base}/members`,
      `${base}/analytics`,
      `${base}/archives`,
      `${base}/page-collections/c1`,
      `${base}/project/p1/pages`,
      `${base}/project/p1/whiteboards/b1`,
      `${base}/project/p1/intake`,
      `${base}/project/p1/cycles`,
      `${base}/project/p1/analytics`,
      `${base}/project/p1/inspections/r1/extra`,
      `${base}/assets/a1/edit`,
      `${base}/maintenance/plans/p1`,
      `${base}/maintenance/work-centers/w1`,
      `${base}/costing`,
      `${base}/people`,
      `${base}/people/person/u1`,
      `${base}/service`,
      `${base}/service/jobs/j1`,
      `${base}/inventory/counts/c1`,
      `${base}/inventory/documents/d1`,
      `${base}/inventory/locations/l1`,
      `${base}/production/orders/o1`,
      `${base}/production/instructions/i1`,
      `${base}/purchasing`,
      "/dashboard/settings/projects/p1/inspections",
      "/dashboard/workspace/w2/projects",
      "/dashboard/workspace/w2/assets/a1",
    ]) {
      expect(sharedDevicePathAllowed(path, "w1"), path).toBe(false);
    }
  });
});

describe("shared device mode", () => {
  afterEach(() => setSharedDeviceMode(false));

  it("narrows project sections to task work", () => {
    const sections = [
      { id: "tasks", feature: null },
      { id: "views", feature: null },
      { id: "pages", feature: null },
      { id: "cycles", feature: null },
      { id: "inspections", feature: null },
    ] as unknown as Parameters<typeof getVisibleProjectSections>[1];
    const ids = () =>
      getVisibleProjectSections(() => true, sections).map((s) => s.id);
    expect(ids()).toEqual(["tasks", "views", "pages", "cycles", "inspections"]);
    setSharedDeviceMode(true);
    expect(isSharedDeviceMode()).toBe(true);
    expect(ids()).toEqual(["tasks", "views", "inspections"]);
  });
});
