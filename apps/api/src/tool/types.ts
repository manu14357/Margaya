import { registerSequence } from "../numbering/definitions";

// The tool crib of the Maintenance app: tools with a number and a serial,
// handed out to a member, a contractor or a work order and taken back. A
// tool may stand for a gauge; then the gauge's calibration decides whether
// it can go out.

export const TOOL_RECORD_TYPE = "tool" as const;
export const TOOL_SEQUENCE = "tool" as const;

registerSequence({
  key: TOOL_SEQUENCE,
  appKey: "maintenance",
  prefix: "TL-",
  padding: 4,
});

export const TOOL_STATUSES = ["active", "lost", "retired"] as const;
export type ToolStatus = (typeof TOOL_STATUSES)[number];

/** Who has a tool that is out. */
export const TOOL_HOLDER_KINDS = [
  "member",
  "contractor",
  "work_order",
] as const;
export type ToolHolderKind = (typeof TOOL_HOLDER_KINDS)[number];

/** Where a tool is now, worked out on read. */
export const TOOL_STATES = ["in", "out", "overdue"] as const;
export type ToolState = (typeof TOOL_STATES)[number];

/** Where a tool is in its life, worked out on read (rules.ts lifeState). */
export const TOOL_LIFE_STATES = [
  "none",
  "ok",
  "due",
  "spent",
  "overridden",
] as const;
export type ToolLifeState = (typeof TOOL_LIFE_STATES)[number];

export const MAX_TOOL_LIFE = 100_000_000;
export const MAX_LIFE_ENTRIES = 50;

/** Ids, numbers, names of fields and statuses only; never a note. */
export const TOOL_EVENTS = {
  created: "tool.created",
  updated: "tool.updated",
  statusChanged: "tool.status_changed",
  deleted: "tool.deleted",
  checkedOut: "tool.checked_out",
  checkedIn: "tool.checked_in",
  lifeCounted: "tool.life_counted",
  lifeReset: "tool.life_reset",
  lifeOverridden: "tool.life_overridden",
} as const;

export const TOOL_LIFE_DUE_NOTICE = "tool_life_due";

export const TOOL_OVERDUE_NOTICE = "tool_overdue";

export const MAX_TOOL_NAME = 120;
export const MAX_SERIAL = 80;
export const MAX_LOCATION = 120;
export const MAX_NOTES = 2000;
export const MAX_TOOLS_LISTED = 500;
export const MAX_HISTORY = 100;

export const TOOL_NOT_FOUND = "Tool not found";
