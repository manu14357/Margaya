import type { Context } from "hono";
import { assertProjectInScope, projectDataTier } from "../ai/context";
import { mayReadStock } from "../inventory/hidden-stock";
import { readerOf as planReaderOf } from "../schedule";
import { planOrder } from "../schedule/plan-view";
import { whatIf } from "../schedule/what-if";
import { operationWhy } from "../schedule/why";
import { getWorkspaceTimezone } from "../utils/timezone";
import { aiSight, FACT_RULES, type Facts, label } from "./ask";

// Why the plan puts an operation where it is, and what would move if one
// order went first. Who can do the work is only ever a number of people:
// no name, and never why somebody is away.

export const OPERATION_INSTRUCTIONS = `You explain to a planner why one operation is planned when it is, in two to four short sentences.
Rules:
${FACT_RULES}
- Start with what holds it back, then what that means for the order's due date. Name the machine, the order or the material when it is given.
- Never guess at people or why somebody is not available. No headings, no lists.`;

export const CHANGE_INSTRUCTIONS = `You explain to a planner what would change in the plan if one work order went first, in two to five short sentences.
Rules:
${FACT_RULES}
- Say when the order would finish compared with now and with its due date, then which other orders move and which of them become late.
- It is only a trial: nothing has been changed. The planner decides; do not tell them what to do. No headings, no lists.`;

/** A moment as the plant reads it: 2027-03-08 14:30. */
export function moment(timeZone: string) {
  const format = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    dateStyle: "short",
    timeStyle: "short",
  });
  return (at: Date | null | undefined) => (at ? format.format(at) : null);
}

type Say = ReturnType<typeof moment>;
type Delay = Awaited<ReturnType<typeof whatIf>>["operations"][number]["delay"];

export function delayLine(delay: Delay, say: Say): string {
  if (!delay) return "Nothing holds it back: it starts as soon as it can.";
  const until = delay.until ? ` until ${say(delay.until)}` : "";
  const other = delay.order
    ? `${delay.operation?.name ?? "a step"} of order ${delay.order.number}`
    : (delay.operation?.name ?? "work that can't be named here");
  const center = delay.workCenter?.name ?? "the work center";
  switch (delay.code) {
    case "queued_behind":
      return `Held back: ${center} works on ${other}${delay.count && delay.count > 1 ? ` and ${delay.count - 1} more` : ""} first${until}.`;
    case "waits_for_operation":
      return `Held back: it waits for ${other}${until}.`;
    case "no_operator":
      return `Held back: nobody who can do it is free${until}.`;
    case "closed":
      return `Held back: ${center} is closed${until}.`;
    case "maintenance":
      return `Held back: ${center} is out of use for maintenance${until}.`;
    case "too_little_time":
      return `Held back: the free time before that is too short${until}.`;
    case "no_work_center":
      return "Held back: no work center can do it.";
    case "beyond_horizon":
      return "Held back: it finds no time as far as the plan looks ahead.";
    case "start_date":
      return `Held back: the order may not start earlier${until}.`;
    case "pinned":
      return "A person fixed this start.";
    case "waits_for_material":
      return `Held back: it waits for material${until}.`;
    default:
      return "Held back by the plan.";
  }
}

type Order = {
  number: string;
  dueDate: string | null;
  projectedEnd: Date | null;
  late: boolean;
  deadline: string;
  stale: boolean;
};

const DEADLINES: Record<string, string> = {
  none: "The due date doesn't matter: planned last",
  asap: "As soon as possible: planned first",
  soft: "The due date may be missed",
  hard: "The due date must be met",
};

export const orderLines = (order: Order, say: Say) => [
  `Work order: ${order.number}`,
  ...label("Order due", order.dueDate),
  ...label("Order finishes in the plan", say(order.projectedEnd)),
  // Without an end in the plan nobody knows whether it will be in time.
  ...(order.projectedEnd
    ? [order.late ? "The order is late in the plan." : "The order is on time."]
    : []),
  ...label("Deadline", DEADLINES[order.deadline]),
  ...(order.stale
    ? ["Something changed after this plan was made; it will be made again."]
    : []),
];

type Why = Awaited<ReturnType<typeof operationWhy>>;

/** Why an operation has no time in the plan, or what holds back one that has. */
function placeLine(why: Why, say: Say): string {
  if (why.status === "done") return "This operation is done.";
  if (why.start || why.delay) return delayLine(why.delay, say);
  switch (why.order.status) {
    case "draft":
      return "It has no time in the plan: its order is a draft, and only released orders are planned.";
    case "paused":
      return "It has no time in the plan: its order is paused.";
    case "completed":
    case "closed":
    case "cancelled":
      return `It has no time in the plan: its order is ${why.order.status}.`;
    default:
      return "It has no time in the plan yet.";
  }
}

export function whyLines(why: Why, say: Say): string[] {
  const { order } = why;
  return [
    `Operation: ${why.name}`,
    ...label("Work center", why.workCenter?.name),
    ...label("Planned start", say(why.start)),
    ...label("Planned end", say(why.end)),
    ...label("Has to be done by", say(why.needBy)),
    placeLine(why, say),
    `Work: ${why.workMinutes} minutes, of which setup ${why.setupMinutes}`,
    ...orderLines(order, say),
    ...why.before
      .slice(0, 12)
      .map(
        (step) =>
          `Has to finish first: ${step.name}${step.order ? ` of order ${step.order.number}` : ""}, ${step.done ? "done" : `ends ${say(step.end) ?? "at an unknown time"}`}`,
      ),
    ...(why.qualified
      ? [`People who have the skill for it: ${why.qualified.length}`]
      : []),
    ...why.material
      .slice(0, 12)
      .map(
        (gap) =>
          `Missing material: ${gap.short} ${gap.unit} of ${gap.item.number} ${gap.item.name}, ${gap.expectedOn ? `expected ${gap.expectedOn}` : "no arrival date"}`,
      ),
  ];
}

type Change = Awaited<ReturnType<typeof whatIf>>;

export function changeLines(number: string, change: Change, say: Say) {
  return [
    `Trial: work order ${number} goes first`,
    `It would finish: ${say(change.finish) ?? "never, it finds no time"}`,
    ...label("Now it finishes", say(change.currentFinish)),
    ...label("It is due", change.dueDate),
    ...(change.finish
      ? [change.late ? "It would still be late." : "It would be on time."]
      : []),
    ...change.operations
      .filter(({ delay }) => delay)
      .slice(0, 8)
      .map((step) => `${step.name}: ${delayLine(step.delay, say)}`),
    ...(change.displaced.length === 0 && change.hiddenDisplaced === 0
      ? ["No other order would finish later."]
      : []),
    ...change.displaced
      .slice(0, 15)
      .map(
        (order) =>
          `Order ${order.number} would finish ${say(order.to) ?? "never"} instead of ${say(order.from) ?? "never"}${order.dueDate ? `, due ${order.dueDate}` : ""}${order.becomesLate ? ", and become late" : order.late ? ", late either way" : ", still on time"}`,
      ),
    ...(change.displaced.length > 15
      ? [`and ${change.displaced.length - 15} more orders would finish later`]
      : []),
    ...(change.hiddenDisplaced > 0
      ? [
          `Orders that can't be named here and would finish later: ${change.hiddenDisplaced}`,
        ]
      : []),
  ];
}

/** The caller's reader, with every project AI may not read hidden as well. */
async function readerFor(c: Context) {
  const projectId = c.get("projectId") as string;
  const { scope, hiddenProjectIds } = await aiSight(c, projectId);
  assertProjectInScope(scope, projectId);
  const [reader, stock, timeZone] = await Promise.all([
    planReaderOf(c),
    mayReadStock(c),
    getWorkspaceTimezone(scope.workspaceId),
  ]);
  return {
    reader: { ...reader, hiddenProjectIds, stock },
    say: moment(timeZone),
    call: {
      projectIds: [projectId],
      dataTier: projectDataTier(scope, projectId),
    },
  };
}

export async function operationFacts(c: Context, operationId: string) {
  const { reader, say, call } = await readerFor(c);
  const facts: Facts = {
    lines: whyLines(await operationWhy(reader, operationId), say),
  };
  return { facts, ...call };
}

export async function changeFacts(c: Context, orderId: string) {
  const { reader, say, call } = await readerFor(c);
  const [order, change] = await Promise.all([
    planOrder(reader.workspaceId, orderId),
    whatIf(reader, orderId),
  ]);
  const facts: Facts = {
    lines: changeLines(order?.number ?? "", change, say),
  };
  return { facts, ...call };
}
