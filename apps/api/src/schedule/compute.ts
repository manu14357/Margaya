import { windowsOf } from "../calendar/service";
import {
  addDays,
  joinWindows,
  localDay,
  openWindows,
  startOfDay,
  type WorkWindow,
} from "../calendar/windows";
import { missingSkills, skillNeeds } from "../skill/rules";
import {
  cutSpans,
  type EngineCenter,
  type EngineOperation,
  type EnginePerson,
  type EngineSkill,
  type PlannedOperation,
  type PlannedOrder,
  plan,
  type Span,
} from "./engine";
import { group } from "./group";
import type { OperationFacts, OrderFacts, ScheduleFacts } from "./load";
import { assignedWindows, workingWindows } from "./people-hours";
import { PRIORITY } from "./supply";

// From what is known to a plan: one pass per site, each stepping around what
// the sites before it booked on a shared work center. Pure, so that "what
// if" is the same plan with one thing changed.

export type ComputedPlan = {
  operations: Map<string, PlannedOperation>;
  orders: Map<string, PlannedOrder>;
};

const HOUR_MS = 3_600_000;

const toSpans = (windows: readonly WorkWindow[]): Span[] =>
  windows.map(({ start, end }) => ({ start: +start, end: +end }));

/** Where an operation can be done: people's choice, else its process's. */
export function candidates(
  facts: Pick<ScheduleFacts, "active" | "byProcess" | "centers">,
  operation: Pick<OperationFacts, "workCenterId" | "processId">,
  siteId: string | null,
): string[] {
  const { workCenterId, processId } = operation;
  if (workCenterId) return facts.active.has(workCenterId) ? [workCenterId] : [];
  return (processId ? (facts.byProcess.get(processId) ?? []) : []).filter(
    (id) => {
      const place = facts.centers.get(id)?.siteId ?? null;
      return facts.active.has(id) && (!siteId || !place || place === siteId);
    },
  );
}

/** Whether a work center only works while somebody is put there. */
export function needsStaff(
  facts: Pick<ScheduleFacts, "centers" | "calendars" | "settings">,
  workCenterId: string,
): boolean {
  const center = facts.centers.get(workCenterId);
  if (!center || center.alwaysOn) return false;
  const site = center.siteId
    ? facts.calendars.sites.get(center.siteId)
    : undefined;
  return site?.staffingRequired ?? facts.settings.staffingRequired;
}

/** The time zone a site's days are counted in. */
export function zoneOf(
  { calendars }: Pick<ScheduleFacts, "calendars">,
  siteId: string | null,
): string {
  const site = siteId ? calendars.sites.get(siteId) : undefined;
  return site?.timezone ?? calendars.workspace.timezone;
}

/** Each person's hours, and those at each work center they are put on. */
function peopleOf(facts: ScheduleFacts): EnginePerson[] {
  const { people, calendars } = facts;
  const from = new Date(facts.now);
  const to = new Date(facts.horizon);
  const assigned = group(people.assignments, ({ userId }) => userId);
  return people.ids.map((id) => {
    const away = people.absences.get(id) ?? [];
    const at = new Map<string, WorkWindow[]>();
    const profile = people.profiles.get(id) ?? { siteId: null, shiftId: null };
    for (const assignment of assigned.get(id) ?? []) {
      const center = facts.centers.get(assignment.workCenterId);
      if (!center) continue;
      const windows = assignedWindows(
        assignment,
        center,
        calendars,
        away,
        profile.shiftId,
      );
      at.set(center.id, [...(at.get(center.id) ?? []), ...windows]);
    }
    return {
      id,
      // Only a skill asks for somebody at a work center nobody is put on.
      hours: people.rules
        ? toSpans(workingWindows(profile, calendars, away, from, to))
        : [],
      at: new Map(
        [...at].map(([center, windows]) => [
          center,
          toSpans(joinWindows(windows)),
        ]),
      ),
    };
  });
}

/** Who may do an operation where and when; undefined: nobody asks. */
function skillsOf(
  facts: ScheduleFacts,
): (operation: OperationFacts) => EngineSkill | undefined {
  const { rules, passes } = facts.people;
  if (!rules) return () => undefined;
  const items = new Map(facts.orders.map(({ id, itemId }) => [id, itemId]));
  const zone = facts.calendars.workspace.timezone;
  // Asked for every stretch of every person, so both answers are kept.
  const days = new Map<number, string>();
  const dayAt = (at: number) => {
    const hour = Math.floor(at / HOUR_MS);
    const day = days.get(hour) ?? localDay(new Date(at), zone);
    days.set(hour, day);
    return day;
  };
  const answers = new Map<string, boolean>();
  const remember = (key: string, answer: () => boolean) => {
    const known = answers.get(key);
    if (known !== undefined) return known;
    const found = answer();
    answers.set(key, found);
    return found;
  };
  return ({ id, orderId, processId, skillId }) => {
    const itemId = items.get(orderId);
    const kind = `${processId}|${skillId}|${itemId}`;
    const work = (workCenterId: string) => ({
      processId,
      skillId,
      itemId,
      workCenterId,
    });
    return {
      needed: (centerId) =>
        remember(`${centerId}|${kind}`, () =>
          // A need no skill is tied to yet is nothing to plan by.
          skillNeeds(rules, work(centerId)).some(
            ({ skillIds }) => skillIds.length > 0,
          ),
        ),
      has(personId, centerId, at) {
        if (passes.has(`${id}|${personId}`)) return true;
        const day = dayAt(at);
        return remember(`${personId}|${day}|${centerId}|${kind}`, () =>
          missingSkills(rules, personId, work(centerId), day).every(
            ({ why }) => why === "not_set_up",
          ),
        );
      },
    };
  };
}

/** Who may do it at a work center at a time; null: anyone. */
export function qualifiedFor(
  facts: ScheduleFacts,
  operation: OperationFacts,
  workCenterId: string,
  at: number,
): string[] | null {
  const skill = skillsOf(facts)(operation);
  if (!skill?.needed(workCenterId)) return null;
  return facts.people.ids.filter((id) => skill.has(id, workCenterId, at));
}

function centersOf(
  facts: ScheduleFacts,
  people: readonly EnginePerson[],
): Map<string, EngineCenter> {
  const open = windowsOf(
    facts.centers,
    new Date(facts.now),
    new Date(facts.horizon),
  );
  const centers = new Map<string, EngineCenter>();
  for (const id of facts.centers.keys()) {
    const staffed = needsStaff(facts, id);
    const windows = open.get(id) ?? [];
    // Overtime opens it longer than its own hours.
    const manned = staffed ? people.flatMap(({ at }) => at.get(id) ?? []) : [];
    centers.set(id, {
      id,
      windows: toSpans(
        manned.length > 0
          ? joinWindows([
              ...windows,
              ...manned.map(({ start, end }) => ({
                start: new Date(start),
                end: new Date(end),
              })),
            ])
          : windows,
      ),
      closures: facts.closures.get(id) ?? [],
      busy: [],
      staffed,
    });
  }
  return centers;
}

export function computePlan(
  facts: ScheduleFacts,
  /** This order before every other one. */
  first?: string,
): ComputedPlan {
  const { now, horizon, calendars } = facts;
  const byOrder = group(facts.operations, ({ orderId }) => orderId);
  const gaps = group(facts.gaps, ({ operationId }) => operationId);
  const skillOf = skillsOf(facts);
  let people = peopleOf(facts);
  const centers = centersOf(facts, people);

  const operationOf = (
    operation: OperationFacts,
    siteId: string | null,
    zone: string,
  ): EngineOperation => {
    const expected =
      facts.settings.waitForMaterial && !operation.startedAt
        ? (gaps.get(operation.id) ?? []).flatMap(({ expectedOn }) =>
            expectedOn ? +startOfDay(expectedOn, zone) : [],
          )
        : [];
    return {
      id: operation.id,
      position: operation.position,
      centerIds: candidates(facts, operation, siteId),
      work: operation.setup + operation.run,
      running: operation.running,
      startedAt: operation.startedAt?.getTime() ?? null,
      dependsOn: operation.dependsOn,
      materialAt: expected.length > 0 ? Math.max(...expected) : null,
      pinnedStart: operation.pinnedStart?.getTime() ?? null,
      needBy: operation.needBy?.getTime() ?? null,
      assigneeId: operation.assigneeId,
      skill: skillOf(operation),
    };
  };
  const orderOf = (order: OrderFacts, zone: string) => ({
    id: order.id,
    deadline: order.deadline,
    // It may take until the end of its due day.
    dueAt: order.dueDate ? +startOfDay(addDays(order.dueDate, 1), zone) : null,
    priority: PRIORITY[order.priority],
    createdAt: order.createdAt.getTime(),
    notBefore: order.startDate ? +startOfDay(order.startDate, zone) : null,
    doneAt: order.doneAt?.getTime() ?? null,
    operations: (byOrder.get(order.id) ?? []).map((operation) =>
      operationOf(operation, order.siteId, zone),
    ),
  });

  // Always the same sequence of sites, orders without one last; the site of
  // the order that goes first before the others.
  const bySite = group(facts.orders, ({ siteId }) => siteId ?? "");
  const ahead = first
    ? (facts.orders.find(({ id }) => id === first)?.siteId ?? "")
    : null;
  const sites = [...bySite.keys()].sort(
    (a, b) =>
      Number(b === ahead) - Number(a === ahead) ||
      Number(a === "") - Number(b === "") ||
      (a < b ? -1 : 1),
  );
  const result: ComputedPlan = { operations: new Map(), orders: new Map() };
  for (const site of sites) {
    const zone = zoneOf(facts, site || null);
    const made = plan({
      now,
      horizon,
      first,
      people,
      centers: [...centers.values()],
      fallback: toSpans(
        openWindows(
          calendars.siteHours(site || null),
          new Date(now),
          new Date(horizon),
        ),
      ),
      orders: (bySite.get(site) ?? []).map((order) => orderOf(order, zone)),
    });
    const taken = new Map<string, Span[]>();
    for (const [id, row] of made.orders) result.orders.set(id, row);
    for (const [id, row] of made.operations) {
      result.operations.set(id, row);
      const center = row.centerId ? centers.get(row.centerId) : undefined;
      if (center && row.start !== null && row.end !== null) {
        if (row.end > row.start) {
          const busy = [...center.busy, { start: row.start, end: row.end }];
          centers.set(center.id, { ...center, busy });
        }
      }
      for (const { personId, start, end } of row.bars) {
        if (!personId) continue;
        taken.set(personId, [...(taken.get(personId) ?? []), { start, end }]);
      }
    }
    people = people.map((person) => {
      // Nobody is in two places, also not for two sites.
      const gone = taken.get(person.id);
      if (!gone) return person;
      return {
        id: person.id,
        hours: cutSpans(person.hours, gone),
        at: new Map(
          [...person.at].map(([id, spans]) => [id, cutSpans(spans, gone)]),
        ),
      };
    });
  }
  if (sites.length > 1) rankAcrossSites(result);
  return result;
}

/** A shared work center has one queue, whichever site its work is for. */
function rankAcrossSites({ operations }: ComputedPlan): void {
  const ranked = [...operations].flatMap(([id, row]) =>
    row.rank === null ? [] : [{ id, row, rank: row.rank }],
  );
  for (const rows of group(ranked, ({ row }) => row.centerId ?? "").values()) {
    rows
      .sort(
        (a, b) =>
          (a.row.start ?? 0) - (b.row.start ?? 0) ||
          a.rank - b.rank ||
          (a.id < b.id ? -1 : 1),
      )
      .forEach(({ row }, index) => {
        row.rank = index + 1;
      });
  }
}
