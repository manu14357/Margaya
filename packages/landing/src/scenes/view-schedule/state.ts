export type CenterId = "press" | "drill" | "weld" | "cnc" | "paint" | "pack";
export type JobTone = "progress" | "ready" | "waiting";
export type JobKind = "cut" | "drill" | "weld" | "mill" | "paint" | "pack";

/**
 * One operation of a work order on its work center. Times are days from the
 * start of the plan (0 is Wednesday, October 14); the weekend is 3 to 5.
 */
export type Job = {
  id: string;
  order: string;
  kind: JobKind;
  center: CenterId;
  tone: JobTone;
  start: number;
  end: number;
};

export type ScheduleState = {
  jobs: readonly Job[];
  /** CNC 2 stopped: its work center is closed for `DOWN`. */
  down: boolean;
  /** The plan was made after the machine stopped. */
  replanned: boolean;
};

export type ScheduleAction = { type: "down" } | { type: "replan" };

export const SCHEDULE_CENTERS: readonly CenterId[] = [
  "press",
  "weld",
  "cnc",
  "paint",
  "drill",
  "pack",
];

/** Days shown, the current time, and how long CNC 2 is out. */
export const SCHEDULE_DAYS = 7;
export const NOW = 0.4;
export const DOWN = { center: "cnc", start: NOW, end: 1.5 } as const;

const PLAN: readonly Job[] = [
  job("WO-00045", "cut", "press", "progress", 0.3, 0.95),
  job("WO-00051", "cut", "press", "ready", 1, 1.75),
  job("WO-00042", "weld", "weld", "progress", 0.2, 1.1),
  job("WO-00045", "weld", "weld", "waiting", 1.2, 2.1),
  job("WO-00053", "weld", "weld", "waiting", 5, 5.85),
  job("WO-00048", "mill", "cnc", "ready", 0.45, 1.25),
  job("WO-00051", "mill", "cnc", "waiting", 1.8, 2.4),
  job("WO-00042", "paint", "paint", "waiting", 1.15, 1.85),
  job("WO-00048", "paint", "paint", "waiting", 1.9, 2.45),
  job("WO-00051", "paint", "paint", "waiting", 5.05, 5.85),
  job("WO-00053", "drill", "drill", "ready", 0.45, 1.3),
  job("WO-00042", "pack", "pack", "waiting", 2, 2.7),
  job("WO-00048", "pack", "pack", "waiting", 5, 5.8),
  job("WO-00045", "pack", "pack", "waiting", 5.9, 6.7),
];

/** What the plan makes of it once CNC 2 is known to be out. */
const MOVED: Record<string, readonly [number, number]> = {
  "WO-00048-mill": [1.5, 2.3],
  "WO-00051-mill": [2.35, 2.95],
  "WO-00048-paint": [2.4, 2.95],
};

function job(
  order: string,
  kind: JobKind,
  center: CenterId,
  tone: JobTone,
  start: number,
  end: number,
): Job {
  return { id: `${order}-${kind}`, order, kind, center, tone, start, end };
}

export const initialScheduleState: ScheduleState = {
  jobs: PLAN,
  down: false,
  replanned: false,
};

/** A stop changes nothing by itself; the next plan works around it. */
export function scheduleReducer(
  state: ScheduleState,
  action: ScheduleAction,
): ScheduleState {
  switch (action.type) {
    case "down":
      return state.down ? state : { ...state, down: true };
    case "replan":
      if (!state.down || state.replanned) return state;
      return {
        ...state,
        replanned: true,
        jobs: state.jobs.map((item) => {
          const moved = MOVED[item.id];
          return moved ? { ...item, start: moved[0], end: moved[1] } : item;
        }),
      };
  }
}
