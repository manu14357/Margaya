import { and, desc, eq, inArray } from "drizzle-orm";
import { assertProjectInScope } from "../ai/context";
import db from "../database";
import { activityTable, taskTable, workCenterTable } from "../database/schema";
import { INSPECTION_ITEM_KINDS } from "../inspection/types";
import { maintenanceKpis, maintenanceSummary } from "../maintenance/kpis";
import { getOrder, listOrders, type ShapedOrder } from "../maintenance/orders";
import { z } from "../openapi";
import { shiftDate } from "../utils/calendar-date";
import { workspaceToday } from "../utils/timezone";
import {
  askPlant,
  type Evidence,
  factLines,
  line,
  type PlantReader,
  prose,
} from "./ask";
import { explainFacts, type FactInput } from "./facts";
import { nameScrubber } from "./names";
import { numbersIn } from "./numbers";
import { restrictedOrderProjects } from "./restricted";
import { CONFIDENCE } from "./types";

// Help with a machine from its own past: likely causes, a draft checklist
// and the story of its life. Orders are read with the caller's limits and
// nobody's name goes along.

const READ = { maintenance: ["read"] };
const RIGHTS = { update: false, delete: false };

type Machine = { workCenterId: string | null; assetId: string | null };

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/** Past orders of a machine, newest first, without `skip`. */
async function pastOrders(
  reader: PlantReader,
  machine: Machine,
  skip?: string,
): Promise<ShapedOrder[]> {
  const hidden = await reader.leftOut(READ);
  const lists = await Promise.all([
    machine.workCenterId
      ? listOrders(
          reader.workspaceId,
          { status: "all", workCenterId: machine.workCenterId, limit: 40 },
          hidden,
          RIGHTS,
        )
      : null,
    machine.assetId
      ? listOrders(
          reader.workspaceId,
          { status: "all", assetId: machine.assetId, limit: 40 },
          hidden,
          RIGHTS,
        )
      : null,
  ]);
  const byId = new Map(
    lists.flatMap((list) => list?.items ?? []).map((row) => [row.id, row]),
  );
  return [...byId.values()]
    .filter((row) => row.id !== skip && row.status !== "cancelled")
    .sort((a, b) => +b.createdAt - +a.createdAt)
    .slice(0, 40);
}

/** What was written on the orders' tasks: the text and the last comments. */
async function notesOf(reader: PlantReader, orders: readonly ShapedOrder[]) {
  const notes = new Map<string, string>();
  const ids = orders.map((order) => order.task.id);
  if (ids.length === 0 || !reader.can({ task: ["read"] })) return notes;
  const [scrub, tasks, comments] = await Promise.all([
    nameScrubber(reader.workspaceId),
    db
      .select({ id: taskTable.id, description: taskTable.description })
      .from(taskTable)
      .where(inArray(taskTable.id, ids)),
    db
      .select({ taskId: activityTable.taskId, content: activityTable.content })
      .from(activityTable)
      .where(
        and(
          inArray(activityTable.taskId, ids),
          eq(activityTable.type, "comment"),
        ),
      )
      .orderBy(desc(activityTable.createdAt))
      .limit(60),
  ]);
  for (const task of tasks) {
    const text = scrub(task.description);
    if (text) notes.set(task.id, prose(text, 600));
  }
  for (const { taskId, content } of comments) {
    const said = scrub(content);
    if (!taskId || !said) continue;
    const text = [notes.get(taskId), prose(said, 400)]
      .filter(Boolean)
      .join("\nNote: ");
    if (text.length < 1_600) notes.set(taskId, text);
  }
  return notes;
}

function orderText(order: ShapedOrder, note?: string) {
  const minutes =
    order.actualStart && order.actualEnd
      ? Math.round((+order.actualEnd - +order.actualStart) / 60_000)
      : null;
  return factLines({
    Order: `${order.number} ${order.task.title}`,
    Kind: order.source,
    State: order.status,
    Raised: day(order.createdAt),
    Finished: day(order.actualEnd),
    "Repair minutes": minutes,
    Impact: order.impact,
    "Suspected failure": order.suspectedFailureMode?.name,
    "Failure found": order.actualFailureMode?.name,
    Notes: note,
  });
}

async function orderEvidence(
  reader: PlantReader,
  orders: readonly ShapedOrder[],
): Promise<Evidence[]> {
  const notes = await notesOf(reader, orders.slice(0, 15));
  return orders.map((order) => ({
    id: `order:${order.number}`,
    projectId: order.task.projectId,
    maxChars: 2_000,
    text: orderText(order, notes.get(order.task.id)),
  }));
}

const machineName = async (workCenterId: string | null) => {
  if (!workCenterId) return null;
  const [row] = await db
    .select({
      name: workCenterTable.name,
      description: workCenterTable.description,
    })
    .from(workCenterTable)
    .where(eq(workCenterTable.id, workCenterId))
    .limit(1);
  return row ?? null;
};

/** How often each failure was found on the machine, counted by code. */
export function failureCounts(
  orders: readonly Pick<
    ShapedOrder,
    "source" | "actualFailureMode" | "suspectedFailureMode"
  >[],
) {
  const counts = new Map<string, { name: string; count: number }>();
  for (const order of orders) {
    const mode = order.actualFailureMode ?? order.suspectedFailureMode;
    if (!mode || order.source !== "reactive") continue;
    const row = counts.get(mode.id) ?? { name: mode.name, count: 0 };
    row.count++;
    counts.set(mode.id, row);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 6);
}

const orderRef = (order: ShapedOrder) => ({
  id: order.id,
  number: order.number,
  title: order.task.title,
  status: order.status,
  raisedAt: order.createdAt.toISOString(),
});

const CAUSE_INSTRUCTIONS = `You help a maintenance technician find why a machine failed.
From its past orders, name up to 5 likely causes, the most likely first.
- A cause rests on past orders that are alike; "orders" lists their ids (the source attributes, such as order:MO-12). A cause no past order points to has "confidence" low.
- "check" is one short, safe first thing to look at. Never tell anyone to open, reach into or bypass a running machine.
- Say "may", never that something is the cause. Never name a person.
- With no past order that is alike, return no causes.`;

const causeAnswer = z.object({
  causes: z.array(
    z.object({
      cause: z.string(),
      check: z.string(),
      orders: z.array(z.string()),
      confidence: z.enum(CONFIDENCE),
    }),
  ),
});

export async function likelyCauses(
  reader: PlantReader,
  order: {
    id: string;
    projectId: string;
    workCenterId: string | null;
    registerItemId: string | null;
  },
  input: { locale?: string },
) {
  assertProjectInScope(reader.scope, order.projectId);
  const machine = {
    workCenterId: order.workCenterId,
    assetId: order.registerItemId,
  };
  const past = await pastOrders(reader, machine, order.id);
  const failures = failureCounts(past);
  if (past.length === 0) return { causes: [], failures, checked: 0 };
  const about = (
    await orderEvidence(reader, [await getOrder(order.id, RIGHTS)])
  ).map((entry) => ({ ...entry, id: "this-order" }));
  const evidence = await orderEvidence(reader, past.slice(0, 25));
  const { value, evidence: sent } = await askPlant(reader, {
    feature: "maintenance_assist",
    instructions: CAUSE_INSTRUCTIONS,
    request: "What may have caused the failure in the block this-order?",
    evidence: [
      ...about,
      {
        id: "failures",
        text: failures
          .map(({ name, count }) => `- ${name}: ${count} times`)
          .join("\n"),
      },
      ...evidence,
    ],
    answer: causeAnswer,
    locale: input.locale,
    maxTokens: 2_500,
  });
  const ids = new Set(sent.map(({ id }) => id));
  const byId = new Map(past.map((row) => [`order:${row.number}`, row]));
  return {
    causes: value.causes.slice(0, 5).flatMap((entry) => {
      const cause = line(entry.cause, 400);
      if (!cause) return [];
      const orders = [...new Set(entry.orders.map((id) => id.trim()))].flatMap(
        (id) => (ids.has(id) ? (byId.get(id) ?? []) : []),
      );
      return [
        {
          cause,
          check: line(entry.check, 400),
          orders: orders.map(orderRef),
          confidence: orders.length ? entry.confidence : ("low" as const),
        },
      ];
    }),
    failures,
    checked: Math.min(past.length, 25),
  };
}

const CHECKLIST_INSTRUCTIONS = `You draft a maintenance checklist a technician works through.
- Short items, one check each, in the order of the work, in sections. "kind" is pass_fail, number, text or photo.
- "min", "max" and "unit" only when the evidence gives those exact values, else null. Never invent a torque, pressure, interval, part or limit.
- Start from what the plan or order says and from what failed on this machine before.
- "critical" only for a check whose failure must stop the machine from running, when the evidence says so.
- What a good checklist needs and the evidence does not say goes into "gaps".
- "basis" lists the ids of the blocks an item rests on; "confidence" is low for an item that comes from general practice only.`;

const checklistAnswer = z.object({
  name: z.string(),
  sections: z.array(
    z.object({
      title: z.string(),
      items: z.array(
        z.object({
          label: z.string(),
          help: z.string().nullable(),
          kind: z.enum(INSPECTION_ITEM_KINDS),
          min: z.number().nullable(),
          max: z.number().nullable(),
          unit: z.string().nullable(),
          critical: z.boolean(),
          basis: z.array(z.string()),
          confidence: z.enum(CONFIDENCE),
        }),
      ),
    }),
  ),
  gaps: z.array(z.string()),
});

export async function draftChecklist(
  reader: PlantReader,
  about: {
    title: string;
    description: string | null;
    parts?: string | null;
    projectId: string | null;
    machine: Machine;
    orderId?: string;
  },
  input: { locale?: string },
) {
  if (about.projectId) assertProjectInScope(reader.scope, about.projectId);
  const [machine, past] = await Promise.all([
    machineName(about.machine.workCenterId),
    pastOrders(reader, about.machine, about.orderId),
  ]);
  const { value, evidence: sent } = await askPlant(reader, {
    feature: "maintenance_assist",
    instructions: CHECKLIST_INSTRUCTIONS,
    request: "Draft a checklist for this maintenance work.",
    evidence: [
      {
        id: "work",
        projectId: about.projectId,
        maxChars: 8_000,
        text: factLines({
          Work: about.title,
          Machine: machine?.name,
          "About the machine": machine?.description,
          Procedure: about.description,
          Parts: about.parts,
        }),
      },
      ...(await orderEvidence(reader, past.slice(0, 15))),
    ],
    answer: checklistAnswer,
    locale: input.locale,
    maxTokens: 5_000,
  });
  const ids = new Set(sent.map(({ id }) => id));
  const known = new Set(sent.flatMap(({ text }) => numbersIn(text)));
  const limit = (kind: string, value: number | null) =>
    kind === "number" &&
    value !== null &&
    numbersIn(String(value)).every((text) => known.has(text))
      ? value
      : null;
  return {
    name: line(value.name, 200) ?? about.title.slice(0, 200),
    sections: value.sections.slice(0, 10).flatMap((section) => {
      const items = section.items.slice(0, 30).flatMap((item) => {
        const label = line(item.label, 300);
        if (!label) return [];
        let min = limit(item.kind, item.min);
        let max = limit(item.kind, item.max);
        if (min !== null && max !== null && min > max) min = max = null;
        const leftOut =
          item.kind === "number" &&
          ((item.min !== null && min === null) ||
            (item.max !== null && max === null));
        const basis = [...new Set(item.basis.map((id) => id.trim()))].filter(
          (id) => ids.has(id),
        );
        return [
          {
            label,
            help: line(item.help, 1_000),
            kind: item.kind,
            min,
            max,
            unit: item.kind === "number" ? line(item.unit, 20) : null,
            critical:
              item.critical &&
              (item.kind === "number" || item.kind === "pass_fail"),
            basis,
            valueLeftOut: leftOut,
            confidence:
              basis.length === 0 || leftOut
                ? ("low" as const)
                : item.confidence,
          },
        ];
      });
      return items.length
        ? [{ title: line(section.title, 200) ?? "", items }]
        : [];
    }),
    gaps: value.gaps.slice(0, 15).flatMap((gap) => line(gap, 300) ?? []),
  };
}

/** What an order's work is: its task's title and text. */
export async function orderWork(
  reader: PlantReader,
  order: {
    id: string;
    taskId: string;
    projectId: string;
    workCenterId: string | null;
    registerItemId: string | null;
  },
) {
  const [task] = await db
    .select({ title: taskTable.title, description: taskTable.description })
    .from(taskTable)
    .where(eq(taskTable.id, order.taskId))
    .limit(1);
  return {
    title: task?.title ?? "",
    description: reader.can({ task: ["read"] })
      ? (task?.description ?? null)
      : null,
    projectId: order.projectId,
    machine: {
      workCenterId: order.workCenterId,
      assetId: order.registerItemId,
    },
    orderId: order.id,
  };
}

const LIFE_INSTRUCTIONS = `You sum up a machine's life for the people who look after it.
Say what keeps failing, how the last year went against the year before, and what is open or planned. "next" lists what is worth planning, only from the facts.`;

/** A year back: long enough to show what keeps coming back. */
const LIFE_DAYS = 365;

export async function machineLife(
  reader: PlantReader,
  workCenter: { id: string; name: string; registerItemId: string | null },
  input: { locale?: string },
) {
  const { workspaceId } = reader;
  const hidden = await reader.leftOut(READ);
  const to = await workspaceToday(workspaceId);
  const from = shiftDate(to, 1 - LIFE_DAYS);
  const machine = {
    workCenterId: workCenter.id,
    assetId: workCenter.registerItemId,
  };
  const [kpis, summary, past] = await Promise.all([
    maintenanceKpis(
      workspaceId,
      { from, to, workCenterId: workCenter.id },
      hidden,
    ),
    maintenanceSummary(workspaceId, { workCenterId: workCenter.id }, hidden),
    pastOrders(reader, machine),
  ]);
  if (past.length === 0) return { from, to, explanation: null, facts: [] };
  const hours = (minutes: number | null) =>
    minutes === null ? null : Number((minutes / 60).toFixed(1));
  const period = (values: typeof kpis.current) => ({
    failures: values.failures,
    mttrHours: hours(values.mttrMinutes),
    mtbfHours: hours(values.mtbfMinutes),
    downHours: hours(values.downtimeMinutes),
    from: values.from,
    to: values.to,
  });
  const inWords = (values: ReturnType<typeof period>) =>
    `${values.from} to ${values.to}: ${values.failures} failures, ${values.downHours} hours down, mean time to repair ${values.mttrHours ?? "unknown"} hours, mean time between failures ${values.mtbfHours ?? "unknown"} hours`;
  const current = period(kpis.current);
  const facts: FactInput[] = [
    {
      key: "machine",
      values: {
        name: workCenter.name,
        down: summary.down ? 1 : 0,
        open: summary.openOrders,
      },
      record: {
        type: "work_center",
        id: workCenter.id,
        label: workCenter.name,
      },
      text: `Machine ${workCenter.name} is ${summary.down ? "down" : "running"} now, with ${summary.openOrders} open maintenance orders`,
    },
    {
      key: "machine_period",
      values: current,
      text: `Last year, ${inWords(current)}`,
    },
  ];
  // A machine with no order before that has no year to compare with.
  if (past.some((order) => (day(order.createdAt) ?? from) < from)) {
    const before = period(kpis.previous);
    facts.push({
      key: "machine_before",
      values: before,
      text: `The year before, ${inWords(before)}`,
    });
  }
  for (const mode of kpis.failureModes.slice(0, 5)) {
    facts.push({
      key: "failure_mode",
      values: { name: mode.name, count: mode.count },
      text: `Failure found in the last year: ${mode.name}, ${mode.count} times`,
    });
  }
  if (summary.nextPlanned) {
    facts.push({
      key: "next_planned",
      values: {
        name: summary.nextPlanned.name,
        date: summary.nextPlanned.date,
      },
      record: {
        type: "maintenance_plan",
        id: summary.nextPlanned.planId,
        label: summary.nextPlanned.name,
      },
      text: `Next planned maintenance: ${summary.nextPlanned.name} on ${summary.nextPlanned.date}`,
    });
  }
  const notes = await notesOf(reader, past.slice(0, 12));
  for (const order of past.slice(0, 12)) {
    facts.push({
      key: "past_order",
      values: {
        title: order.task.title,
        status: order.status,
        source: order.source,
        at: (order.actualEnd ?? order.createdAt).toISOString(),
        failure: order.actualFailureMode?.name ?? null,
      },
      record: {
        type: "maintenance_order",
        id: order.id,
        label: order.number,
      },
      projectId: order.task.projectId,
      text: orderText(order, notes.get(order.task.id)),
    });
  }
  const result = await explainFacts(reader, {
    feature: "maintenance_assist",
    instructions: LIFE_INSTRUCTIONS,
    request: "Sum up this machine's life.",
    facts,
    projectIds: await restrictedOrderProjects(reader),
    locale: input.locale,
  });
  return { from, to, ...result };
}
