import { daySpan } from "../utils/calendar-date";
import { assertPreflight } from "../utils/posting/preflight";
import { DEFAULT_TIMEZONE, localDateString } from "../utils/zoned-date";
import type {
  ActionKind,
  CalibrationResult,
  ContainmentState,
  Disposition,
  GaugeGate,
  GaugeStatus,
  RuleFinding,
} from "./types";

// Pure Quality rules: one body for the web, floor devices, API keys, MCP and
// the AI agent. No database and no clock here; callers pass
// "now" so tests and the daily job agree.

const DAY_MS = 24 * 60 * 60 * 1000;

export type ActionState = { kind: ActionKind; done: boolean };

/**
 * Containment from the issue's typed actions. Only finished containment
 * actions count: one merely in progress leaves the issue uncontained.
 */
export function deriveContainment(
  actions: readonly ActionState[],
): ContainmentState {
  const containment = actions.filter((action) => action.kind === "containment");
  if (containment.length === 0) return "not_needed";
  return containment.every((action) => action.done)
    ? "contained"
    : "uncontained";
}

/** The next calibration due date: the interval after a pass; at once after a fail. */
export function nextCalibrationDue(
  calibratedAt: Date,
  result: CalibrationResult,
  intervalDays: number,
): Date {
  if (result === "fail") return new Date(calibratedAt.getTime());
  return new Date(calibratedAt.getTime() + intervalDays * DAY_MS);
}

export type GaugeDates = {
  lastResult: CalibrationResult | null;
  lastCalibratedAt: Date | null;
  nextCalibrationDue: Date | null;
};

/** The warning window and the time zone whose days count (the workspace's). */
export type GaugeClock = { dueSoonDays: number; timezone?: string };

/** Calendar days from today to the due day, in the clock's zone. */
function daysUntilDue(due: Date, now: Date, timezone = DEFAULT_TIMEZONE) {
  return daySpan(
    localDateString(now, timezone),
    localDateString(due, timezone),
  );
}

/**
 * The gauge's calibration status, derived on every read so it never goes
 * stale. A due date is a day, not a moment: the gauge stays usable through
 * its due day and is overdue from the next one.
 */
export function gaugeStatus(
  gauge: GaugeDates,
  now: Date,
  { dueSoonDays, timezone }: GaugeClock,
): GaugeStatus {
  if (!gauge.lastCalibratedAt || !gauge.lastResult) return "pending";
  if (gauge.lastResult === "fail") return "failed";
  // A pass with no due date cannot be trusted either.
  if (!gauge.nextCalibrationDue) return "overdue";
  const days = daysUntilDue(gauge.nextCalibrationDue, now, timezone);
  if (days < 0) return "overdue";
  return days <= dueSoonDays ? "due_soon" : "in_calibration";
}

/** Whether a gauge in this status may measure without a decision. */
export function gaugeUsable(status: GaugeStatus): boolean {
  return status === "in_calibration" || status === "due_soon";
}

const GAUGE_MESSAGES: Record<
  Exclude<GaugeStatus, "in_calibration" | "due_soon">,
  string
> = {
  pending: "This gauge has never been calibrated.",
  overdue: "This gauge is past its calibration due date.",
  failed: "This gauge failed its last calibration.",
};

/**
 * The gauge gate for one measurement. Out-of-calibration gauges are blocked
 * by default; with the workspace's gate set to warn they need an
 * acknowledgement instead. A retired gauge never measures, whatever the gate.
 */
export function gaugeUseFindings(
  status: GaugeStatus,
  gate: GaugeGate,
  retired = false,
): RuleFinding[] {
  if (retired) {
    return [
      {
        code: "gauge_retired",
        severity: "block",
        message: "This gauge is retired.",
      },
    ];
  }
  if (gaugeUsable(status)) return [];
  const key = status as keyof typeof GAUGE_MESSAGES;
  return [
    {
      code: `gauge_${status}`,
      severity: gate === "block" ? "block" : "warn",
      message: GAUGE_MESSAGES[key],
    },
  ];
}

export type CloseInput = {
  lines: readonly {
    disposition: Disposition;
    lotId?: string | null;
    reworkDoneAt?: Date | null;
    /** How far the line's stock step got; absent when none applies. */
    carryOut?: "done" | "waiting" | "open" | "nothing_left" | null;
  }[];
  actions: readonly ActionState[];
  closeRequiresVerification: boolean;
};

/**
 * What stands between an NCR and closing. Blocks: an undecided line, and
 * (when the workspace asks for it) a missing or open verification action.
 * Warnings: open actions, and no affected material at all. A column that
 * requires approval is checked by the task move itself.
 */
export function closeFindings(input: CloseInput): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const pending = input.lines.filter((line) => line.disposition === "pending");
  if (pending.length > 0) {
    findings.push({
      code: "pending_lines",
      severity: "block",
      message: `${pending.length} affected material line${pending.length === 1 ? " has" : "s have"} no disposition yet.`,
    });
  }
  // A held lot waits for its rework: closing would leave it held for good.
  const reworking = input.lines.filter(
    (line) =>
      (line.disposition === "rework" || line.disposition === "repair") &&
      line.lotId &&
      !line.reworkDoneAt,
  );
  if (reworking.length > 0) {
    findings.push({
      code: "rework_open",
      severity: "block",
      message: `${reworking.length} affected material line${reworking.length === 1 ? " waits" : "s wait"} for the rework to be marked done.`,
    });
  }
  // A decided scrap or return must leave stock before the NCR closes, or
  // the bad material still counts. With nothing left in stock to post,
  // somebody confirms it was handled another way.
  const count = (state: string) =>
    input.lines.filter((line) => line.carryOut === state).length;
  const open = count("open");
  if (open > 0) {
    findings.push({
      code: "steps_open",
      severity: "block",
      message: `${open} decided line${open === 1 ? " is" : "s are"} not carried out in stock yet: post the scrap or the return first.`,
    });
  }
  const waiting = count("waiting");
  if (waiting > 0) {
    findings.push({
      code: "steps_waiting",
      severity: "block",
      message: `${waiting} stock step${waiting === 1 ? " waits" : "s wait"} for approval or shipping.`,
    });
  }
  const nothingLeft = count("nothing_left");
  if (nothingLeft > 0) {
    findings.push({
      code: "steps_nothing_left",
      severity: "warn",
      message: `${nothingLeft} decided line${nothingLeft === 1 ? " has" : "s have"} no stock left to post. Confirm the material was handled another way.`,
    });
  }
  const verification = input.actions.filter(
    (action) => action.kind === "verification",
  );
  if (input.closeRequiresVerification) {
    if (verification.length === 0) {
      findings.push({
        code: "no_verification",
        severity: "block",
        message:
          "This workspace needs a done verification action before an NCR closes.",
      });
    } else if (verification.some((action) => !action.done)) {
      findings.push({
        code: "open_verification",
        severity: "block",
        message: "The verification action is not done yet.",
      });
    }
  }
  const openActions = input.actions.filter(
    (action) =>
      !action.done &&
      !(input.closeRequiresVerification && action.kind === "verification"),
  );
  if (openActions.length > 0) {
    findings.push({
      code: "open_actions",
      severity: "warn",
      message: `${openActions.length} action${openActions.length === 1 ? " is" : "s are"} still open.`,
    });
  }
  if (input.lines.length === 0) {
    findings.push({
      code: "no_lines",
      severity: "warn",
      message: "No affected material is recorded.",
    });
  }
  return findings;
}

/**
 * Throws unless the findings allow the write, through the shared
 * warn-and-acknowledge contract (utils/posting/preflight): 422 while any
 * block remains, 409 while a warning is not acknowledged. Returns the
 * acknowledged warnings, for the record's history.
 */
export function assertFindingsCleared(
  findings: readonly RuleFinding[],
  acknowledged: readonly string[] = [],
) {
  return assertPreflight(findings, acknowledged).acknowledged;
}
