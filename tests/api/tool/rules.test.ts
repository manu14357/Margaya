import { describe, expect, it } from "vitest";
import { checkOutRefusal, toolState } from "../../../apps/api/src/tool/rules";

const now = new Date("2026-12-12T10:00:00Z");

describe("toolState", () => {
  it("is in without an open checkout", () => {
    expect(toolState(null, now)).toBe("in");
    expect(
      toolState(
        {
          dueBackAt: new Date("2026-12-11T10:00:00Z"),
          returnedAt: new Date("2026-12-11T12:00:00Z"),
        },
        now,
      ),
    ).toBe("in");
  });

  it("is out until the due-back time passes, then overdue", () => {
    expect(toolState({ dueBackAt: null, returnedAt: null }, now)).toBe("out");
    expect(
      toolState(
        { dueBackAt: new Date("2026-12-12T11:00:00Z"), returnedAt: null },
        now,
      ),
    ).toBe("out");
    expect(
      toolState(
        { dueBackAt: new Date("2026-12-12T09:59:00Z"), returnedAt: null },
        now,
      ),
    ).toBe("overdue");
  });
});

describe("checkOutRefusal", () => {
  const base = { status: "active" as const, out: false, gauge: null };

  it("lets an active tool that is in go out", () => {
    expect(checkOutRefusal(base)).toBeNull();
    expect(
      checkOutRefusal({
        ...base,
        gauge: { status: "in_calibration", retired: false },
      }),
    ).toBeNull();
    expect(
      checkOutRefusal({
        ...base,
        gauge: { status: "due_soon", retired: false },
      }),
    ).toBeNull();
  });

  it("refuses lost, retired and already-out tools", () => {
    expect(checkOutRefusal({ ...base, status: "lost" })?.code).toBe(
      "tool_lost",
    );
    expect(checkOutRefusal({ ...base, status: "retired" })?.code).toBe(
      "tool_retired",
    );
    expect(checkOutRefusal({ ...base, out: true })?.code).toBe("tool_out");
  });

  it("refuses a tool whose gauge can't measure", () => {
    const refusal = (status: "overdue" | "failed" | "pending") =>
      checkOutRefusal({ ...base, gauge: { status, retired: false } })?.code;
    expect(refusal("overdue")).toBe("gauge_overdue");
    expect(refusal("failed")).toBe("gauge_failed");
    expect(refusal("pending")).toBe("gauge_pending");
    expect(
      checkOutRefusal({
        ...base,
        gauge: { status: "in_calibration", retired: true },
      })?.code,
    ).toBe("gauge_retired");
  });

  it("reports the tool's own status before the gauge", () => {
    expect(
      checkOutRefusal({
        status: "lost",
        out: false,
        gauge: { status: "failed", retired: false },
      })?.code,
    ).toBe("tool_lost");
  });
});
