import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const {
  approvalRecordTypes,
  choosePolicy,
  getApprovalRecordType,
  orderApprovers,
} = await import("../../../apps/api/src/approval-policy/service");

const policy = (
  id: string,
  minAmount: string | null,
  currency: string | null = null,
  created = 1,
) => ({ id, name: id, minAmount, currency, createdAt: new Date(created) });

describe("choosePolicy", () => {
  const all = policy("all", null);
  const thousand = policy("1k", "1000", "EUR");
  const tenThousand = policy("10k", "10000.5", "EUR");

  it("uses the unbanded policy for records without a total", () => {
    expect(choosePolicy([thousand, all], null, null)?.id).toBe("all");
    expect(choosePolicy([thousand], undefined, null)).toBeNull();
  });

  it("picks the highest band at or below the total", () => {
    const list = [all, thousand, tenThousand];
    expect(choosePolicy(list, "999.99", "EUR")?.id).toBe("all");
    expect(choosePolicy(list, "1000", "EUR")?.id).toBe("1k");
    expect(choosePolicy(list, "10000.5", "EUR")?.id).toBe("10k");
  });

  it("skips bands of another currency", () => {
    expect(choosePolicy([all, thousand], "5000", "USD")?.id).toBe("all");
    expect(choosePolicy([all, thousand], "5000", "eur")?.id).toBe("1k");
  });

  it("ignores a total that is not a decimal", () => {
    expect(choosePolicy([all, thousand], "lots", "EUR")?.id).toBe("all");
  });

  it("keeps the oldest of equal bands", () => {
    const older = policy("older", "100", null, 1);
    const newer = policy("newer", "100", null, 2);
    expect(choosePolicy([newer, older], "100", null)?.id).toBe("older");
    expect(choosePolicy([], "100", null)).toBeNull();
  });
});

describe("orderApprovers", () => {
  it("keeps named people in order, then role holders by name, once each", () => {
    expect(
      orderApprovers(
        ["u2", "u1", "u2"],
        [
          { id: "u9", name: "Zoe" },
          { id: "u1", name: "Ada" },
          { id: "u5", name: "Ben" },
        ],
      ),
    ).toEqual(["u2", "u1", "u5", "u9"]);
  });
});

describe("approval record types", () => {
  it("has change requests from the Items app, without a total", () => {
    expect(getApprovalRecordType("change_request")).toEqual({
      type: "change_request",
      appKey: "items",
      hasAmount: false,
    });
    expect(approvalRecordTypes().map((type) => type.type)).toContain(
      "change_request",
    );
    expect(getApprovalRecordType("nope")).toBeUndefined();
  });
});
