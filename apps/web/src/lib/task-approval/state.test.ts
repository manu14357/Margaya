import { describe, expect, it } from "vitest";
import {
  approvalBadge,
  lockedStatuses,
  requiredCountChoices,
  toggleApprover,
} from "./state";

describe("approvalBadge", () => {
  it("shows nothing for tasks without approvals", () => {
    expect(
      approvalBadge({
        state: "none",
        changedSinceApproval: false,
        awaitingMe: false,
      }),
    ).toBeNull();
  });

  it("tells the approver it waits on them", () => {
    expect(
      approvalBadge({
        state: "pending",
        changedSinceApproval: false,
        awaitingMe: true,
      })?.labelKey,
    ).toBe("approvals:badge.awaitingYou");
    expect(
      approvalBadge({
        state: "pending",
        changedSinceApproval: false,
        awaitingMe: false,
      })?.labelKey,
    ).toBe("approvals:badge.awaiting");
  });

  it("warns when an approved task changed since", () => {
    expect(
      approvalBadge({
        state: "approved",
        changedSinceApproval: true,
        awaitingMe: false,
      }),
    ).toEqual({ labelKey: "approvals:badge.changed", variant: "warning" });
    expect(
      approvalBadge({
        state: "approved",
        changedSinceApproval: false,
        awaitingMe: false,
      })?.variant,
    ).toBe("success");
  });

  it("marks rejections and change requests", () => {
    expect(
      approvalBadge({
        state: "rejected",
        changedSinceApproval: false,
        awaitingMe: false,
      })?.variant,
    ).toBe("error");
    expect(
      approvalBadge({
        state: "changes_requested",
        changedSinceApproval: false,
        awaitingMe: false,
      })?.labelKey,
    ).toBe("approvals:badge.changesRequested");
  });
});

describe("approval helpers", () => {
  it("offers any 1..n-1 besides all", () => {
    expect(requiredCountChoices(1)).toEqual([]);
    expect(requiredCountChoices(3)).toEqual([1, 2]);
  });

  it("keeps approvers in the order they were picked", () => {
    expect(toggleApprover(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleApprover(["a", "b"], "a", false)).toEqual(["b"]);
    expect(toggleApprover(["a", "b"], "a", true)).toEqual(["b", "a"]);
  });

  it("locks only closed columns that lock their tasks", () => {
    expect(
      lockedStatuses([
        { slug: "done", group: "completed", locksTasks: true },
        { slug: "wip", group: "started", locksTasks: true },
        { slug: "void", group: "cancelled", locksTasks: false },
      ]),
    ).toEqual(new Set(["done"]));
  });
});
