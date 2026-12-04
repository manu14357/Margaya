import { describe, expect, it } from "vitest";
import {
  type ApproverState,
  approversWhoseTurn,
  canDecideNow,
  changedParts,
  normalizeRequiredCount,
  resolveApprovalStatus,
} from "../../../apps/api/src/task-approval/state";

function approvers(...decisions: ApproverState["decision"][]): ApproverState[] {
  return decisions.map((decision, position) => ({
    userId: `u${position}`,
    position,
    decision,
  }));
}

const fingerprint = {
  title: "t",
  description: "d",
  fields: "f",
  attachments: "a",
};

describe("approval records: resolveApprovalStatus", () => {
  it("approves once everyone approves when all are required", () => {
    expect(resolveApprovalStatus(2, approvers("approved", null))).toBe(
      "pending",
    );
    expect(resolveApprovalStatus(2, approvers("approved", "approved"))).toBe(
      "approved",
    );
  });

  it("rejects an all-approvers request on the first rejection", () => {
    expect(resolveApprovalStatus(2, approvers("rejected", null))).toBe(
      "rejected",
    );
  });

  it("asks for changes when approval became impossible without a rejection", () => {
    expect(resolveApprovalStatus(1, approvers("changes_requested"))).toBe(
      "changes_requested",
    );
    expect(
      resolveApprovalStatus(2, approvers("changes_requested", "rejected")),
    ).toBe("rejected");
  });

  it("keeps any-N requests pending while N is still reachable", () => {
    expect(resolveApprovalStatus(2, approvers("rejected", null, null))).toBe(
      "pending",
    );
    expect(
      resolveApprovalStatus(2, approvers("rejected", "approved", null)),
    ).toBe("pending");
    expect(
      resolveApprovalStatus(2, approvers("rejected", "approved", "approved")),
    ).toBe("approved");
    expect(
      resolveApprovalStatus(2, approvers("rejected", "rejected", null)),
    ).toBe("rejected");
  });
});

describe("approval records: turns", () => {
  it("lets every undecided approver decide when unordered", () => {
    const list = approvers("approved", null, null);
    expect(approversWhoseTurn(list, false).map((a) => a.userId)).toEqual([
      "u1",
      "u2",
    ]);
    expect(canDecideNow(list, false, "u2")).toBe(true);
    expect(canDecideNow(list, false, "u0")).toBe(false);
  });

  it("lets only the first undecided approver decide when ordered", () => {
    const list = approvers("approved", null, null);
    expect(approversWhoseTurn(list, true).map((a) => a.userId)).toEqual(["u1"]);
    expect(canDecideNow(list, true, "u2")).toBe(false);
    // Positions decide the order, not the array order.
    expect(
      approversWhoseTurn([...list].reverse(), true).map((a) => a.userId),
    ).toEqual(["u1"]);
  });

  it("has nobody left once everyone decided", () => {
    expect(approversWhoseTurn(approvers("approved"), true)).toEqual([]);
  });
});

describe("approval records: helpers", () => {
  it("treats a missing or too large required count as all", () => {
    expect(normalizeRequiredCount(undefined, 3)).toBe(3);
    expect(normalizeRequiredCount(5, 3)).toBe(3);
    expect(normalizeRequiredCount(0, 3)).toBe(1);
    expect(normalizeRequiredCount(2, 3)).toBe(2);
  });

  it("lists the parts that changed since approval in a fixed order", () => {
    expect(changedParts(fingerprint, fingerprint)).toEqual([]);
    expect(
      changedParts(fingerprint, {
        ...fingerprint,
        attachments: "b",
        title: "x",
      }),
    ).toEqual(["title", "attachments"]);
    expect(changedParts(null, fingerprint)).toEqual([]);
    expect(
      changedParts({ title: "t" }, { ...fingerprint, fields: "z" }),
    ).toEqual([]);
  });
});
