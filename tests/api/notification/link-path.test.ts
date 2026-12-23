import { describe, expect, it } from "vitest";
import { noticePath } from "../../../apps/api/src/notification/link-path";

const path = (type: string, eventData: unknown) =>
  noticePath({ type, eventData, workspaceId: "ws" });

describe("noticePath", () => {
  it("opens the record a module's notice is about", () => {
    expect(path("sales_quote_answered", { salesQuoteId: "q1" })).toBe(
      "/dashboard/workspace/ws/sales/quotes/q1",
    );
    expect(path("supplier_quote_submitted", { supplierQuoteId: "s1" })).toBe(
      "/dashboard/workspace/ws/purchasing/quotes/s1",
    );
    expect(
      path("supplier_quote_submitted", { rfqId: "r1", supplierQuoteId: "s1" }),
    ).toBe("/dashboard/workspace/ws/purchasing/rfqs/r1");
    expect(path("work_orders_late", { count: 3 })).toBe(
      "/dashboard/workspace/ws/scheduling",
    );
  });

  it("opens a manager's view of a week and a person's own", () => {
    const week = { weekStart: "2026-12-21", personId: "u1" };
    expect(path("time_week_submitted", week)).toBe(
      "/dashboard/workspace/ws/people?tab=weeks&from=2026-12-21&userId=u1",
    );
    expect(path("time_week_approved", week)).toBe(
      "/dashboard/workspace/ws/people?tab=weeks&from=2026-12-21",
    );
    expect(path("suggestion_answered", {})).toBe(
      "/dashboard/workspace/ws/people?tab=suggestions&view=mine&status=any",
    );
    expect(path("attendance_forgotten", { own: true })).toBe(
      "/dashboard/workspace/ws/people/clock",
    );
  });

  it("opens an automation's record, and only a path below the workspace", () => {
    expect(path("automation_notice", { recordPath: "quality/issues/q1" })).toBe(
      "/dashboard/workspace/ws/quality/issues/q1",
    );
    for (const recordPath of ["//evil.test/x", "../../settings/x", "a:b/c"]) {
      expect(path("automation_notice", { recordPath })).toBeNull();
    }
  });

  it("has no page for tasks, unknown types and notices without their record", () => {
    expect(path("task_comment", { taskId: "t1" })).toBeNull();
    expect(path("toString", {})).toBeNull();
    expect(path("gauge_due", null)).toBeNull();
  });

  it("keeps an id inside its own path segment", () => {
    expect(path("gauge_due", { registerItemId: "../../x?y" })).toBe(
      "/dashboard/workspace/ws/quality/gauges/..%2F..%2Fx%3Fy",
    );
  });
});
