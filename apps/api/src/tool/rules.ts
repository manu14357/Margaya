import type { GaugeStatus } from "../quality/types";
import type { ToolLifeState, ToolState, ToolStatus } from "./types";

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

/** The count at which a tool's life is due: 90 % of the limit, at least 1. */
export function lifeDueAt(limit: number): number {
  return Math.max(1, Math.floor(limit * 0.9));
}

/**
 * Where a tool is in its life: none without a limit; due from 90 % of the
 * limit; spent at the limit, unless someone allowed it past (overridden).
 */
export function lifeState(input: {
  limit: number | null;
  used: number;
  overridden: boolean;
}): ToolLifeState {
  if (input.limit === null) return "none";
  if (input.used >= input.limit)
    return input.overridden ? "overridden" : "spent";
  if (input.used >= lifeDueAt(input.limit)) return "due";
  return "ok";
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
  life?: ToolLifeState;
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
  if (input.life === "spent") {
    return {
      code: "tool_life_spent",
      message:
        "This tool has reached its life limit. Regrind or replace it and reset its count, or have someone who manages tools allow it past the limit.",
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
