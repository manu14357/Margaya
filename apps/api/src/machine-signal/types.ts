import type {
  MachineSourceProblem,
  MachineState,
  MachineTimeStatus,
} from "../database/schema";

// The machine monitoring vocabulary, part of the Maintenance app.

export const REPORTED_STATES = ["running", "idle", "down", "offline"] as const;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A sender's clock may be this far ahead; its signals count as "now". */
export const CLOCK_SKEW_MS = 2 * MINUTE;
/** How late a signal may be: a gateway that lost its network for a weekend. */
export const SIGNAL_WINDOW_MS = 3 * DAY;
export const MAX_SIGNALS_PER_PUSH = 100;
export const MAX_SIGNAL_ID = 100;
export const MAX_SIGNAL_NOTE = 200;
/** A hundred signals with long ids and notes fit well inside. */
export const MAX_PUSH_BYTES = 64 * 1024;

/** An idle gap this short belongs to the run: a part is being changed. */
export const RUN_GAP_MS = 5 * MINUTE;
/** Running time shorter than this is not worth an entry or a question. */
export const MIN_RUN_MS = MINUTE;

/** Running time nobody claimed leaves the review list after this long. */
export const REVIEW_DAYS = 30;
/** How long the state log is kept. */
export const HISTORY_DAYS = 180;

export const DEFAULT_OFFLINE_MINUTES = 15;
export const MAX_OFFLINE_MINUTES = 1440;
export const MAX_REQUEST_MINUTES = 7 * 24 * 60;
export const MAX_SOURCES = 1000;

/** Ids and states only: no note, no key and no name. */
export const MACHINE_STATE_EVENT = "machine.state_changed" as const;
export type MachineStateChangedEvent = {
  workspaceId: string;
  workCenterId: string;
  state: MachineState;
  previousState: MachineState;
  since: string;
  userId: null;
};

/** Changes people make; recorded in the audit log. Never a key. */
export const MACHINE_EVENTS = {
  sourceCreated: "machine.source_created",
  sourceUpdated: "machine.source_updated",
  keyReplaced: "machine.source_key_replaced",
  sourceDeleted: "machine.source_deleted",
  timeDecided: "machine.time_decided",
} as const;

export type MachineSourceEvent = {
  workspaceId: string;
  sourceId: string;
  workCenterId: string;
  name: string;
  /** The names of the changed settings. */
  changed?: string[];
  userId: string | null;
};

export type MachineTimeEvent = {
  workspaceId: string;
  machineTimeId: string;
  workCenterId: string;
  status: MachineTimeStatus;
  userId: string | null;
};

export type { MachineSourceProblem, MachineState, MachineTimeStatus };
