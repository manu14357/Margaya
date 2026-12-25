import { describe, expect, it } from "vitest";
import {
  projectLimitedDeviceReadAllowed,
  SHARED_DEVICE_PERMISSIONS,
  sharedDeviceDeleteAllowed,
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

  it("sees maintenance and reports problems, but changes nothing else", () => {
    for (const path of [
      "/api/workspace/w1/apps",
      "/api/maintenance/workspace/w1/orders",
      "/api/maintenance/workspace/w1/work-centers",
      "/api/maintenance/workspace/w1/failure-modes",
      "/api/maintenance/workspace/w1/settings",
      "/api/maintenance/workspace/w1/scoreboard",
      "/api/maintenance/orders/o1",
      "/api/maintenance/task/t1",
      "/api/maintenance/work-centers/wc1",
      "/api/maintenance/work-centers/wc1/summary",
      "/api/maintenance/assets/a1/summary",
    ]) {
      expect(allowed("GET", path), path).toBe(true);
    }
    expect(allowed("POST", "/api/maintenance/workspace/w1/requests")).toBe(
      true,
    );
    for (const [method, path] of [
      ["GET", "/api/workspace/w2/apps"],
      ["PUT", "/api/workspace/w1/apps/maintenance"],
      ["GET", "/api/workspace/w1/apps/maintenance/settings"],
      ["GET", "/api/maintenance/workspace/w1/orders/export"],
      ["GET", "/api/maintenance/workspace/w1/work-centers/export"],
      ["GET", "/api/maintenance/workspace/w1/plans"],
      ["GET", "/api/maintenance/workspace/w1/kpis"],
      ["POST", "/api/maintenance/orders"],
      ["PATCH", "/api/maintenance/orders/o1"],
      ["DELETE", "/api/maintenance/orders/o1"],
      ["PUT", "/api/maintenance/workspace/w1/settings"],
      ["POST", "/api/maintenance/workspace/w1/work-centers"],
      ["PATCH", "/api/maintenance/work-centers/wc1"],
      ["POST", "/api/maintenance/workspace/w1/failure-modes"],
      ["POST", "/api/maintenance/plans/p1/generate"],
      ["GET", "/api/costing/workspace/w1/settings"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
    expect(SHARED_DEVICE_PERMISSIONS.maintenance).toEqual(["read", "create"]);
    expect(SHARED_DEVICE_PERMISSIONS.work_center).toEqual(["read"]);
    expect(SHARED_DEVICE_PERMISSIONS.costing).toBeUndefined();
  });

  it("makes the Scan page's stock calls and no other", () => {
    for (const [method, path] of [
      ["GET", "/api/inventory/w1/scan"],
      ["GET", "/api/inventory/w1/scan/bins/b1"],
      ["GET", "/api/inventory/w1/scan/items/i1"],
      ["GET", "/api/inventory/w1/counts"],
      ["GET", "/api/inventory/w1/counts/c1"],
      ["GET", "/api/inventory/w1/counts/c1/lines"],
      ["POST", "/api/inventory/w1/counts/c1/entries"],
      ["POST", "/api/inventory/w1/moves"],
      ["GET", "/api/lots/w1/items/i1/lots"],
      // The floor's picking screen: the lists, one list, one line at a time.
      ["GET", "/api/inventory/w1/picking-lists"],
      ["GET", "/api/inventory/w1/picking-lists/d1"],
      ["PUT", "/api/inventory/w1/picking-lists/d1/lines/l1"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(true);
      const elsewhere = path.replace("/w1/", "/w2/");
      expect(allowed(method, elsewhere), `${method} ${elsewhere}`).toBe(false);
    }
    for (const [method, path] of [
      // Counts: planning, finishing, posting, editing, files.
      ["GET", "/api/lots/w2/items/i1/lots"],
      ["GET", "/api/lots/w1/items/i1/settings"],
      ["GET", "/api/lots/w1/settings"],
      ["POST", "/api/inventory/w1/counts"],
      ["PATCH", "/api/inventory/w1/counts/c1"],
      ["DELETE", "/api/inventory/w1/counts/c1"],
      ["POST", "/api/inventory/w1/counts/c1/start"],
      ["POST", "/api/inventory/w1/counts/c1/confirm"],
      ["POST", "/api/inventory/w1/counts/c1/reopen"],
      ["POST", "/api/inventory/w1/counts/c1/post"],
      ["POST", "/api/inventory/w1/counts/c1/cancel"],
      ["PATCH", "/api/inventory/w1/counts/c1/lines/l1"],
      ["DELETE", "/api/inventory/w1/counts/c1/lines/l1"],
      ["POST", "/api/inventory/w1/counts/c1/import"],
      ["GET", "/api/inventory/w1/counts/c1/export"],
      // Documents, bins, stock lists, planning, kanban and settings.
      ["POST", "/api/inventory/w1/adjustments"],
      ["GET", "/api/inventory/w1/documents"],
      ["POST", "/api/inventory/w1/documents"],
      ["GET", "/api/inventory/w1/documents/d1"],
      ["POST", "/api/inventory/w1/documents/d1/post"],
      ["POST", "/api/inventory/w1/documents/d1/void"],
      ["GET", "/api/inventory/w1/stock"],
      ["GET", "/api/inventory/w1/stock/item-options"],
      ["GET", "/api/inventory/w1/movements"],
      ["GET", "/api/inventory/w1/locations"],
      ["POST", "/api/inventory/w1/locations"],
      ["PATCH", "/api/inventory/w1/locations/b1"],
      ["PUT", "/api/inventory/w1/planning"],
      ["POST", "/api/inventory/w1/kanban/k1/scan"],
      ["GET", "/api/inventory/w1/settings"],
      ["PUT", "/api/inventory/w1/settings"],
      ["POST", "/api/inventory/w1/moves/m1"],
      ["GET", "/api/inventory/w1/moves"],
      ["PUT", "/api/inventory/w1/moves"],
      ["POST", "/api/inventory/w1/scan"],
      ["GET", "/api/inventory/w1/scan/bins/b1/export"],
      ["GET", "/api/inventory/w1x/counts"],
      ["GET", "/api/purchasing/w1/orders"],
      ["GET", "/api/workspace/w1/scan"],
      ["GET", "/api/workspace/w1/records/inventory_count/export"],
      ["GET", "/api/workspace/w1/records/inventory_count/c1/history"],
      // Picking: making, assigning, finishing and taking back are not a
      // device's, and a list opens only as a picking list.
      ["POST", "/api/inventory/w1/picking-lists"],
      ["PATCH", "/api/inventory/w1/picking-lists/d1"],
      ["PUT", "/api/inventory/w1/picking-lists/d1"],
      ["POST", "/api/inventory/w1/picking-lists/d1/lines/l1"],
      ["GET", "/api/inventory/w1/picking-lists/d1/lines/l1"],
      ["POST", "/api/inventory/w1/documents/d1/finish"],
      ["POST", "/api/inventory/w1/documents/d1/lines/l1/undo"],
      ["POST", "/api/inventory/w1/documents/d1/lines/l1/pick"],
      [
        "GET",
        "/api/workspace/w1/records/inventory_document/d1/pdf/picking-list",
      ],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
    expect(SHARED_DEVICE_PERMISSIONS.stock).not.toContain("adjust");
    expect(SHARED_DEVICE_PERMISSIONS.purchasing).toBeUndefined();
    expect(SHARED_DEVICE_PERMISSIONS.supplier).toBeUndefined();
  });

  it("works at an operation, and plans nothing", () => {
    const floor = "/api/production/w1/floor";
    const order = "/api/production/w1/orders/o1";
    const operation = "/api/production/w1/operations/op1";
    const requests = "/api/production/w1/material-requests";
    const batches = "/api/production/w1/batches";
    const guide = "/api/work-instructions/w1";
    for (const [method, path] of [
      ["GET", `${floor}/queue`],
      ["GET", `${floor}/mine`],
      ["GET", `${floor}/work-centers`],
      ["GET", `${floor}/scan`],
      ["GET", `${floor}/units/l1`],
      ["GET", `${floor}/operations/op1`],
      ["GET", `${floor}/operations/op1/models`],
      ["POST", `${floor}/operations/op1/start`],
      ["POST", `${floor}/operations/op1/pause`],
      ["POST", `${floor}/operations/op1/reports`],
      ["POST", `${floor}/operations/op1/reports/r1/reverse`],
      ["POST", `${floor}/operations/op1/steps/s1/answers`],
      ["POST", `${floor}/operations/op1/finish`],
      ["POST", `${floor}/end-shift`],
      ["GET", `${operation}/extras`],
      ["POST", `${operation}/material-requests`],
      ["POST", `${operation}/part-scrap`],
      ["GET", `${order}/materials`],
      ["GET", `${order}/materials/scan`],
      ["POST", `${order}/materials/issue`],
      ["POST", `${order}/materials/return`],
      // The batch it runs in: started, reported and finished together.
      ["GET", batches],
      ["POST", `${batches}/b1/start`],
      ["POST", `${batches}/b1/finish`],
      ["GET", `${guide}/operations/op1`],
      ["POST", `${guide}/operations/op1/runs`],
      ["GET", `${guide}/tasks/t1`],
      ["POST", `${guide}/tasks/t1/runs`],
      ["GET", `${guide}/runs/r1`],
      ["POST", `${guide}/runs/r1/steps/s1`],
      ["POST", `${guide}/runs/r1/finish`],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(true);
      const elsewhere = path.replace("/w1/", "/w2/");
      expect(allowed(method, elsewhere), `${method} ${elsewhere}`).toBe(false);
    }
    for (const [method, path] of [
      // Planning, opening finished work again, and every other verb.
      ["PATCH", `${floor}/operations/op1/dispatch`],
      ["POST", `${floor}/operations/op1/reopen`],
      ["POST", `${floor}/queue`],
      ["DELETE", `${floor}/operations/op1`],
      ["PUT", `${floor}/operations/op1/start`],
      ["POST", `${floor}/operations/op1/models`],
      ["GET", `${floor}/operations/op1/models/m1`],
      ["PATCH", "/api/production/w1/operations/op1"],
      ["POST", "/api/production/w1/operations/op1/send-back"],
      ["DELETE", "/api/production/w1/operations/op1"],
      // What else applies to one: only its extras, asking and scrapping.
      ["POST", `${operation}/extras`],
      ["GET", `${operation}/material-requests`],
      ["GET", `${operation}/part-scrap`],
      ["POST", `${operation}/instruction/accept`],
      ["POST", `${operation}/reworks/r1/apply`],
      ["POST", `${operation}/outside`],
      ["DELETE", `${operation}/outside`],
      // Planning and cancelling a batch are a planner's.
      ["POST", batches],
      ["POST", `${batches}/b1/cancel`],
      ["GET", `${batches}/b1`],
      ["PUT", `${batches}/b1/start`],
      ["GET", requests],
      ["POST", `${requests}/r1/deliver`],
      ["POST", `${requests}/r1/cancel`],
      ["GET", `${order}/extras`],
      ["POST", `${order}/part-scrap/s1/reverse`],
      ["POST", "/api/production/w1/units/l1/convert"],
      ["GET", "/api/production/w1/analysis/time"],
      // Orders: none of their own pages, statuses or figures.
      ["GET", "/api/production/w1/orders"],
      ["POST", "/api/production/w1/orders"],
      ["GET", order],
      ["PATCH", order],
      ["DELETE", order],
      ["POST", `${order}/release`],
      ["POST", `${order}/pause`],
      ["POST", `${order}/complete`],
      ["POST", `${order}/close`],
      ["POST", `${order}/cancel`],
      ["GET", `${order}/costs`],
      ["GET", `${order}/output`],
      ["POST", `${order}/output/receive`],
      ["POST", `${order}/materials`],
      ["POST", `${order}/materials/picking-list`],
      ["PATCH", `${order}/materials/m1`],
      ["DELETE", `${order}/materials/m1`],
      ["GET", "/api/production/w1/settings"],
      ["PUT", "/api/production/w1/settings"],
      ["POST", "/api/production/w1/reasons"],
      ["GET", "/api/production/w1/demand"],
      // Instructions are followed here, not written.
      ["GET", guide],
      ["POST", guide],
      ["GET", `${guide}/i1`],
      ["DELETE", `${guide}/runs/r1`],
      ["PUT", `${guide}/tasks/t1`],
      ["POST", `${guide}/i1/versions/v1/publish`],
      // Lots: holds, splits and recalls are a supervisor's.
      ["GET", "/api/lots/w1/lots"],
      ["POST", "/api/lots/w1/lots/l1/hold"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
    expect(SHARED_DEVICE_PERMISSIONS.work_order).toEqual(["read", "report"]);
    expect(SHARED_DEVICE_PERMISSIONS.work_instruction).toEqual(["read", "run"]);
    expect(SHARED_DEVICE_PERMISSIONS.cost).toBeUndefined();
    expect(SHARED_DEVICE_PERMISSIONS.lot).toBeUndefined();
  });

  it("reads the floor's schedule and nothing else of the plan", () => {
    expect(allowed("GET", "/api/scheduling/w1/floor")).toBe(true);
    expect(SHARED_DEVICE_PERMISSIONS.schedule).toEqual(["read"]);
    expect(allowed("GET", "/api/scheduling/other/floor")).toBe(false);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(allowed(method, "/api/scheduling/w1/floor"), method).toBe(false);
    }
    for (const path of [
      "plan",
      "plan/state",
      "plan/operations/o1",
      "plan/orders/o1",
      "capacity",
      "staffing",
      "settings",
      "calendars",
      "floor/anything",
    ]) {
      expect(allowed("GET", `/api/scheduling/w1/${path}`), path).toBe(false);
      expect(allowed("POST", `/api/scheduling/w1/${path}`), path).toBe(false);
    }
  });

  it("opens the text of a controlled document and nothing else of Quality", () => {
    const document = "/api/quality/controlled-document/d1";
    const text = `${document}/revisions/r1/text`;
    expect(SHARED_DEVICE_PERMISSIONS.controlled_document).toEqual(["read"]);
    expect(allowed("GET", text)).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(allowed(method, text), method).toBe(false);
    }
    for (const path of [
      document,
      `${document}/revisions/r1`,
      `${document}/revisions/r1/approve`,
      `${document}/acknowledge`,
      "/api/quality/workspace/w1/controlled-documents",
      "/api/quality/workspace/w1/documents-in-force",
      "/api/workspace/w1/records/controlled_document/d1/files",
    ]) {
      expect(allowed("GET", path), path).toBe(false);
      expect(allowed("POST", path), path).toBe(false);
    }
  });

  it("records an inspection lot's readings and never decides it", () => {
    const lot = "/api/quality/inspection-lot/l1";
    expect(allowed("GET", lot)).toBe(true);
    expect(allowed("PUT", `${lot}/readings`)).toBe(true);
    expect(SHARED_DEVICE_PERMISSIONS.inspection_plan).toEqual(["read"]);
    expect(SHARED_DEVICE_PERMISSIONS.quality_issue).toEqual(["create"]);
    for (const [method, path] of [
      ["POST", `${lot}/readings`],
      ["PATCH", `${lot}/readings`],
      ["GET", `${lot}/readings`],
      ["POST", `${lot}/decide`],
      ["POST", `${lot}/review`],
      ["POST", `${lot}/cancel`],
      ["POST", `${lot}/issue`],
      ["PUT", lot],
      ["PATCH", lot],
      ["DELETE", lot],
      ["GET", `${lot}/pdf`],
      ["GET", "/api/quality/inspection-lot/l1/readings/x"],
      ["GET", "/api/quality/workspace/w1/inspection-lots"],
      ["POST", "/api/quality/workspace/w1/inspection-lots"],
      // Raising an NCR stays a signed-in person's, as before.
      ["POST", "/api/quality/workspace/w1/issues"],
      ["POST", "/api/quality/issue"],
      ["GET", "/api/quality/workspace/w1/inspection-plans"],
      ["GET", "/api/quality/inspection-plan/p1"],
      ["GET", "/api/quality/workspace/w1/gauges"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("opens the floor's files and notes and adds to them, nothing more", () => {
    const records = "/api/workspace/w1/records";
    for (const [method, path] of [
      ["GET", `${records}/work_order/o1/files`],
      ["GET", `${records}/work_order_operation/op1/files`],
      ["POST", `${records}/work_order_operation/op1/files/upload`],
      ["POST", `${records}/work_order_operation/op1/files`],
      ["POST", `${records}/work_instruction_run/r1/files/upload`],
      ["POST", `${records}/work_instruction_run/r1/files`],
      ["GET", "/api/workspace/w1/record-files/f1"],
      ["GET", `${records}/work_order_operation/op1/comments`],
      ["POST", `${records}/work_order_operation/op1/comments`],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(true);
      const elsewhere = path.replace("/w1/", "/w2/");
      expect(allowed(method, elsewhere), `${method} ${elsewhere}`).toBe(false);
    }
    for (const [method, path] of [
      ["POST", `${records}/work_order/o1/files/upload`],
      ["POST", `${records}/work_order/o1/files`],
      ["PATCH", `${records}/work_order_operation/op1/files/f1`],
      ["DELETE", `${records}/work_order_operation/op1/files/f1`],
      ["GET", `${records}/item/i1/files`],
      ["POST", `${records}/item/i1/files/upload`],
      ["GET", `${records}/work_order/o1/history`],
      ["GET", `${records}/work_order/o1/comments`],
      ["PATCH", `${records}/work_order_operation/op1/comments/c1`],
      ["POST", `${records}/item/i1/comments`],
      ["DELETE", "/api/workspace/w1/record-files/f1"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("works with a task's approvals, but leaves reopening and settings alone", () => {
    for (const [method, path] of [
      ["GET", "/api/task-approval/task/t1"],
      ["POST", "/api/task-approval/task/t1"],
      ["POST", "/api/task-approval/task/t1/decision"],
      ["POST", "/api/task-approval/task/t1/cancel"],
      ["GET", "/api/task-approval/project/p1/summary"],
      ["GET", "/api/task-approval/project/p1/settings"],
      ["GET", "/api/task-approval/project/p1/approvers"],
      ["GET", "/api/task-approval/mine"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(true);
    }
    for (const [method, path] of [
      ["POST", "/api/task-approval/task/t1/reopen"],
      ["PUT", "/api/task-approval/project/p1/settings"],
      ["DELETE", "/api/task-approval/task/t1"],
      ["POST", "/api/task-approval/project/p1/summary"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("shows a task's repeat rule, issue links and request, not their settings", () => {
    expect(allowed("GET", "/api/task-recurrence/t1")).toBe(true);
    expect(allowed("PUT", "/api/task-recurrence/t1")).toBe(true);
    // Stopping a repeat rule is a delete: a supervisor's rule stays put.
    expect(allowed("DELETE", "/api/task-recurrence/t1")).toBe(false);
    expect(allowed("GET", "/api/external-link/task/t1")).toBe(true);
    expect(allowed("GET", "/api/intake/task/t1")).toBe(true);
    expect(SHARED_DEVICE_PERMISSIONS.intake).toEqual(["read"]);
    for (const [method, path] of [
      ["POST", "/api/external-link/task/t1"],
      ["PATCH", "/api/intake/task/t1"],
      ["GET", "/api/intake/project/p1"],
      ["GET", "/api/intake/item/i1"],
      ["POST", "/api/intake/item/i1/accept"],
      ["GET", "/api/github-integration/project/p1"],
      ["GET", "/api/gitea-integration/project/p1"],
      ["GET", "/api/publication/project/p1"],
      ["GET", "/api/coding-agent/task/t1"],
      ["GET", "/api/ai/agents"],
      ["GET", "/api/feedback/config"],
      ["POST", "/api/feedback/survey/check"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("reads and triages the person's notifications in its workspace only", () => {
    const inWorkspace = { workspaceId: "w1" };
    const notification = (
      method: string,
      path: string,
      query: { workspaceId?: string } = inWorkspace,
    ) => sharedDeviceRouteAllowed(method, path, device, query);
    expect(notification("GET", "/api/notification/inbox")).toBe(true);
    expect(notification("GET", "/api/notification/counts")).toBe(true);
    expect(notification("PATCH", "/api/notification/read-all")).toBe(true);
    for (const action of [
      "read",
      "unread",
      "archive",
      "unarchive",
      "snooze",
      "unsnooze",
    ]) {
      expect(notification("PATCH", `/api/notification/n1/${action}`)).toBe(
        true,
      );
    }
    // Another workspace, or none named.
    const elsewhere = { workspaceId: "w2" };
    expect(notification("GET", "/api/notification/inbox", elsewhere)).toBe(
      false,
    );
    expect(notification("GET", "/api/notification/counts", {})).toBe(false);
    expect(notification("PATCH", "/api/notification/read-all", {})).toBe(false);
    // Not the list across workspaces, creating, clearing or desktop alerts.
    expect(notification("GET", "/api/notification")).toBe(false);
    expect(notification("GET", "/api/notification/")).toBe(false);
    expect(notification("POST", "/api/notification")).toBe(false);
    expect(notification("DELETE", "/api/notification/clear-all")).toBe(false);
    expect(notification("GET", "/api/notification/n1/desktop")).toBe(false);
    expect(notification("GET", "/api/notification/n1/read")).toBe(false);
    expect(notification("POST", "/api/notification/inbox")).toBe(false);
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
      ["POST", "/api/ai-plant/ws/shift-handover"],
      ["POST", "/api/ai-people/ws/page-help"],
      ["POST", "/api/ai-commercial/ws/planning/actions/a1/explain"],
      ["POST", "/api/ai-extract/ws/readings"],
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

  it("never manages floor operators", () => {
    for (const [method, path] of [
      ["GET", "/api/floor-operator/workspace/w1"],
      ["POST", "/api/floor-operator/workspace/w1"],
      ["PATCH", "/api/floor-operator/workspace/w1/u1"],
      ["POST", "/api/floor-operator/workspace/w1/u1/reset-pin"],
      ["POST", "/api/floor-operator/workspace/w1/u1/deactivate"],
      ["POST", "/api/floor-operator/workspace/w1/u1/reactivate"],
      ["DELETE", "/api/floor-operator/workspace/w1/u1"],
    ] as const) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("reads preferences and time zone but never writes them", () => {
    expect(allowed("GET", "/api/user/preferences")).toBe(true);
    expect(allowed("GET", "/api/user/timezone")).toBe(true);
    expect(allowed("PUT", "/api/user/timezone")).toBe(false);
  });

  it("does service on the floor and nothing else of the app", () => {
    const base = "/api/service/w1";
    const job = `${base}/jobs/j1`;
    for (const [method, path] of [
      ["GET", `${base}/jobs`],
      ["GET", job],
      ["GET", `${base}/floor/find`],
      ["GET", `${base}/floor/parts`],
      ["POST", `${base}/jobs`],
      ["POST", `${job}/start`],
      ["POST", `${job}/hold`],
      ["POST", `${job}/resume`],
      ["POST", `${job}/complete`],
      ["POST", `${job}/parts`],
      ["POST", `${job}/parts/l1/return`],
      ["POST", `${job}/timer/start`],
      ["POST", `${job}/timer/stop`],
      ["PUT", `${job}/work`],
      ["GET", "/api/workspace/w1/records/service_job/j1/files"],
      ["POST", "/api/workspace/w1/records/service_job/j1/files/upload"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(true);
    }
    for (const [method, path] of [
      // Another workspace's jobs.
      ["GET", "/api/service/w2/jobs"],
      ["POST", "/api/service/w2/jobs/j1/start"],
      // The office's work: the record, its estimate, costs and the money.
      ["PATCH", job],
      ["DELETE", job],
      ["POST", `${job}/cancel`],
      ["POST", `${job}/reopen`],
      ["GET", `${job}/costs`],
      ["PUT", `${job}/estimate`],
      ["GET", `${job}/estimate/pdf`],
      ["GET", `${job}/estimate/email`],
      ["POST", `${job}/estimate/send`],
      ["POST", `${job}/estimate/answer`],
      ["POST", `${job}/estimate/revise`],
      ["POST", `${job}/invoice`],
      ["PATCH", `${job}/parts/l1`],
      ["GET", `${base}/tasks/t1/job`],
      ["GET", `${base}/dispatch`],
      ["POST", `${base}/dispatch/visits`],
      ["DELETE", `${base}/dispatch/visits/v1`],
      ["GET", `${base}/settings`],
      ["PATCH", `${base}/settings`],
      ["GET", `${base}/units`],
      ["GET", `${base}/returns`],
      ["DELETE", "/api/workspace/w1/records/service_job/j1/files/f1"],
    ]) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("carries a ceiling shaped like a scoped key", () => {
    const key = sharedDeviceKey("u1", { ...device, projectIds: ["p1"] });
    expect(key).toMatchObject({
      id: "",
      userId: "u1",
      readOnly: false,
      projectIds: ["p1"],
      sharedDevice: { id: "d1", workspaceId: "w1" },
    });
    const whole = sharedDeviceKey("u1", device);
    expect(whole.projectIds).toBeNull();
    expect(whole.permissions).toBe(SHARED_DEVICE_PERMISSIONS);
    // Stock is no project's: a device limited to projects only moves it.
    expect(SHARED_DEVICE_PERMISSIONS.stock).toEqual(["read", "move", "count"]);
    // Nor batches' or lots' Quality rights: they name no project.
    const { inspection_plan, quality_issue, ...rest } =
      SHARED_DEVICE_PERMISSIONS;
    expect(inspection_plan && quality_issue).toBeTruthy();
    expect(key.permissions).toEqual({ ...rest, stock: ["move"] });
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

describe("what a shared device may delete", () => {
  it("deletes no recorded work, the person's own included", () => {
    for (const path of [
      "/api/comment/c1",
      "/api/activity/comment",
      "/api/time-entry/e1",
      "/api/task-attachment/t1/a1",
      "/api/task/t1",
      "/api/project/p1",
      "/api/project/p1/access/members/u1",
      "/api/column/c1",
      "/api/label/l1",
      "/api/label/l1/task",
      "/api/custom-field/f1",
      "/api/view/v1",
      "/api/inspection/checklist/c1",
      "/api/inspection/run/r1/items/i1",
      "/api/reaction/task/t1",
      "/api/task-relation",
      // Links, relations and repeat rules may be someone else's.
      "/api/task-relation/r1",
      "/api/task-link/t1/l1",
      "/api/task-recurrence/t1",
      "/api/shared-device/session",
      "/api/notification/n1",
    ]) {
      expect(allowed("DELETE", path), path).toBe(false);
      expect(sharedDeviceDeleteAllowed(path), path).toBe(false);
    }
  });

  it("takes back only what is the person's own", () => {
    for (const path of [
      "/api/reaction/task/t1/%F0%9F%91%8D",
      "/api/reaction/comment/c1/%F0%9F%91%8D",
      "/api/subscription/task/t1",
      // Unfinished runs only; the API keeps signed-off ones.
      "/api/inspection/run/r1",
    ]) {
      expect(allowed("DELETE", path), path).toBe(true);
    }
  });

  it("still edits its own comments and time", () => {
    expect(allowed("PUT", "/api/comment/c1")).toBe(true);
    expect(allowed("PATCH", "/api/time-entry/e1")).toBe(true);
    expect(allowed("POST", "/api/task-attachment/t1")).toBe(true);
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
    expect(read("/api/project/access/mine")).toBe(true);
    expect(read("/api/task-approval/mine")).toBe(true);
    expect(read("/api/notification/inbox")).toBe(true);
    expect(read("/api/notification/counts")).toBe(true);
  });

  it("reads maintenance and reports a problem; the report checks its project", () => {
    expect(read("/api/workspace/w1/apps")).toBe(true);
    expect(read("/api/maintenance/workspace/w1/orders")).toBe(true);
    expect(read("/api/maintenance/workspace/w1/scoreboard")).toBe(true);
    const request = "/api/maintenance/workspace/w1/requests";
    expect(read(request, undefined, "POST")).toBe(true);
    expect(read(request, undefined, "PUT")).toBe(false);
    expect(
      read("/api/maintenance/workspace/w1/orders", undefined, "POST"),
    ).toBe(false);
  });

  it("reads the floor of its projects and ends a shift", () => {
    const floor = "/api/production/w1/floor";
    for (const path of ["queue", "mine", "work-centers", "scan", "units/l1"]) {
      expect(read(`${floor}/${path}`), path).toBe(true);
    }
    expect(read(`${floor}/end-shift`, undefined, "POST")).toBe(true);
    expect(read(`${floor}/queue`, undefined, "POST")).toBe(false);
    // The schedule leaves orders of other projects out.
    expect(read("/api/scheduling/w1/floor")).toBe(true);
    expect(read("/api/scheduling/w1/plan")).toBe(false);
    // Orders name their project; without one the read fails closed.
    expect(read("/api/production/w1/orders")).toBe(false);
  });

  it("marks a machine down, and nothing else of a work center", () => {
    const down = "/api/production/w1/floor/work-centers/wc1/down";
    expect(read(down, undefined, "POST")).toBe(true);
    expect(read(down)).toBe(false);
    expect(read(down, undefined, "DELETE")).toBe(false);
    expect(allowed("POST", down)).toBe(true);
    for (const [method, path] of [
      ["GET", down],
      ["DELETE", down],
      ["POST", "/api/production/other/floor/work-centers/wc1/down"],
      ["POST", "/api/production/w1/floor/work-centers/wc1/up"],
      ["PATCH", "/api/production/w1/floor/work-centers/wc1"],
    ] as const) {
      expect(allowed(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("finds service jobs, and writes no job that names no project", () => {
    for (const path of ["jobs", "floor/find", "floor/parts"]) {
      expect(read(`/api/service/w1/${path}`), path).toBe(true);
    }
    expect(read("/api/service/w1/jobs", undefined, "POST")).toBe(false);
    expect(read("/api/service/w1/dispatch")).toBe(false);
    expect(read("/api/service/w1/settings")).toBe(false);
    expect(
      read(
        "/api/workspace/w1/records/service_job/j1/files/upload",
        undefined,
        "POST",
      ),
    ).toBe(true);
  });

  it("looks places up and moves stock, and never counts it", () => {
    for (const path of [
      "/api/inventory/w1/scan",
      "/api/inventory/w1/scan/bins/b1",
      "/api/inventory/w1/scan/items/i1",
      "/api/lots/w1/items/i1/lots",
    ]) {
      expect(read(path), path).toBe(true);
      expect(read(path, undefined, "POST"), path).toBe(false);
    }
    expect(read("/api/inventory/w1/moves", undefined, "POST")).toBe(true);
    for (const path of [
      "/api/inventory/w1/counts",
      "/api/inventory/w1/counts/c1",
      "/api/inventory/w1/counts/c1/lines",
      "/api/inventory/w1/moves",
      "/api/inventory/w1/stock",
      "/api/inventory/w1/movements",
      "/api/inventory/w1/documents",
      "/api/lots/w1/lots",
    ]) {
      expect(read(path), path).toBe(false);
    }
    for (const path of [
      "/api/inventory/w1/counts/c1/entries",
      "/api/inventory/w1/moves/m1",
      "/api/inventory/w1/documents",
      "/api/inventory/w1/adjustments",
      "/api/lots/w1/items/i1/lots/l1",
    ]) {
      expect(read(path, undefined, "POST"), path).toBe(false);
    }
  });

  it("refuses the rest, and every other write", () => {
    expect(read("/api/view")).toBe(false);
    expect(read("/api/view", "p2")).toBe(false);
    expect(read("/api/task/by-key/w1/LIN-1")).toBe(false);
    expect(read("/api/time-entry/report")).toBe(false);
    expect(read("/api/custom-field/filter-values")).toBe(false);
    expect(read("/api/task-approval/mine", undefined, "POST")).toBe(false);
    expect(read("/api/label/workspace/w1", undefined, "POST")).toBe(false);
    expect(read("/api/project", undefined, "OPTIONS")).toBe(false);
  });

  it("keeps batches and inspection lots off: they name no project", () => {
    // A batch may hold orders of other projects, and a lot is found by id.
    expect(read("/api/production/w1/batches")).toBe(false);
    expect(read("/api/production/w1/batches/b1/start", undefined, "POST")).toBe(
      false,
    );
    expect(
      read("/api/production/w1/batches/b1/finish", undefined, "POST"),
    ).toBe(false);
    expect(read("/api/inventory/w1/picking-lists")).toBe(false);
    expect(read("/api/inventory/w1/picking-lists/d1")).toBe(false);
    expect(
      read("/api/inventory/w1/picking-lists/d1/lines/l1", undefined, "PUT"),
    ).toBe(false);
    expect(read("/api/quality/inspection-lot/l1")).toBe(false);
    expect(
      read("/api/quality/inspection-lot/l1/readings", undefined, "PUT"),
    ).toBe(false);
  });
});
