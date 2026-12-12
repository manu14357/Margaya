// How full a work center is in a week, for drawing and for words.

export type CapacityHours = {
  availableMinutes: number;
  bookedMinutes: number;
  staffedMinutes: number | null;
};

export type Load = {
  /** Booked as a share of the open time; null where it is closed and empty. */
  share: number | null;
  over: boolean;
  /** Heights in the cell, 1 being the open time; never past `TOP`. */
  booked: number;
  beyond: number;
  staffed: number | null;
};

/** The most that is drawn over a full week. */
export const TOP = 1.5;

export function loadOf({
  availableMinutes,
  bookedMinutes,
  staffedMinutes,
}: CapacityHours): Load {
  if (availableMinutes <= 0) {
    const any = bookedMinutes > 0;
    return {
      share: null,
      over: any,
      booked: 0,
      beyond: any ? TOP - 1 : 0,
      staffed: null,
    };
  }
  const share = bookedMinutes / availableMinutes;
  return {
    share,
    // A minute or two over is rounding, not a problem to solve.
    over: bookedMinutes - availableMinutes > 5,
    booked: Math.min(1, share),
    beyond: Math.min(TOP, Math.max(1, share)) - 1,
    staffed:
      staffedMinutes === null
        ? null
        : Math.min(TOP, staffedMinutes / availableMinutes),
  };
}
