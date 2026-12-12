import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { timeRefusalMessage } from "@/components/costing/time-refusal";
import { HttpError } from "./http-error";
import {
  getHoursTarget,
  getNotificationContent,
  getNotificationTitle,
  getSalesInvoiceTarget,
  type NotificationTextSource,
} from "./notification-text";
import { formatCorrection } from "./time-entry/format";

// The notices, refusals and corrections of handed-in hours, as people read
// them.

const t = ((key: string) => key) as unknown as TFunction;
const notice = (
  type: string,
  eventData: Record<string, unknown>,
): NotificationTextSource => ({ type, title: null, content: null, eventData });

describe("notices about hours", () => {
  it("speak to the person who forgot to clock out, and of them to a manager", () => {
    const own = notice("attendance_forgotten", {
      personId: "mia",
      clockIn: "2026-03-03T06:00:00.000Z",
      own: true,
    });
    const theirs = notice("attendance_forgotten", {
      personId: "mia",
      personName: "Mia",
      clockIn: "2026-03-03T06:00:00.000Z",
      own: false,
    });
    expect(getNotificationTitle(own, t)).toBe(
      "people:attendance.notice.ownTitle",
    );
    expect(getNotificationTitle(theirs, t)).toBe(
      "people:attendance.notice.title",
    );
    expect(getNotificationContent(own, t)).toBe(
      "people:attendance.notice.ownContent",
    );
    expect(getHoursTarget(own)).toEqual({ page: "clock" });
    expect(getHoursTarget(theirs)).toEqual({
      page: "tab",
      search: {
        tab: "attendance",
        view: "days",
        from: "2026-03-03",
        userId: "mia",
      },
    });
  });

  it("open the week, someone else's only when it waits for a decision", () => {
    const data = { personId: "mia", weekStart: "2026-03-02" };
    expect(getNotificationTitle(notice("time_week_returned", data), t)).toBe(
      "people:weeks.notice.returnedTitle",
    );
    expect(getHoursTarget(notice("time_week_submitted", data))).toMatchObject({
      search: { tab: "weeks", from: "2026-03-02", userId: "mia" },
    });
    const approved = getHoursTarget(notice("time_week_approved", data));
    expect(approved).toMatchObject({
      search: { tab: "weeks", from: "2026-03-02" },
    });
    expect(approved?.page === "tab" && approved.search.userId).toBeFalsy();
    expect(getHoursTarget(notice("task_comment", data))).toBeNull();
  });

  it("tell an approver how many weeks wait, and open that list", () => {
    const waiting = notice("time_week_waiting", {
      personId: "lead",
      weekStart: "2026-03-02",
      count: 3,
    });
    expect(getNotificationTitle(waiting, t)).toBe(
      "people:weeks.notice.waitingTitle",
    );
    expect(getNotificationContent(waiting, t)).toBe(
      "people:weeks.notice.waiting",
    );
    expect(getHoursTarget(waiting)).toEqual({
      page: "tab",
      search: { tab: "weeks", view: "waiting" },
    });
  });
});

describe("an overdue invoice", () => {
  it("names the invoice, never an amount, and opens it", () => {
    const overdue = notice("sales_invoice_overdue", {
      salesInvoiceId: "inv-1",
      invoiceNumber: "INV-00001",
      customerName: "Acme",
    });
    expect(getNotificationTitle(overdue, t)).toBe(
      "sales:invoices.notice.overdueTitle",
    );
    expect(getNotificationContent(overdue, t)).toBe(
      "sales:invoices.notice.overdueContent",
    );
    expect(getSalesInvoiceTarget(overdue)).toEqual({ invoiceId: "inv-1" });
    expect(getSalesInvoiceTarget(notice("sales_order_late", {}))).toBeNull();
  });
});

describe("a refused change of time", () => {
  it("says the week is signed, apart from a project on hold or a locked day", () => {
    const refusal = (status: number, message: string) =>
      timeRefusalMessage(t, new HttpError(status, message));
    expect(refusal(409, "This week is approved. Ask to reopen it.")).toBe(
      "people:weeks.timeRefused",
    );
    expect(refusal(409, "The project is on hold")).toBe(
      "costing:hold.timeRefused",
    );
    expect(refusal(422, "Costs up to 2026-03-01 are locked")).toBe(
      "costing:lock.timeRefused",
    );
    expect(refusal(404, "Not found")).toBeNull();
    expect(timeRefusalMessage(t, new Error("offline"))).toBeNull();
  });
});

describe("a correction", () => {
  it("reads as what it adds or takes away", () => {
    const tr = ((key: string, values?: Record<string, number>) =>
      `${key}:${JSON.stringify(values ?? {})}`) as never;
    expect(formatCorrection(-1800, tr).startsWith("−")).toBe(true);
    expect(formatCorrection(3600, tr).startsWith("+")).toBe(true);
    expect(formatCorrection(-1800, tr).slice(1)).toBe(
      formatCorrection(1800, tr).slice(1),
    );
  });
});
