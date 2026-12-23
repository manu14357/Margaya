import type { RecordFacts } from "./facts";

// What differs between two versions of a production record, as a flat list:
// what it is about, which field, and the two values. Pure.

export const RECORD_SECTIONS = [
  "order",
  "operation",
  "time",
  "report",
  "step",
  "inspection",
  "instruction",
  "material",
  "output",
] as const;
export type RecordSection = (typeof RECORD_SECTIONS)[number];

export const RECORD_FIELDS = [
  "quantity",
  "scrapAllowance",
  "completed",
  "scrapped",
  "received",
  "reference",
  "customer",
  "startedAt",
  "completedAt",
  "workCenter",
  "status",
  "target",
  "good",
  "reworked",
  "finishedAt",
  "finishedBy",
  "shortReason",
  "setupSeconds",
  "labourSeconds",
  "machineSeconds",
  "answer",
  "outcome",
  "version",
  "expiresOn",
  "overrideReason",
] as const;
export type RecordField = (typeof RECORD_FIELDS)[number];

export type RecordChange = {
  section: RecordSection;
  /** The operation, step, item or lot it is about, as people know it. */
  subject: string;
  field: RecordField;
  before: string | null;
  after: string | null;
};

type Entry = Omit<RecordChange, "before" | "after"> & { value: string | null };

function flatten(facts: RecordFacts): Map<string, Entry> {
  const { names } = facts;
  const entries = new Map<string, Entry>();
  const add = (
    section: RecordSection,
    id: string,
    subject: string,
    values: Partial<Record<RecordField, string | null>>,
  ) => {
    for (const [field, value] of Object.entries(values)) {
      entries.set(`${section}:${id}:${field}`, {
        section,
        subject,
        field: field as RecordField,
        value: value ?? null,
      });
    }
  };
  const person = (id: string | null) =>
    id ? (names.people[id] ?? null) : null;
  const item = (id: string) => {
    const found = names.items[id];
    if (!found) return "";
    return [found.number, found.revision].filter(Boolean).join(" ");
  };
  const operationName = new Map(facts.operations.map((o) => [o.id, o.name]));
  const at = (operationId: string | null, ...rest: (string | null)[]) =>
    [operationId ? operationName.get(operationId) : null, ...rest]
      .filter(Boolean)
      .join(" · ");

  const { number, itemId: _item, ...order } = facts.order;
  add("order", "order", number, order);
  for (const operation of facts.operations) {
    add("operation", operation.id, operation.name, {
      workCenter: operation.workCenterId
        ? (names.workCenters[operation.workCenterId] ?? null)
        : null,
      status: operation.status,
      target: operation.target,
      good: operation.good,
      scrapped: operation.scrapped,
      reworked: operation.reworked,
      startedAt: operation.startedAt,
      finishedAt: operation.finishedAt,
      finishedBy: person(operation.finishedBy),
      shortReason: operation.shortReason,
    });
    for (const time of operation.time) {
      add(
        "time",
        `${operation.id}:${time.kind}:${time.userId ?? ""}`,
        at(operation.id, person(time.userId)),
        time.kind === "machine"
          ? { machineSeconds: String(time.seconds) }
          : time.kind === "setup"
            ? { setupSeconds: String(time.seconds) }
            : { labourSeconds: String(time.seconds) },
      );
    }
  }
  for (const report of facts.reports) {
    add(
      "report",
      report.id,
      at(report.operationId, report.reason, report.lot, person(report.userId)),
      report.kind === "good"
        ? { good: report.quantity }
        : report.kind === "scrap"
          ? { scrapped: report.quantity }
          : { reworked: report.quantity },
    );
  }
  for (const step of facts.steps) {
    add(
      "step",
      `${step.id}:${step.lot ?? ""}`,
      at(step.operationId, step.label, step.lot),
      { answer: step.value === null ? null : String(step.value) },
    );
  }
  for (const run of facts.inspections) {
    add("inspection", run.id, at(run.operationId, run.name), {
      status: run.status,
      outcome: run.outcome,
    });
  }
  for (const run of facts.instructions) {
    add("instruction", run.id, at(run.operationId, run.number, run.lot), {
      version: String(run.version),
      finishedAt: run.finishedAt,
      overrideReason: run.overrideReason,
    });
  }
  for (const line of facts.materials) {
    add(
      "material",
      `${line.itemId}:${line.lot ?? ""}`,
      [item(line.itemId), line.lot].filter(Boolean).join(" · "),
      { quantity: line.quantity },
    );
  }
  for (const line of facts.output) {
    add(
      "output",
      `${line.document}:${line.lot ?? ""}`,
      [line.document, line.lot].filter(Boolean).join(" · "),
      { quantity: line.quantity, expiresOn: line.expiresOn },
    );
  }
  return entries;
}

export function recordChanges(
  before: RecordFacts,
  after: RecordFacts,
): RecordChange[] {
  const old = flatten(before);
  const now = flatten(after);
  const changes: RecordChange[] = [];
  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const was = old.get(key);
    const is = now.get(key);
    const entry = is ?? was;
    if (!entry) continue;
    const [from, to] = [was?.value ?? null, is?.value ?? null];
    if (from === to) continue;
    changes.push({
      section: entry.section,
      subject: entry.subject,
      field: entry.field,
      before: from,
      after: to,
    });
  }
  return changes.sort(
    (a, b) =>
      RECORD_SECTIONS.indexOf(a.section) - RECORD_SECTIONS.indexOf(b.section),
  );
}
