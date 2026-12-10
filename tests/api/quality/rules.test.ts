import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  assertFindingsCleared,
  closeFindings,
  deriveContainment,
  gaugeStatus,
  gaugeUsable,
  gaugeUseFindings,
  nextCalibrationDue,
} from "../../../apps/api/src/quality/rules";
import {
  PREFLIGHT_BLOCKED_CODE,
  PREFLIGHT_WARNINGS_CODE,
} from "../../../apps/api/src/utils/posting/preflight";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-09T12:00:00.000Z");
const daysFromNow = (days: number) => new Date(now.getTime() + days * DAY);
const passed = (due: Date | null) => ({
  lastResult: "pass" as const,
  lastCalibratedAt: daysFromNow(-100),
  nextCalibrationDue: due,
});

function thrown(run: () => void): HTTPException {
  try {
    run();
  } catch (error) {
    if (error instanceof HTTPException) return error;
    throw error;
  }
  throw new Error("expected an HTTPException");
}

describe("containment", () => {
  it("needs no containment without containment actions", () => {
    expect(deriveContainment([])).toBe("not_needed");
    expect(deriveContainment([{ kind: "corrective", done: false }])).toBe(
      "not_needed",
    );
  });

  it("counts only finished containment actions, never ones in progress", () => {
    expect(
      deriveContainment([
        { kind: "containment", done: true },
        { kind: "containment", done: false },
      ]),
    ).toBe("uncontained");
    expect(
      deriveContainment([
        { kind: "containment", done: true },
        { kind: "corrective", done: false },
      ]),
    ).toBe("contained");
  });
});

describe("calibration dates and status", () => {
  it("is due one interval after a pass, and at once after a fail", () => {
    const at = new Date("2026-01-01T00:00:00.000Z");
    expect(nextCalibrationDue(at, "pass", 180).toISOString()).toBe(
      "2026-06-30T00:00:00.000Z",
    );
    expect(nextCalibrationDue(at, "pass", 30).toISOString()).toBe(
      "2026-01-31T00:00:00.000Z",
    );
    expect(nextCalibrationDue(at, "fail", 180).getTime()).toBe(at.getTime());
  });

  it("derives the status from the last record and the clock", () => {
    expect(
      gaugeStatus(
        { lastResult: null, lastCalibratedAt: null, nextCalibrationDue: null },
        now,
        { dueSoonDays: 14 },
      ),
    ).toBe("pending");
    expect(
      gaugeStatus({ ...passed(daysFromNow(30)), lastResult: "fail" }, now, {
        dueSoonDays: 14,
      }),
    ).toBe("failed");
    const status = (due: Date | null, dueSoonDays = 14) =>
      gaugeStatus(passed(due), now, { dueSoonDays });
    expect(status(daysFromNow(30))).toBe("in_calibration");
    expect(status(daysFromNow(14))).toBe("due_soon");
    expect(status(daysFromNow(15))).toBe("in_calibration");
    expect(status(daysFromNow(-1))).toBe("overdue");
    // A pass without a due date is not trusted.
    expect(status(null)).toBe("overdue");
    // A zero-day window says "due soon" on the due day only.
    expect(status(daysFromNow(1), 0)).toBe("in_calibration");
  });

  it("stays usable through its whole due day", () => {
    const dueDay = (time: string) =>
      gaugeStatus(
        passed(new Date("2026-12-09T08:00:00.000Z")),
        new Date(time),
        { dueSoonDays: 14 },
      );
    expect(dueDay("2026-12-09T00:00:00.000Z")).toBe("due_soon");
    expect(dueDay("2026-12-09T23:59:59.000Z")).toBe("due_soon");
    expect(dueDay("2026-12-10T00:00:00.000Z")).toBe("overdue");
  });

  it("counts days in the workspace's time zone", () => {
    const gauge = passed(new Date("2026-12-09T08:00:00.000Z"));
    const at = new Date("2026-12-09T20:00:00.000Z");
    // 01:30 on the 10th in India, still the 9th in UTC.
    expect(
      gaugeStatus(gauge, at, { dueSoonDays: 14, timezone: "Asia/Kolkata" }),
    ).toBe("overdue");
    expect(gaugeStatus(gauge, at, { dueSoonDays: 14, timezone: "UTC" })).toBe(
      "due_soon",
    );
  });
});

describe("gauge gate", () => {
  it("lets calibrated gauges measure", () => {
    expect(gaugeUsable("in_calibration")).toBe(true);
    expect(gaugeUsable("due_soon")).toBe(true);
    expect(gaugeUseFindings("due_soon", "block")).toEqual([]);
  });

  it("blocks or warns for the others, by the workspace gate", () => {
    for (const status of ["pending", "overdue", "failed"] as const) {
      expect(gaugeUsable(status)).toBe(false);
      const [block] = gaugeUseFindings(status, "block");
      expect(block?.code).toBe(`gauge_${status}`);
      expect(block?.severity).toBe("block");
      expect(gaugeUseFindings(status, "warn")[0]?.severity).toBe("warn");
    }
  });

  it("never lets a retired gauge measure, whatever the gate", () => {
    for (const gate of ["block", "warn"] as const) {
      expect(gaugeUseFindings("in_calibration", gate, true)).toMatchObject([
        { code: "gauge_retired", severity: "block" },
      ]);
    }
  });
});

describe("closing an NCR", () => {
  const decided = { disposition: "scrap" as const };

  it("blocks while material has no disposition", () => {
    const findings = closeFindings({
      lines: [decided, { disposition: "pending" }],
      actions: [],
      closeRequiresVerification: false,
    });
    expect(findings.map((finding) => finding.code)).toEqual(["pending_lines"]);
    expect(findings[0]?.severity).toBe("block");
  });

  it("warns about open actions and missing material", () => {
    const findings = closeFindings({
      lines: [],
      actions: [{ kind: "corrective", done: false }],
      closeRequiresVerification: false,
    });
    expect(findings.map((finding) => [finding.code, finding.severity])).toEqual(
      [
        ["open_actions", "warn"],
        ["no_lines", "warn"],
      ],
    );
  });

  it("needs a done verification action when the workspace asks for one", () => {
    const missing = closeFindings({
      lines: [decided],
      actions: [{ kind: "corrective", done: true }],
      closeRequiresVerification: true,
    });
    expect(missing.map((finding) => finding.code)).toEqual(["no_verification"]);
    const open = closeFindings({
      lines: [decided],
      actions: [{ kind: "verification", done: false }],
      closeRequiresVerification: true,
    });
    // The open verification blocks; it is not also counted as a warning.
    expect(open.map((finding) => finding.code)).toEqual(["open_verification"]);
    expect(
      closeFindings({
        lines: [decided],
        actions: [{ kind: "verification", done: true }],
        closeRequiresVerification: true,
      }),
    ).toEqual([]);
  });

  it("leaves verification optional by default", () => {
    expect(
      closeFindings({
        lines: [decided],
        actions: [],
        closeRequiresVerification: false,
      }),
    ).toEqual([]);
  });
});

describe("findings gate (the shared warn-and-acknowledge contract)", () => {
  const warn = {
    code: "open_actions",
    severity: "warn" as const,
    message: "W.",
  };
  const block = {
    code: "pending_lines",
    severity: "block" as const,
    message: "B.",
  };

  it("passes with nothing found, or every warning acknowledged", () => {
    expect(assertFindingsCleared([])).toEqual([]);
    // The acknowledged warnings come back for the NCR's history.
    expect(assertFindingsCleared([warn], ["open_actions"])).toEqual([warn]);
  });

  it("answers 409 while a warning is not acknowledged", async () => {
    const error = thrown(() => assertFindingsCleared([warn]));
    expect(error.status).toBe(409);
    expect(await error.getResponse().json()).toEqual({
      code: PREFLIGHT_WARNINGS_CODE,
      problems: [warn],
    });
  });

  it("answers 422 while a block remains, whatever was acknowledged", async () => {
    const error = thrown(() =>
      assertFindingsCleared([warn, block], ["open_actions", "pending_lines"]),
    );
    expect(error.status).toBe(422);
    expect(await error.getResponse().json()).toEqual({
      code: PREFLIGHT_BLOCKED_CODE,
      problems: [block, warn],
    });
  });
});
