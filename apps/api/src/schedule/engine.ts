import type { ScheduleDeadline, ScheduleDelay } from "../database/schema";

// The planner: pure, no clock and no database inside. The same input always
// gives the same plan, whatever order the rows came in.
//
// One pass, forward from now, one operation at a time per work center:
//   1. work somebody is doing now goes on, for as long as it still takes;
//   2. then what was started and put down, in the order it was started;
//   3. pinned starts keep their place;
//   4. then order by order (deadline, priority, due date), each operation
//      after the ones it waits for, in the first gap that is long enough.
// An operation that began is never interrupted by another one; it pauses
// where the work center is closed or nobody who may do it is there.
//
// Times are milliseconds since 1970.

export type Span = { start: number; end: number };

export type EngineCenter = {
  id: string;
  /** When it is open: sorted, never overlapping. */
  windows: readonly Span[];
  /** Maintenance that takes it out of use, sorted by start. */
  closures: readonly (Span & { orderId: string })[];
  /** Taken by other sites' plans. */
  busy: readonly Span[];
  /** Work here needs somebody who was put here. */
  staffed: boolean;
};

export type EnginePerson = {
  id: string;
  /** At work, whole days off taken out: sorted, never overlapping. */
  hours: readonly Span[];
  /** The hours they were put on a work center for. */
  at: ReadonlyMap<string, readonly Span[]>;
};

/** Who may do it. Left out: anyone, and no person is planned for it. */
export type EngineSkill = {
  needed(centerId: string): boolean;
  has(personId: string, centerId: string, at: number): boolean;
};

export type EngineOperation = {
  id: string;
  position: number;
  /** Where it can be done, the preferred one first; none: no capacity. */
  centerIds: readonly string[];
  /** What is left to do, setup included. */
  work: number;
  /** Somebody's timer, or the machine's, runs for it. */
  running: boolean;
  startedAt: number | null;
  /** Open operations it waits for, also of other orders. */
  dependsOn: readonly string[];
  /** Its material is there from then on. */
  materialAt: number | null;
  pinnedStart: number | null;
  /** A target a person set. */
  needBy: number | null;
  assigneeId: string | null;
  skill?: EngineSkill;
};

export type EngineOrder = {
  id: string;
  deadline: ScheduleDeadline;
  /** The end of its due day. */
  dueAt: number | null;
  /** 0 is the most urgent. */
  priority: number;
  createdAt: number;
  /** The start date people gave. */
  notBefore: number | null;
  /** When its last finished operation ended. */
  doneAt: number | null;
  /** Those still to do. */
  operations: readonly EngineOperation[];
};

export type EngineInput = {
  now: number;
  /** Nothing is planned after this. */
  horizon: number;
  orders: readonly EngineOrder[];
  centers: readonly EngineCenter[];
  people: readonly EnginePerson[];
  /** Hours for work without a work center. */
  fallback: readonly Span[];
  /** Plan this order before every other one ("what if"). */
  first?: string;
};

export type Bar = Span & { personId: string | null };
export type Delay = { code: ScheduleDelay; params: Record<string, string> };

export type PlannedOperation = {
  centerId: string | null;
  /** Null: there is no place for it. */
  start: number | null;
  end: number | null;
  bars: Bar[];
  delay: Delay | null;
  needBy: number | null;
  /** 1 starts first at its work center. */
  rank: number | null;
};

export type PlannedOrder = {
  start: number | null;
  end: number | null;
  late: boolean;
};

export type EngineResult = {
  operations: Map<string, PlannedOperation>;
  orders: Map<string, PlannedOrder>;
};

const DEADLINE_CLASS: Record<ScheduleDeadline, number> = {
  asap: 0,
  hard: 1,
  soft: 2,
  none: 3,
};

type Booking = Span & { operationId: string | null; orderId: string | null };
type Center = EngineCenter & {
  /** Windows without maintenance. */
  open: readonly Span[];
  bookings: Booking[];
  /** The same, joined: what a search has to step over. */
  taken: Span[];
};
type Step = { order: EngineOrder; operation: EngineOperation };
type Placement = {
  centerId: string | null;
  start: number;
  end: number;
  bars: Bar[];
};

/** The index of the first span that ends after `at`. */
export function spanAfter(spans: readonly Span[], at: number): number {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((spans[middle] as Span).end > at) high = middle;
    else low = middle + 1;
  }
  return low;
}

function addSpan(spans: Span[], span: Span) {
  // The first one that ends at its start, or later: they are joined.
  const from = spanAfter(spans, span.start - 1);
  let { start, end } = span;
  let until = from;
  while (until < spans.length && (spans[until] as Span).start <= end) {
    start = Math.min(start, (spans[until] as Span).start);
    end = Math.max(end, (spans[until] as Span).end);
    until += 1;
  }
  spans.splice(from, until - from, { start, end });
}

export function cutSpans(
  spans: readonly Span[],
  gone: readonly Span[],
): Span[] {
  const cuts = [...gone].sort((a, b) => a.start - b.start);
  const left: Span[] = [];
  for (const span of spans) {
    let { start } = span;
    for (const cut of cuts) {
      if (cut.end <= start) continue;
      if (cut.start >= span.end) break;
      if (cut.start > start) left.push({ start, end: cut.start });
      start = cut.end;
      if (start >= span.end) break;
    }
    if (start < span.end) left.push({ start, end: span.end });
  }
  return left;
}

/** When `work` has to begin to be finished by `end`, only in open time. */
export function backFrom(
  open: readonly Span[],
  end: number,
  work: number,
): number {
  let left = work;
  if (left <= 0) return end;
  let index = spanAfter(open, end);
  // The span that ends after `end` may already have begun.
  if (index >= open.length || (open[index] as Span).start >= end) index -= 1;
  for (; index >= 0; index -= 1) {
    const span = open[index] as Span;
    const until = Math.min(span.end, end);
    if (until - span.start >= left) return until - left;
    left -= until - span.start;
  }
  // Before everything that is known: count the rest around the clock.
  return Math.min(end, open[0]?.start ?? end) - left;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const nullsLast = (a: number | null, b: number | null) =>
  (a ?? Number.POSITIVE_INFINITY) === (b ?? Number.POSITIVE_INFINITY)
    ? 0
    : (a ?? Number.POSITIVE_INFINITY) - (b ?? Number.POSITIVE_INFINITY);

function compareOrders(first: string | undefined) {
  return (a: EngineOrder, b: EngineOrder) =>
    Number(b.id === first) - Number(a.id === first) ||
    DEADLINE_CLASS[a.deadline] - DEADLINE_CLASS[b.deadline] ||
    a.priority - b.priority ||
    nullsLast(a.dueAt, b.dueAt) ||
    a.createdAt - b.createdAt ||
    compareText(a.id, b.id);
}

const iso = (at: number) => new Date(at).toISOString();

export function plan(input: EngineInput): EngineResult {
  const { now, horizon } = input;
  const orders = [...input.orders].sort(compareOrders(input.first));
  const centers = new Map<string, Center>(
    input.centers.map((center) => {
      const taken: Span[] = [];
      for (const span of center.busy) addSpan(taken, span);
      return [
        center.id,
        {
          ...center,
          open: center.closures.length
            ? cutSpans(center.windows, center.closures)
            : center.windows,
          bookings: center.busy.map((span) => ({
            ...span,
            operationId: null,
            orderId: null,
          })),
          taken,
        },
      ];
    }),
  );
  const people = [...input.people].sort((a, b) => compareText(a.id, b.id));
  /** Where a person is already planned. */
  const occupied = new Map<string, Span[]>(people.map(({ id }) => [id, []]));

  const steps = new Map<string, Step>();
  for (const order of orders) {
    for (const operation of order.operations) {
      steps.set(operation.id, { order, operation });
    }
  }
  const placed = new Map<string, PlannedOperation>();

  const needsPerson = (center: Center, operation: EngineOperation) =>
    center.staffed || operation.skill?.needed(center.id) === true;

  /** The next stretch, from `at` on, in which the work can go on. */
  function nextStretch(
    center: Center,
    operation: EngineOperation,
    at: number,
    withPeople: boolean,
  ): Bar | null {
    for (
      let index = spanAfter(center.open, at);
      index < center.open.length;
      index += 1
    ) {
      const window = center.open[index] as Span;
      const from = Math.max(window.start, at);
      if (from >= horizon) return null;
      if (!withPeople) {
        return {
          start: from,
          end: Math.min(window.end, horizon),
          personId: null,
        };
      }
      let best: Bar | null = null;
      for (const person of people) {
        const hours = center.staffed ? person.at.get(center.id) : person.hours;
        if (!hours?.length) continue;
        const free = freeSpan(hours, occupied.get(person.id) as Span[], from);
        if (!free || free.start >= window.end) continue;
        const bar = {
          start: free.start,
          end: Math.min(free.end, window.end, horizon),
          personId: person.id,
        };
        if (bar.start >= bar.end) continue;
        const better =
          !best ||
          bar.start < best.start ||
          (bar.start === best.start &&
            (person.id === operation.assigneeId ||
              (best.personId !== operation.assigneeId && bar.end > best.end)));
        if (!better) continue;
        if (
          operation.skill?.needed(center.id) &&
          !operation.skill.has(person.id, center.id, bar.start)
        ) {
          continue;
        }
        best = bar;
      }
      if (best) return best;
    }
    return null;
  }

  /** The first place in `center` where all of the work fits. */
  function fitIn(
    center: Center,
    operation: EngineOperation,
    earliest: number,
  ): Placement | null {
    const withPeople = needsPerson(center, operation);
    let at = earliest;
    while (at < horizon) {
      const first = nextStretch(center, operation, at, withPeople);
      if (!first) return null;
      const next = center.taken[spanAfter(center.taken, first.start)];
      if (next && next.start <= first.start) {
        at = next.end;
        continue;
      }
      const bars = fill(center, operation, first, withPeople, next?.start);
      if (bars) return placementOf(center.id, bars);
      if (!next) return null;
      at = next.end;
    }
    return null;
  }

  function fill(
    center: Center,
    operation: EngineOperation,
    first: Bar,
    withPeople: boolean,
    limit = Number.POSITIVE_INFINITY,
  ): Bar[] | null {
    const bars: Bar[] = [];
    let left = operation.work;
    let stretch: Bar | null = first;
    while (stretch && stretch.start < limit) {
      const end = Math.min(stretch.end, stretch.start + left);
      if (end > limit) return null;
      bars.push({ ...stretch, end });
      left -= end - stretch.start;
      if (left <= 0) return bars;
      stretch = nextStretch(center, operation, stretch.end, withPeople);
    }
    return null;
  }

  function book(step: Step, placement: Placement) {
    const center = placement.centerId && centers.get(placement.centerId);
    if (center && placement.end > placement.start) {
      const { start, end } = placement;
      center.bookings.push({
        start,
        end,
        operationId: step.operation.id,
        orderId: step.order.id,
      });
      addSpan(center.taken, { start, end });
    }
    for (const bar of placement.bars) {
      if (bar.personId) {
        addSpan(occupied.get(bar.personId) as Span[], {
          start: bar.start,
          end: bar.end,
        });
      }
    }
  }

  function unbook(operationId: string, placement: Placement) {
    const center = placement.centerId && centers.get(placement.centerId);
    if (center) {
      center.bookings = center.bookings.filter(
        (booking) => booking.operationId !== operationId,
      );
      center.taken = [];
      for (const booking of center.bookings) addSpan(center.taken, booking);
    }
    for (const bar of placement.bars) {
      if (!bar.personId) continue;
      const spans = occupied.get(bar.personId) as Span[];
      occupied.set(bar.personId, cutSpans(spans, [bar]));
    }
  }

  const nowhere: Center = {
    id: "",
    windows: input.fallback,
    open: input.fallback,
    closures: [],
    busy: [],
    staffed: false,
    bookings: [],
    taken: [],
  };

  function bestPlace(
    operation: EngineOperation,
    earliest: number,
  ): Placement | null {
    const candidates = operation.centerIds.flatMap(
      (id) => centers.get(id) ?? [],
    );
    if (candidates.length === 0) {
      const { skill: _, ...anyone } = operation;
      const found = fitIn(nowhere, anyone, earliest);
      return found && { ...found, centerId: null };
    }
    let best: Placement | null = null;
    for (const center of candidates) {
      const found = fitIn(center, operation, earliest);
      if (
        found &&
        (!best ||
          found.end < best.end ||
          (found.end === best.end && found.start > best.start))
      ) {
        best = found;
      }
    }
    return best;
  }

  /** Why it starts at `start` and not at `ready`. */
  function causeAt(
    operation: EngineOperation,
    centerId: string,
    ready: number,
    start: number,
  ): Delay {
    const center = centers.get(centerId) as Center;
    const until = iso(start);
    const ahead = center.bookings.filter(
      (booking) =>
        booking.operationId !== operation.id &&
        booking.end > ready &&
        booking.start < start,
    );
    if (ahead.length > 0) {
      const last = ahead.reduce((a, b) =>
        b.end > a.end ||
        (b.end === a.end &&
          compareText(b.operationId ?? "", a.operationId ?? "") < 0)
          ? b
          : a,
      );
      return {
        code: "queued_behind",
        params: {
          workCenterId: centerId,
          count: String(ahead.length),
          until: iso(last.end),
          ...(last.operationId && last.orderId
            ? { operationId: last.operationId, workOrderId: last.orderId }
            : {}),
        },
      };
    }
    const closure = center.closures.find(
      (one) => one.end > ready && one.start < start,
    );
    if (closure) {
      return {
        code: "maintenance",
        params: {
          workCenterId: centerId,
          // None when the machine's own signal closed it.
          ...(closure.orderId ? { maintenanceOrderId: closure.orderId } : {}),
          until: iso(closure.end),
        },
      };
    }
    const window = center.open[spanAfter(center.open, ready)];
    const wasOpen = window !== undefined && window.start < start;
    return {
      code:
        needsPerson(center, operation) && wasOpen ? "no_operator" : "closed",
      params: { workCenterId: centerId, until },
    };
  }

  /** Why there is no place at all. */
  function unplaced(operation: EngineOperation, earliest: number): Delay {
    const candidates = operation.centerIds.flatMap(
      (id) => centers.get(id) ?? [],
    );
    const without = candidates.some((center) => {
      if (!needsPerson(center, operation)) return false;
      const open = { ...center, staffed: false };
      const { skill: _, ...anyone } = operation;
      return fitIn(open, anyone, earliest) !== null;
    });
    const stopped = candidates.find((center) =>
      center.closures.some((closure) => closure.end >= horizon),
    );
    const stoppedBy =
      stopped?.closures.find((closure) => closure.end >= horizon)?.orderId ??
      "";
    return without
      ? { code: "no_operator", params: {} }
      : stopped
        ? {
            code: "maintenance",
            params: {
              workCenterId: stopped.id,
              ...(stoppedBy ? { maintenanceOrderId: stoppedBy } : {}),
            },
          }
        : { code: "beyond_horizon", params: {} };
  }

  function write(
    operation: EngineOperation,
    placement: Placement | null,
    delay: Delay | null,
  ) {
    placed.set(operation.id, {
      centerId: placement?.centerId ?? null,
      start: placement?.start ?? null,
      end: placement?.end ?? null,
      bars: placement?.bars ?? [],
      delay,
      needBy: null,
      rank: null,
    });
  }

  // --- 1 and 2: what has begun ---------------------------------------------

  const begun = [...steps.values()]
    .filter(
      ({ operation }) => operation.running || operation.startedAt !== null,
    )
    .sort(
      (a, b) =>
        Number(b.operation.running) - Number(a.operation.running) ||
        nullsLast(a.operation.startedAt, b.operation.startedAt) ||
        compareText(a.operation.id, b.operation.id),
    );
  for (const step of begun) {
    const { operation } = step;
    const center = operation.centerIds
      .flatMap((id) => centers.get(id) ?? [])
      .at(0);
    let placement: Placement | null;
    if (operation.work <= 0) {
      placement = placementOf(center?.id ?? null, [], now);
    } else if (operation.running) {
      // It is being done, whatever the plan thinks of who may do it.
      const place = center ?? nowhere;
      const first = nextStretch(place, operation, now, false);
      const bars = first && fill(place, operation, first, false);
      placement = bars && placementOf(center?.id ?? null, bars);
    } else {
      placement = bestPlace(operation, now);
    }
    if (!placement) {
      write(operation, null, unplaced(operation, now));
      continue;
    }
    book(step, placement);
    const waits =
      !operation.running && placement.centerId && placement.start > now;
    write(
      operation,
      placement,
      !center
        ? { code: "no_work_center", params: {} }
        : waits && placement.centerId
          ? causeAt(operation, placement.centerId, now, placement.start)
          : null,
    );
  }

  // --- 3: pinned starts keep their place until their turn --------------------

  const held = new Map<string, Placement>();
  const pins = [...steps.values()]
    .filter(
      ({ operation }) =>
        operation.pinnedStart !== null &&
        operation.work > 0 &&
        !placed.has(operation.id),
    )
    .sort(
      (a, b) =>
        nullsLast(a.operation.pinnedStart, b.operation.pinnedStart) ||
        compareText(a.operation.id, b.operation.id),
    );
  for (const step of pins) {
    const placement = bestPlace(
      step.operation,
      Math.max(now, step.operation.pinnedStart as number),
    );
    if (!placement?.centerId) continue;
    held.set(step.operation.id, placement);
    book(step, placement);
  }

  // --- 4: everything else ----------------------------------------------------

  const visiting = new Set<string>();
  function place(id: string) {
    const step = steps.get(id);
    if (!step || placed.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const { order, operation } = step;
    const waitsFor = [...operation.dependsOn].sort(compareText);
    for (const before of waitsFor) place(before);

    let ready = now;
    let reason: Delay | null = null;
    const wait = (at: number | null, delay: () => Delay) => {
      if (at === null || at <= ready) return;
      ready = at;
      reason = delay();
    };
    wait(order.notBefore, () => ({ code: "start_date", params: {} }));
    let stuck: string | null = null;
    for (const before of waitsFor) {
      const other = placed.get(before);
      if (!other) continue;
      if (other.end === null) stuck ??= before;
      else {
        wait(other.end, () => ({
          code: "waits_for_operation",
          params: {
            operationId: before,
            workOrderId: steps.get(before)?.order.id ?? order.id,
            until: iso(other.end as number),
          },
        }));
      }
    }
    wait(operation.materialAt, () => ({
      code: "waits_for_material",
      params: { until: iso(operation.materialAt as number) },
    }));
    wait(operation.pinnedStart, () => ({
      code: "pinned",
      params: { until: iso(operation.pinnedStart as number) },
    }));

    const reserved = held.get(id);
    if (reserved) {
      held.delete(id);
      unbook(id, reserved);
    }
    visiting.delete(id);
    if (stuck) {
      write(operation, null, {
        code: "waits_for_operation",
        params: {
          operationId: stuck,
          workOrderId: steps.get(stuck)?.order.id ?? order.id,
        },
      });
      return;
    }
    if (operation.work <= 0) {
      write(
        operation,
        placementOf(operation.centerIds[0] ?? null, [], ready),
        reason,
      );
      return;
    }
    const placement = bestPlace(operation, ready);
    if (!placement) {
      write(operation, null, unplaced(operation, ready));
      return;
    }
    const { centerId, start } = placement;
    const cause =
      centerId && start > ready
        ? causeAt(operation, centerId, ready, start)
        : null;
    write(
      operation,
      placement,
      centerId === null
        ? { code: "no_work_center", params: {} }
        : // A night in between is no reason when something else held it up.
          cause && !(cause.code === "closed" && reason)
          ? cause
          : reason,
    );
    book(step, placement);
  }
  for (const order of orders) {
    const operations = [...order.operations].sort(
      (a, b) => a.position - b.position || compareText(a.id, b.id),
    );
    for (const { id } of operations) place(id);
  }

  // --- targets, ranks and what it means for the orders -----------------------

  writeTargets(steps, placed, centers, input.fallback);
  const result: EngineResult = { operations: placed, orders: new Map() };
  for (const order of orders) {
    const rows = order.operations.map(
      ({ id }) => placed.get(id) as PlannedOperation,
    );
    const whole = rows.every((row) => row.end !== null);
    const ends = rows.flatMap((row) => row.end ?? []);
    const starts = rows.flatMap((row) => row.start ?? []);
    const end = whole
      ? Math.max(order.doneAt ?? Number.NEGATIVE_INFINITY, ...ends)
      : Number.NEGATIVE_INFINITY;
    const finish = Number.isFinite(end) ? end : null;
    const due = order.deadline === "none" ? null : order.dueAt;
    const late = due !== null && (finish === null ? due <= now : finish > due);
    if (late) {
      // Nothing holds it up: there is simply more work than time.
      for (const row of rows) {
        row.delay ??= { code: "too_little_time", params: {} };
      }
    }
    result.orders.set(order.id, {
      start: starts.length > 0 ? Math.min(...starts) : null,
      end: finish,
      late,
    });
  }
  const turn = new Map(orders.map((order, index) => [order.id, index]));
  const byCenter = new Map<string, string[]>();
  for (const [id, row] of placed) {
    if (row.centerId && row.start !== null) {
      byCenter.set(row.centerId, [...(byCenter.get(row.centerId) ?? []), id]);
    }
  }
  for (const ids of byCenter.values()) {
    const row = (id: string) => placed.get(id) as PlannedOperation;
    const step = (id: string) => steps.get(id) as Step;
    ids
      .sort(
        (a, b) =>
          Number(step(b).operation.running) -
            Number(step(a).operation.running) ||
          (row(a).start as number) - (row(b).start as number) ||
          (row(a).end as number) - (row(b).end as number) ||
          (turn.get(step(a).order.id) as number) -
            (turn.get(step(b).order.id) as number) ||
          step(a).operation.position - step(b).operation.position ||
          compareText(a, b),
      )
      .forEach((id, index) => {
        row(id).rank = index + 1;
      });
  }
  return result;
}

function placementOf(
  centerId: string | null,
  bars: Bar[],
  at?: number,
): Placement {
  return {
    centerId,
    bars,
    start: bars[0]?.start ?? (at as number),
    end: bars.at(-1)?.end ?? (at as number),
  };
}

function freeSpan(
  hours: readonly Span[],
  taken: readonly Span[],
  from: number,
): Span | null {
  for (let index = spanAfter(hours, from); index < hours.length; index += 1) {
    const span = hours[index] as Span;
    let start = Math.max(span.start, from);
    let next = spanAfter(taken, start);
    while (next < taken.length && (taken[next] as Span).start <= start) {
      start = (taken[next] as Span).end;
      next += 1;
    }
    if (start >= span.end) continue;
    return {
      start,
      end: Math.min(span.end, taken[next]?.start ?? Number.POSITIVE_INFINITY),
    };
  }
  return null;
}

/**
 * When each operation has to be done: worked back from the due date, or from
 * the target a person set on one after it, through open time only. A target
 * moves nothing; it says which operation falls behind first.
 */
function writeTargets(
  steps: ReadonlyMap<string, Step>,
  placed: ReadonlyMap<string, PlannedOperation>,
  centers: ReadonlyMap<string, Center>,
  fallback: readonly Span[],
) {
  const after = new Map<string, string[]>();
  for (const [id, { operation }] of steps) {
    for (const before of operation.dependsOn) {
      after.set(before, [...(after.get(before) ?? []), id]);
    }
  }
  const known = new Map<string, number | null>();
  const target = (id: string): number | null => {
    const ready = known.get(id);
    if (ready !== undefined) return ready;
    // Also what a loop finds, so that it ends.
    known.set(id, null);
    const { order, operation } = steps.get(id) as Step;
    let at = operation.needBy;
    if (at === null) {
      const limits = (after.get(id) ?? []).flatMap((next) => {
        const end = target(next);
        if (end === null) return [];
        const centerId = placed.get(next)?.centerId;
        const open = (centerId && centers.get(centerId)?.open) || fallback;
        return [backFrom(open, end, steps.get(next)?.operation.work ?? 0)];
      });
      // An operation nothing follows ends the order; so does one only other
      // orders wait for.
      const last = !(after.get(id) ?? []).some(
        (next) => steps.get(next)?.order.id === order.id,
      );
      if (last && order.dueAt !== null && order.deadline !== "none") {
        limits.push(order.dueAt);
      }
      at = limits.length > 0 ? Math.min(...limits) : null;
    }
    known.set(id, at);
    return at;
  };
  for (const id of steps.keys()) {
    const row = placed.get(id);
    if (row) row.needBy = target(id);
  }
}
