import type { GaugeStatus } from "../quality/types";
import type { ToolState, ToolStatus } from "./types";

// Pure rules of the tool crib, shared by the routes, the list and the job.

/** Where a tool is: in, out, or out past its due-back time. */
export function toolState(
  checkout: { dueBackAt: Date | null; returnedAt: Date | null } | null,
  now: Date,
): ToolState {
  if (!checkout || checkout.returnedAt) return "in";
  if (checkout.dueBackAt && checkout.dueBackAt.getTime() < now.getTime()) {
    return "overdue";
  }
  return "out";
}

export type CheckOutRefusal = { code: string; message: string };

/**
 * Why a tool may not go out now, or null. A lost or retired tool stays in
 * the crib's books but can't be handed out; a tool that is a gauge goes out
 * only while the gauge is in calibration (or due soon).
 */
export function checkOutRefusal(input: {
  status: ToolStatus;
  out: boolean;
  gauge: { status: GaugeStatus; retired: boolean } | null;
}): CheckOutRefusal | null {
  if (input.status === "lost") {
    return {
      code: "tool_lost",
      message: "This tool is marked lost. Mark it found before handing it out.",
    };
  }
  if (input.status === "retired") {
    return {
      code: "tool_retired",
      message: "This tool is retired and can't be handed out.",
    };
  }
  if (input.out) {
    return {
      code: "tool_out",
      message: "This tool is already out. Check it in first.",
    };
  }
  const gauge = input.gauge;
  if (gauge) {
    if (gauge.retired) {
      return {
        code: "gauge_retired",
        message: "The gauge this tool stands for is retired.",
      };
    }
    if (gauge.status === "failed") {
      return {
        code: "gauge_failed",
        message:
          "The gauge this tool stands for failed its last calibration. Calibrate it before handing it out.",
      };
    }
    if (gauge.status === "overdue") {
      return {
        code: "gauge_overdue",
        message:
          "The gauge this tool stands for is past its calibration due date. Calibrate it before handing it out.",
      };
    }
    if (gauge.status === "pending") {
      return {
        code: "gauge_pending",
        message:
          "The gauge this tool stands for has never been calibrated. Calibrate it before handing it out.",
      };
    }
  }
  return null;
}
