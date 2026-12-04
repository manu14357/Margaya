import { describe, expect, it } from "vitest";
import {
  projectLimitedDeviceReadAllowed,
  SHARED_DEVICE_PERMISSIONS,
  sharedDeviceKey,
  sharedDeviceRouteAllowed,
} from "../../../apps/api/src/shared-device/scope";

const device = {
  id: "d1",
  name: "Line 3 tablet",
  workspaceId: "w1",
  projectIds: null,
};
const allowed = (method: string, path: string) =>
  sharedDeviceRouteAllowed(method, path, device);

describe("what a shared device may call", () => {
  it("reaches routine task work", () => {
    expect(allowed("GET", "/api/project")).toBe(true);
    expect(allowed("GET", "/api/task/tasks/p1")).toBe(true);
    expect(allowed("PUT", "/api/task/status/t1")).toBe(true);
    expect(allowed("POST", "/api/comment/t1")).toBe(true);
    expect(allowed("POST", "/api/time-entry")).toBe(true);
    expect(allowed("POST", "/api/task-attachment/t1")).toBe(true);
    expect(allowed("GET", "/api/search")).toBe(true);
    expect(allowed("GET", "/api/shared-device/session")).toBe(true);
    expect(allowed("GET", "/api/config")).toBe(true);
    expect(allowed("GET", "/api/ws/user")).toBe(true);
    expect(allowed("GET", "/api/ws/p1")).toBe(true);
  });

  it("records inspections but leaves checklists and exports alone", () => {
    for (const [method, path] of [
      ["GET", "/api/inspection/project/p1/checklists"],
      ["GET", "/api/inspection/checklist/c1"],
      ["GET", "/api/inspection/task/t1"],
      ["POST", "/api/inspection/task/t1"],
      ["POST", "/api/inspection/task/t1/record"],
      ["GET", "/api/inspection/run/r1"],
      ["POST", "/api/inspection/run/r1/start"],
      ["PUT", "/api/inspection/run/r1/items/i1"],
      ["POST", "/api/inspection/run/r1/complete"],
      ["POST", "/api/inspection/run/r1/amend"],
      ["POST", "/api/inspection/run/r1/items/i1/follow-up"],
      ["DELETE", "/api/inspection/run/r1"],
      ["GET", "/api/inspection/project/p1/runs"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(true);
    }
    for (const [method, path] of [
      ["POST", "/api/inspection/project/p1/checklists"],
      ["PATCH", "/api/inspection/checklist/c1"],
      ["DELETE", "/api/inspection/checklist/c1"],
      ["GET", "/api/inspection/project/p1/runs/export"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("reads the asset register without changing it", () => {
    expect(allowed("GET", "/api/asset-register/a1")).toBe(true);
    expect(allowed("GET", "/api/asset-register/a1/history")).toBe(true);
    expect(allowed("GET", "/api/asset-register/task/t1")).toBe(true);
    expect(allowed("GET", "/api/asset-register/workspace/w1")).toBe(true);
    expect(allowed("GET", "/api/asset-register/workspace/w1/export")).toBe(
      false,
    );
    expect(allowed("PUT", "/api/asset-register/task/t1")).toBe(false);
    expect(allowed("PATCH", "/api/asset-register/a1")).toBe(false);
    expect(allowed("POST", "/api/asset-register/")).toBe(false);
    expect(allowed("DELETE", "/api/asset-register/a1")).toBe(false);
    expect(SHARED_DEVICE_PERMISSIONS.asset).toEqual(["read"]);
  });

  it("reads only its own workspace's people and permissions", () => {
    expect(allowed("GET", "/api/workspace/w1/members")).toBe(true);
    expect(allowed("GET", "/api/workspace/w1/permissions")).toBe(true);
    expect(allowed("GET", "/api/workspace/w2/members")).toBe(false);
    expect(allowed("PUT", "/api/workspace/w1/settings")).toBe(false);
    expect(allowed("GET", "/api/workspace/w1/settings")).toBe(false);
    expect(allowed("DELETE", "/api/workspace/w1/deletion")).toBe(false);
  });

  it("refuses account, keys, admin, settings and everything unknown", () => {
    for (const [method, path] of [
      ["GET", "/api/api-key"],
      ["POST", "/api/api-key"],
      ["GET", "/api/user/security"],
      ["DELETE", "/api/user/sessions/s1"],
      ["PUT", "/api/user/preferences"],
      ["PUT", "/api/user/avatar"],
      ["GET", "/api/notification"],
      ["GET", "/api/notification-preferences"],
      ["GET", "/api/instance-admin/users"],
      ["GET", "/api/billing/w1"],
      ["GET", "/api/audit-log"],
      ["POST", "/api/webhook"],
      ["POST", "/api/calendar-feed/workspace/w1"],
      ["GET", "/api/shared-device/workspace/w1"],
      ["PUT", "/api/shared-device/pin"],
      ["GET", "/api/shared-device/pin"],
      ["POST", "/api/ai/ask"],
      ["GET", "/api/page/x"],
      ["GET", "/api/whiteboard/x"],
      ["GET", "/api/ws/page/x"],
      ["GET", "/api/ws/whiteboard/x"],
      ["GET", "/api/task/export/p1"],
      ["POST", "/api/task/import/p1"],
      ["GET", "/api/home/preferences"],
      ["GET", "/api/favorite"],
      ["POST", "/api/oauth/anything"],
      ["GET", "/api/something-new"],
      ["GET", "/api/projects"],
      ["GET", "/api/tasks"],
    ] as const) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("reads preferences and time zone but never writes them", () => {
    expect(allowed("GET", "/api/user/preferences")).toBe(true);
    expect(allowed("GET", "/api/user/timezone")).toBe(true);
    expect(allowed("PUT", "/api/user/timezone")).toBe(false);
  });

  it("carries a ceiling shaped like a scoped key", () => {
    const key = sharedDeviceKey("u1", { ...device, projectIds: ["p1"] });
    expect(key).toMatchObject({
      id: "",
      userId: "u1",
      readOnly: false,
      projectIds: ["p1"],
      permissions: SHARED_DEVICE_PERMISSIONS,
      sharedDevice: { id: "d1", workspaceId: "w1" },
    });
    expect(sharedDeviceKey("u1", device).projectIds).toBeNull();
    // Routine work only: nothing that deletes, manages or administers.
    expect(SHARED_DEVICE_PERMISSIONS.task).not.toContain("delete");
    expect(SHARED_DEVICE_PERMISSIONS.workspace).toEqual(["read"]);
    for (const area of [
      "member",
      "invitation",
      "organization",
      "ac",
      "audit_log",
      "ai",
      "analytics",
      "page",
      "whiteboard",
    ]) {
      expect(SHARED_DEVICE_PERMISSIONS[area], area).toBeUndefined();
    }
  });
});

describe("workspace-wide reads of a device limited to projects", () => {
  const limited = { projectIds: ["p1"] };
  const read = (path: string, projectId?: string, method = "GET") =>
    projectLimitedDeviceReadAllowed(method, path, { projectId }, limited);

  it("passes only reads that narrow to the device's projects", () => {
    expect(read("/api/project")).toBe(true);
    expect(read("/api/workspace/w1/members")).toBe(true);
    expect(read("/api/workspace/w1/members/u1")).toBe(true);
    expect(read("/api/workspace/w1/permissions")).toBe(true);
    expect(read("/api/label/workspace/w1")).toBe(true);
    expect(read("/api/time-entry/running")).toBe(true);
    expect(read("/api/search")).toBe(true);
    expect(read("/api/activity/mine")).toBe(true);
    expect(read("/api/asset-register/workspace/w1")).toBe(true);
    expect(read("/api/asset-register/a1/history")).toBe(true);
    expect(read("/api/view/built-in")).toBe(true);
    expect(read("/api/view", "p1")).toBe(true);
  });

  it("refuses the rest, and every write", () => {
    expect(read("/api/view")).toBe(false);
    expect(read("/api/view", "p2")).toBe(false);
    expect(read("/api/task/by-key/w1/LIN-1")).toBe(false);
    expect(read("/api/time-entry/report")).toBe(false);
    expect(read("/api/project/access/mine")).toBe(false);
    expect(read("/api/custom-field/filter-values")).toBe(false);
    expect(read("/api/label/workspace/w1", undefined, "POST")).toBe(false);
    expect(read("/api/project", undefined, "OPTIONS")).toBe(false);
  });
});
