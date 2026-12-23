import type { AppKey } from "@margaya/apps";
import {
  RecordFactError,
  type RecordFacts,
  type RecordReader,
  readRecordFacts,
} from "./facts";

// Answers from the planning and scheduling functions: why an order is late,
// what can be built from stock, what runs out. The dates and quantities are
// what those routes calculated; a model only puts them into words. Each part
// is read with the reader's own credential, and a part they may not read is
// named in `notChecked` instead of guessed.

export const PLANT_QUESTIONS = ["why_late", "can_build", "runs_out"] as const;
export type PlantQuestion = (typeof PLANT_QUESTIONS)[number];

export type PlantAnswer = {
  question: PlantQuestion;
  /** Plain English facts, most telling first. */
  facts: string[];
  /** The records the facts are about, to cite and open. */
  records: RecordFacts[];
  /** Parts left out: the reader has no right to them or the app is off. */
  notChecked: string[];
  /** Projects of every record the facts name, cited or not. */
  projectIds: string[];
};

export type PlantReader = RecordReader & {
  /** False for a project the reader must not be told about. */
  mayRead?: (projectId: string) => boolean;
  /** Drop fields that name records which may live in such a project. */
  withoutLinked?: boolean;
  /** False for an app whose records the reader must leave alone. */
  mayUseApp?: (app: AppKey) => boolean;
  /** False for a record type the reader must leave alone. */
  mayUseType?: (type: string) => boolean;
};

const e = encodeURIComponent;
const DAY = 86_400_000;
const num = (value: string | number | null | undefined) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
/** Decimal text without its spare zeros. */
const qty = (value: string | number | null | undefined) =>
  String(Math.round(num(value) * 1e6) / 1e6);
const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);

type Item = { id: string; number: string; name: string; unit?: string | null };
const itemName = (item: Item) => `${item.number} ${item.name}`;

type Build = {
  today: string;
  buildable: string | null;
  parts: {
    item: Item;
    perUnit: string;
    available: string;
    limiting: boolean;
  }[];
  cumulativeLeadDays: number;
  buy: {
    item: Item;
    quantity: string;
    start: string;
    due: string;
    late: boolean;
  }[];
};
type Grid = {
  today: string;
  weeks: { week: string }[];
  rows: {
    item: Item;
    site: { name: string } | null;
    onHand: string;
    safetyStock: string;
    latestOrderDate: string | null;
    cells: {
      week: string;
      demand: string;
      supply: string;
      planned: string;
      projected: string;
    }[];
  }[];
  more: boolean;
};
type Delay = {
  code: string;
  until: string | null;
  order: { id: string; number: string } | null;
  operation: { name: string } | null;
  workCenter: { name: string } | null;
};
type Plan = {
  orders: {
    id: string;
    projectedEnd: string | null;
    late: boolean;
    lateSince: string | null;
    stale: boolean;
  }[];
  operations: {
    id: string;
    orderId: string;
    name: string;
    position: number;
    status: string;
    start: string | null;
    end: string | null;
    delay: Delay | null;
  }[];
};
type OperationWhy = {
  workCenter: { name: string } | null;
  material: {
    item: { number: string; name: string };
    short: string;
    unit: string | null;
    expectedOn: string | null;
  }[];
};

/** Collects the answer, reading each optional part at most once. */
function collector(question: PlantQuestion) {
  const facts: string[] = [];
  const records = new Map<string, RecordFacts>();
  const notChecked = new Set<string>();
  const projectIds = new Set<string>();
  const touch = (record: RecordFacts) => {
    if (record.projectId) projectIds.add(record.projectId);
  };
  return {
    facts,
    say: (line: string) => {
      if (!facts.includes(line)) facts.push(line);
    },
    cite: (record: RecordFacts) => {
      touch(record);
      records.set(record.id, record);
    },
    /** A record the facts name without citing it. */
    touch,
    /** The data, or null with the part noted when it may not be read. */
    part: <T>(
      name: string,
      result: { ok: true; data: T } | { ok: false; status: number },
    ): T | null => {
      if (result.ok) return result.data;
      notChecked.add(name);
      return null;
    },
    skip: (name: string) => notChecked.add(name),
    done: (): PlantAnswer => ({
      question,
      facts,
      records: [...records.values()],
      notChecked: [...notChecked],
      projectIds: [...projectIds],
    }),
  };
}
type Collector = ReturnType<typeof collector>;

const uses = (reader: PlantReader, app: AppKey) =>
  reader.mayUseApp?.(app) ?? true;
const usesType = (reader: PlantReader, type: string) =>
  reader.mayUseType?.(type) ?? true;

/** A record the reader may be told about, or null. */
async function open(reader: PlantReader, type: string, id: string) {
  if (!usesType(reader, type)) return null;
  try {
    const record = await readRecordFacts(
      reader,
      { type, id },
      { withoutLinked: reader.withoutLinked },
    );
    if (record.projectId && reader.mayRead?.(record.projectId) === false) {
      return null;
    }
    return record;
  } catch (error) {
    if (error instanceof RecordFactError) return null;
    throw error;
  }
}

/** Schedule times are instants; a day is enough to answer with. */
const dayOf = (at: string | null) => (at ? at.slice(0, 10) : null);

function delayText(name: string, delay: Delay): string {
  const until = delay.until ? ` until ${dayOf(delay.until)}` : "";
  const center = delay.workCenter?.name ?? "its work center";
  switch (delay.code) {
    case "queued_behind":
      return `${name} waits in the queue of ${center}${delay.order ? ` behind ${delay.order.number}` : ""}${until}.`;
    case "waits_for_operation":
      return `${name} waits for ${delay.operation ? `the operation ${delay.operation.name}` : "an earlier operation"}${until}.`;
    case "no_operator":
      return `${name} waits: no qualified person is free${until}.`;
    case "closed":
      return `${name} waits: ${center} is closed${until}.`;
    case "maintenance":
      return `${name} waits: ${center} is out of use for maintenance${until}.`;
    case "too_little_time":
      return `${name} waits: the free time before that is too short${until}.`;
    case "no_work_center":
      return `${name} has no work center that can do it.`;
    case "beyond_horizon":
      return `${name} finds no free time as far as the schedule looks ahead.`;
    case "start_date":
      return `${name} may not start before the order's start date${until}.`;
    case "pinned":
      return `A person fixed the start of ${name}.`;
    case "waits_for_material":
      return `${name} waits for material${until}.`;
    default:
      return `${name} is held back by the schedule.`;
  }
}

/** Longest look ahead of the schedule route, and a week back. */
const PLAN_AHEAD_DAYS = 180;
const MAX_OPERATIONS = 4;

async function whyWorkOrder(
  reader: PlantReader,
  out: Collector,
  record: RecordFacts,
  now: Date,
) {
  out.cite(record);
  const { facts } = record;
  const status = String(facts.status ?? record.status ?? "");
  const due = facts.dueDate as string | undefined;
  out.say(
    `${record.number} is ${status.replace(/_/g, " ")}${due ? `, due ${due}` : ", without a due date"}: ${qty(facts.completedQuantity as string)} of ${qty(facts.quantity as string)} done.`,
  );
  if (facts.late === true) out.say(`${record.number} is past its due date.`);
  if (["completed", "closed", "cancelled"].includes(status)) return;
  if (status === "draft") {
    out.say(
      `${record.number} is not released yet, so no work can start on it.`,
    );
  }
  if (!uses(reader, "scheduling")) return out.skip("schedule");
  const plan = out.part(
    "schedule",
    await reader.api<Plan>(
      "GET",
      `/scheduling/${e(reader.workspaceId)}/plan?from=${new Date(+now - 7 * DAY).toISOString()}&to=${new Date(+now + PLAN_AHEAD_DAYS * DAY).toISOString()}`,
    ),
  );
  const order = plan?.orders.find(({ id }) => id === record.id);
  if (!plan || !order) {
    if (plan) out.say(`${record.number} is not in the schedule.`);
    return;
  }
  if (order.projectedEnd) {
    out.say(
      `The schedule finishes ${record.number} on ${dayOf(order.projectedEnd)}${order.late ? ", which is late" : ""}.`,
    );
  } else {
    out.say(`The schedule has no finish date for ${record.number}.`);
  }
  if (order.stale) {
    out.say("Something changed after this schedule was made.");
  }
  const waiting = plan.operations
    .filter(
      (operation) =>
        operation.orderId === record.id &&
        !["done", "cancelled"].includes(operation.status),
    )
    .sort((a, b) => a.position - b.position)
    .slice(0, MAX_OPERATIONS);
  for (const operation of waiting) {
    // The order it queues behind is named only when the reader may open it,
    // and its project then counts for where the facts may be sent.
    const behind =
      operation.delay?.order && !reader.withoutLinked
        ? await open(reader, "work_order", operation.delay.order.id)
        : null;
    if (behind) out.touch(behind);
    const delay = operation.delay
      ? { ...operation.delay, order: behind ? operation.delay.order : null }
      : null;
    if (delay) out.say(delayText(operation.name, delay));
    const why = await reader.api<OperationWhy>(
      "GET",
      `/scheduling/${e(reader.workspaceId)}/plan/operations/${e(operation.id)}`,
    );
    if (!why.ok) continue;
    for (const short of why.data.material) {
      out.say(
        `${operation.name} is short of ${qty(short.short)} ${short.unit ?? ""} ${short.item.number} ${short.item.name}`.replace(
          /\s+/g,
          " ",
        ) +
          (short.expectedOn
            ? `, expected on ${short.expectedOn}.`
            : ", and nothing is on order that names a date."),
      );
    }
  }
}

/** What building the rest of a line lacks, and when it could be ready. */
async function whyNotBuilt(
  reader: PlantReader,
  out: Collector,
  line: { itemId: string; item: string; short: number; due: string | null },
  salesOrderId: string,
) {
  if (!uses(reader, "planning")) return out.skip("planning");
  const ws = e(reader.workspaceId);
  const build = await reader.api<Build>(
    "GET",
    `/planning/${ws}/items/${e(line.itemId)}/build?quantity=${qty(line.short)}${line.due ? `&due=${line.due}` : ""}`,
  );
  // 404: a bought item, or one without a make method.
  if (!build.ok && build.status !== 404) return out.skip("planning");
  if (build.ok) {
    const { buildable, parts, buy } = build.data;
    if (buildable !== null) {
      const limiting = parts.filter((part) => part.limiting);
      out.say(
        `Parts in stock are enough for ${qty(buildable)} of the ${qty(line.short)} ${line.item} still needed${num(buildable) < line.short && limiting.length ? `; ${limiting.map(({ item }) => itemName(item)).join(", ")} runs out first` : ""}.`,
      );
    }
    for (const part of buy.filter(({ late }) => late).slice(0, 5)) {
      out.say(
        `${qty(part.quantity)} ${part.item.unit ?? ""} ${itemName(part.item)} should have been ordered by ${part.start}.`.replace(
          /\s+/g,
          " ",
        ),
      );
    }
  }
  const promise = await reader.api<{
    date: string | null;
    fits: boolean | null;
    source: string;
  }>(
    "GET",
    `/planning/${ws}/delivery?itemId=${e(line.itemId)}&quantity=${qty(line.short)}&salesOrderId=${e(salesOrderId)}${line.due ? `&date=${line.due}` : ""}`,
  );
  if (promise.ok && promise.data.date) {
    out.say(
      `The earliest date for ${qty(line.short)} ${line.item} is ${promise.data.date}${promise.data.fits === false ? ", after the promised date" : ""}.`,
    );
  }
}

type SalesOrder = {
  status: string;
  promisedDate: string | null;
  lines: {
    item: Item | null;
    description: string;
    dueDate: string | null;
    late: boolean;
    shipped: boolean;
    toShipQuantity: string;
    availableQuantity: string | null;
    work: {
      done: boolean;
      cancelled: boolean;
      workOrder: { id: string; number: string } | null;
    }[];
  }[];
};

const MAX_LINES = 5;

/** What an open work or purchase order still brings of an item. */
function stillComing(order: RecordFacts, itemNumber: string): number {
  const { facts } = order;
  if (order.type === "work_order") {
    return Math.max(
      num(facts.quantity as string) - num(facts.completedQuantity as string),
      0,
    );
  }
  const lines = Array.isArray(facts.lines) ? facts.lines : [];
  return lines.reduce<number>((sum, line) => {
    if (typeof line !== "object" || Array.isArray(line)) return sum;
    const { item, outstandingQuantity } = line as {
      item?: { number?: string } | string;
      outstandingQuantity?: string;
    };
    const number = typeof item === "object" ? item.number : item;
    return number === itemNumber ? sum + num(outstandingQuantity) : sum;
  }, 0);
}

/** Ids of the first open orders for an item, or none without the right. */
async function openOrders(
  reader: PlantReader,
  type: "work_order" | "purchase_order",
  itemId: string,
): Promise<string[]> {
  const root = type === "work_order" ? "production" : "purchasing";
  if (!uses(reader, root) || !usesType(reader, type)) return [];
  const answer = await reader.api<{ orders: { id: string }[] }>(
    "GET",
    `/${root}/${e(reader.workspaceId)}/orders?status=open&itemId=${e(itemId)}&sort=due&limit=2`,
  );
  return answer.ok ? answer.data.orders.map(({ id }) => id) : [];
}

async function whySalesOrder(
  reader: PlantReader,
  out: Collector,
  record: RecordFacts,
  now: Date,
) {
  out.cite(record);
  const answer = await reader.api<SalesOrder>(
    "GET",
    `/sales/${e(reader.workspaceId)}/orders/${e(record.id)}`,
  );
  const order = out.part("sales order", answer);
  if (!order) return;
  out.say(
    `${record.number} is ${order.status.replace(/_/g, " ")}${order.promisedDate ? `, promised for ${order.promisedDate}` : ", without a promised date"}.`,
  );
  const lines = order.lines.filter(
    (line) => !line.shipped && line.item && num(line.toShipQuantity) > 0,
  );
  if (lines.length === 0) {
    out.say(`${record.number} has nothing left to ship.`);
    return;
  }
  out.say(
    lines.some((line) => line.late)
      ? `${record.number} is past its date with goods still to ship.`
      : `${record.number} is not past its date yet.`,
  );
  for (const line of lines.slice(0, MAX_LINES)) {
    const item = line.item as Item;
    const need = num(line.toShipQuantity);
    const known = line.availableQuantity !== null;
    const have = num(line.availableQuantity);
    out.say(
      `${qty(need)} ${itemName(item)} still to ship${line.dueDate ? ` by ${line.dueDate}` : ""}${known ? `; ${qty(have)} available in stock` : ""}.`,
    );
    if (known && have >= need) {
      out.say(`${itemName(item)} is in stock and only has to be shipped.`);
      continue;
    }
    const linked = (line.work ?? []).flatMap((work) =>
      work.workOrder && !work.done && !work.cancelled
        ? [work.workOrder.id]
        : [],
    );
    const orders: RecordFacts[] = [];
    if (uses(reader, "production")) {
      // Without a link, an open order for the same item may still supply it.
      const ids =
        linked.length > 0
          ? linked
          : await openOrders(reader, "work_order", item.id);
      for (const id of ids) {
        // The order may belong to a project the reader is kept out of.
        const work = await open(reader, "work_order", id);
        if (!work) continue;
        orders.push(work);
        await whyWorkOrder(reader, out, work, now);
      }
    }
    if (orders.length === 0) {
      for (const id of await openOrders(reader, "purchase_order", item.id)) {
        const bought = await open(reader, "purchase_order", id);
        if (!bought) continue;
        orders.push(bought);
        whyPurchaseOrder(out, bought);
      }
    }
    const short = need - Math.max(have, 0);
    const coming = orders.reduce(
      (sum, order) => sum + stillComing(order, item.number),
      0,
    );
    if (orders.length === 0) {
      out.say(
        `No open work order or purchase order you can see supplies ${itemName(item)}.`,
      );
    } else if (coming < short) {
      out.say(
        `The open orders bring ${qty(coming)} of the ${qty(short)} ${itemName(item)} still missing.`,
      );
    }
    if (coming < short) {
      await whyNotBuilt(
        reader,
        out,
        {
          itemId: item.id,
          item: itemName(item),
          short: short - coming,
          due: line.dueDate,
        },
        record.id,
      );
    }
  }
  if (lines.length > MAX_LINES) {
    out.say(`${lines.length - MAX_LINES} more lines were not looked at.`);
  }
}

function whyPurchaseOrder(out: Collector, record: RecordFacts) {
  out.cite(record);
  const { facts } = record;
  const supplier = (facts.supplier as { name?: string } | undefined)?.name;
  const status = String(facts.status ?? "");
  out.say(
    `${record.number}${supplier ? ` at ${supplier}` : ""} is ${status.replace(/_/g, " ")}${facts.requiredDate ? `, needed by ${facts.requiredDate}` : ""}${facts.promisedDate ? `, promised for ${facts.promisedDate}` : ", without a promised date"}.`,
  );
  if (status === "draft") {
    out.say(
      `${record.number} is a draft: it has not been sent to the supplier.`,
    );
  } else if (!facts.sentAt) {
    out.say(`${record.number} was never marked as sent.`);
  } else if (!facts.acknowledgedAt) {
    out.say(
      `${supplier ?? "The supplier"} has not confirmed ${record.number}.`,
    );
  }
  const lines = Array.isArray(facts.lines) ? facts.lines : [];
  for (const line of lines.slice(0, 10)) {
    if (typeof line !== "object" || Array.isArray(line)) continue;
    if (num(line.outstandingQuantity as string) <= 0) continue;
    out.say(
      `${qty(line.outstandingQuantity as string)} ${line.unitCode ?? ""} ${line.description ?? ""} still to arrive${line.dueDate ? `, due ${line.dueDate}` : ""}${line.late === true ? " (late)" : ""}.`.replace(
        /\s+/g,
        " ",
      ),
    );
  }
}

export const ORDER_TYPES = [
  "sales_order",
  "work_order",
  "purchase_order",
] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

async function whyLate(
  reader: PlantReader,
  input: { order: string; type?: OrderType },
  now: Date,
): Promise<PlantAnswer> {
  const out = collector("why_late");
  let refused: RecordFactError | null = null;
  const types = (input.type ? [input.type] : ORDER_TYPES).filter((type) =>
    usesType(reader, type),
  );
  if (types.length === 0) {
    throw new RecordFactError(403, "This order type is turned off here");
  }
  for (const type of types) {
    try {
      const record = await readRecordFacts(
        reader,
        { type, id: input.order },
        { withoutLinked: reader.withoutLinked },
      );
      if (record.projectId && reader.mayRead?.(record.projectId) === false) {
        continue;
      }
      if (type === "sales_order") await whySalesOrder(reader, out, record, now);
      else if (type === "work_order")
        await whyWorkOrder(reader, out, record, now);
      else whyPurchaseOrder(out, record);
      return out.done();
    } catch (error) {
      if (!(error instanceof RecordFactError)) throw error;
      if (error.status !== 404) refused = error;
    }
  }
  throw refused ?? new RecordFactError(404, "Order not found");
}

const MAX_BUILD_ITEMS = 12;

async function canBuild(
  reader: PlantReader,
  input: { item?: string; quantity?: string },
): Promise<PlantAnswer> {
  const out = collector("can_build");
  if (!uses(reader, "planning")) {
    throw new RecordFactError(403, "Planning is turned off for AI");
  }
  if (!usesType(reader, "item")) {
    throw new RecordFactError(403, "Items are turned off here");
  }
  const ws = e(reader.workspaceId);
  let items: string[];
  if (input.item) {
    items = [input.item];
  } else {
    // What somebody may want built: what planning looks at, then what else
    // the company makes.
    const grid = await reader.api<Grid>(
      "GET",
      `/planning/${ws}/grid?kind=make`,
    );
    if (!grid.ok) throw new RecordFactError(grid.status, grid.message);
    items = [...new Set(grid.data.rows.map(({ item }) => item.id))];
    if (items.length < MAX_BUILD_ITEMS) {
      const made = await reader.api<{ items: { id: string }[] }>(
        "GET",
        `/items/workspace/${ws}?supply=make&limit=${MAX_BUILD_ITEMS}`,
      );
      if (made.ok) {
        items = [
          ...new Set([...items, ...made.data.items.map(({ id }) => id)]),
        ];
      }
    }
    if (items.length === 0) {
      out.say("No item is set to be made here.");
      return out.done();
    }
  }
  const more = items.length - MAX_BUILD_ITEMS;
  let asOf = "";
  const none: string[] = [];
  for (const id of items.slice(0, MAX_BUILD_ITEMS)) {
    const record = input.item
      ? await readRecordFacts(reader, { type: "item", id })
      : await open(reader, "item", id);
    if (!record) continue;
    const name = `${record.number} ${record.facts.name ?? record.title}`;
    const build = await reader.api<Build>(
      "GET",
      `/planning/${ws}/items/${e(record.id)}/build${input.quantity ? `?quantity=${e(input.quantity)}` : ""}`,
    );
    if (!build.ok) {
      if (input.item) throw new RecordFactError(build.status, build.message);
      continue;
    }
    const { buildable, parts, buy, today } = build.data;
    asOf = today;
    if (buildable === null) {
      if (input.item) {
        out.cite(record);
        out.say(
          `${name} has no bill of materials, so what can be built is not known.`,
        );
      }
      continue;
    }
    const limiting = parts.filter((part) => part.limiting);
    if (num(buildable) <= 0 && !input.item) {
      none.push(
        `${name}${limiting.length ? ` (no ${limiting.map(({ item }) => itemName(item)).join(", ")})` : ""}`,
      );
      continue;
    }
    out.cite(record);
    out.say(
      `${qty(buildable)} ${name} can be built from the parts available now${limiting.length ? `; ${limiting.map((part) => `${itemName(part.item)} (${qty(part.available)} available, ${qty(part.perUnit)} each)`).join(", ")} sets the limit` : ""}.`,
    );
    if (input.item && input.quantity) {
      for (const part of buy.slice(0, 10)) {
        out.say(
          `For ${qty(input.quantity)}: buy ${qty(part.quantity)} ${itemName(part.item)}, order by ${part.start}.`,
        );
      }
    }
  }
  if (none.length > 0) out.say(`Not from stock: ${none.join("; ")}.`);
  if (more > 0) out.say(`${more} more made items were not looked at.`);
  if (out.facts.length === 0) out.say("Nothing can be built from stock now.");
  if (asOf) {
    out.say(
      `Counted on ${asOf} for each item alone: two items that share a part can't both be built from it.`,
    );
  }
  return out.done();
}

const MAX_SHORT = 25;

async function runsOut(
  reader: PlantReader,
  input: { days?: number },
): Promise<PlantAnswer> {
  const out = collector("runs_out");
  if (!uses(reader, "planning")) {
    throw new RecordFactError(403, "Planning is turned off for AI");
  }
  // The answer names items, so it needs them as much as planning.
  if (!usesType(reader, "item")) {
    throw new RecordFactError(403, "Items are turned off here");
  }
  const days = Math.min(Math.max(input.days ?? 14, 1), 84);
  const ws = e(reader.workspaceId);
  const found: { week: string; line: string; itemId: string }[] = [];
  let until = "";
  let more = false;
  for (const kind of ["buy", "make"] as const) {
    const grid = await reader.api<Grid>(
      "GET",
      `/planning/${ws}/grid?kind=${kind}&weeks=${Math.min(Math.ceil(days / 7) + 1, 12)}`,
    );
    if (!grid.ok) throw new RecordFactError(grid.status, grid.message);
    until = addDays(grid.data.today, days);
    more ||= grid.data.more;
    for (const row of grid.data.rows) {
      // The grid's projection counts orders that planning only suggests; a
      // shelf runs out unless somebody places them.
      let planned = 0;
      const safety = num(row.safetyStock);
      for (const cell of row.cells) {
        if (cell.week > until) break;
        planned += num(cell.planned);
        const left = num(cell.projected) - planned;
        const used = num(cell.demand) > 0;
        if (left > 0 && left >= safety) continue;
        if (left >= 0 && !used) continue;
        const unit = row.item.unit ?? "";
        const state =
          left < 0
            ? `is ${qty(-left)} ${unit} short`
            : left === 0
              ? "is used up"
              : `falls to ${qty(left)} ${unit}, below its safety stock of ${qty(safety)}`;
        found.push({
          week: cell.week,
          itemId: row.item.id,
          line: `${itemName(row.item)}${row.site ? ` at ${row.site.name}` : ""} ${state} in the week of ${cell.week}: ${qty(row.onHand)} on hand${planned > 0 ? `, ${qty(planned)} suggested but not ordered` : ""}${row.latestOrderDate ? `, order by ${row.latestOrderDate}` : ""}.`,
        });
        break;
      }
    }
  }
  found.sort((a, b) => a.week.localeCompare(b.week));
  for (const entry of found.slice(0, MAX_SHORT)) {
    out.say(entry.line);
    const record = await open(reader, "item", entry.itemId);
    if (record) out.cite(record);
  }
  if (found.length === 0) {
    out.say(`Nothing that planning covers runs out by ${until}.`);
  } else if (found.length > MAX_SHORT) {
    out.say(`${found.length - MAX_SHORT} more items run out by ${until}.`);
  }
  if (more) out.say("Planning has more items than were looked at.");
  out.say(
    "Counted from stock, open orders and demand; suggested orders that nobody placed are not counted.",
  );
  return out.done();
}

export type PlantAsk =
  | { question: "why_late"; order: string; type?: OrderType }
  | { question: "can_build"; item?: string; quantity?: string }
  | { question: "runs_out"; days?: number };

/** Answers a planning question for the reader, or throws RecordFactError. */
export function answerPlantQuestion(
  reader: PlantReader,
  ask: PlantAsk,
  now: Date = new Date(),
): Promise<PlantAnswer> {
  switch (ask.question) {
    case "why_late":
      return whyLate(reader, ask, now);
    case "can_build":
      return canBuild(reader, ask);
    case "runs_out":
      return runsOut(reader, ask);
  }
}
