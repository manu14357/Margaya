// Who stands where, worked out from the staffing board. Pure: the API checks
// and warns; this only counts and sorts for the screen.

type Shift = { id: string; start: string; end: string };
export type StaffedAssignment = {
  id: string;
  userId: string;
  workCenterId: string;
  day: string;
  shiftId: string | null;
  hours: number | null;
};
type Away = { from: string; to: string; hours: number | null };
export type StaffedPerson = {
  id: string;
  name: string;
  workCenterId: string | null;
  away: readonly Away[];
};
export type StaffedBoard = {
  shifts: readonly Shift[];
  workCenters: readonly {
    id: string;
    days: readonly { day: string; openMinutes: number }[];
  }[];
  assignments: readonly StaffedAssignment[];
};

const minuteOf = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

/** A shift that ends at or before its start goes on past midnight. */
export function shiftMinutes({ start, end }: Pick<Shift, "start" | "end">) {
  const length = minuteOf(end) - minuteOf(start);
  return length > 0 ? length : length + 24 * 60;
}

/** A working day, where neither a shift nor opening hours say how long. */
const FULL_DAY = 8 * 60;

/** How long somebody is there: what was typed, the shift, or the day. */
export function assignmentMinutes(
  assignment: StaffedAssignment,
  board: Pick<StaffedBoard, "shifts" | "workCenters">,
): number {
  if (assignment.hours !== null) return assignment.hours * 60;
  const shift = board.shifts.find(({ id }) => id === assignment.shiftId);
  if (shift) return shiftMinutes(shift);
  const open = board.workCenters
    .find(({ id }) => id === assignment.workCenterId)
    ?.days.find(({ day }) => day === assignment.day)?.openMinutes;
  return Math.min(open || FULL_DAY, FULL_DAY);
}

/** Each person's planned minutes on the days shown. */
export function plannedMinutes(board: StaffedBoard): Map<string, number> {
  const minutes = new Map<string, number>();
  for (const one of board.assignments) {
    minutes.set(
      one.userId,
      (minutes.get(one.userId) ?? 0) + assignmentMinutes(one, board),
    );
  }
  return minutes;
}

/** Off the whole day, some hours of it, or not at all. */
export function awayOn(
  person: Pick<StaffedPerson, "away">,
  day: string,
): "day" | number | null {
  const found = person.away.filter(({ from, to }) => from <= day && day <= to);
  if (found.some(({ hours }) => hours === null)) return "day";
  const hours = found.reduce((sum, one) => sum + (one.hours ?? 0), 0);
  return hours > 0 ? hours : null;
}

export type Candidate<P> = {
  person: P;
  away: "day" | number | null;
  /** Where they are already that day. */
  at: string[];
};

/**
 * Who can be put somewhere on a day: the ones who usually work there first,
 * then who is free, then who is somewhere else, and last who is away.
 */
export function candidates<P extends StaffedPerson>(
  people: readonly P[],
  assignments: readonly StaffedAssignment[],
  workCenterId: string,
  day: string,
): Candidate<P>[] {
  const rank = ({ person, away, at }: Candidate<P>) =>
    away === "day"
      ? 3
      : at.length > 0
        ? 2
        : person.workCenterId === workCenterId
          ? 0
          : 1;
  return people
    .map((person) => ({
      person,
      away: awayOn(person, day),
      at: assignments
        .filter((one) => one.userId === person.id && one.day === day)
        .map((one) => one.workCenterId),
    }))
    .filter(({ at }) => !at.includes(workCenterId))
    .sort(
      (a, b) => rank(a) - rank(b) || a.person.name.localeCompare(b.person.name),
    );
}

/** The cell a chip was dropped on; its id says both. */
export const cellId = (workCenterId: string, day: string) =>
  `${day}|${workCenterId}`;

export function readCell(id: string) {
  const at = id.indexOf("|");
  return at < 0
    ? null
    : { day: id.slice(0, at), workCenterId: id.slice(at + 1) };
}
