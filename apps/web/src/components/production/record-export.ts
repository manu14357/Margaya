import type { RecordFacts } from "@/fetchers/production/costs";
import { csvCell } from "@/lib/analytics/csv";

// A production record version as a flat CSV: one row per fact, so a
// spreadsheet can filter by section or operation. Quantities and times stay
// as saved (decimal text, ISO times); names come from the record itself.

export const RECORD_SECTIONS = [
  "order",
  "operation",
  "report",
  "step",
  "inspection",
  "instruction",
  "material",
  "output",
] as const;
export type RecordSection = (typeof RECORD_SECTIONS)[number];

export type RecordCsvLabels = {
  header: [string, string, string, string, string, string, string];
  section: Record<RecordSection, string>;
  /** Field names of the order row and the yes/no of a step. */
  field: (name: string) => string;
  report: Record<RecordFacts["reports"][number]["kind"], string>;
  /** What an inspection came to, or where it stands without a result. */
  inspection: (outcome: string | null, status: string) => string;
  yes: string;
  no: string;
};

type Row = [
  RecordSection,
  string | null,
  string,
  string | null,
  string | null,
  string | null,
  string | null,
];

export function recordCsv(facts: RecordFacts, labels: RecordCsvLabels) {
  const { names } = facts;
  const person = (id: string | null) =>
    id ? (names.people[id] ?? null) : null;
  const itemName = (id: string) => {
    const found = names.items[id];
    return found
      ? [found.number, found.revision, found.name].filter(Boolean).join(" ")
      : id;
  };
  const operation = (id: string | null) =>
    facts.operations.find((entry) => entry.id === id)?.name ?? null;
  const unit = names.items[facts.order.itemId]?.unit ?? null;
  const rows: Row[] = [];
  const { order } = facts;
  rows.push([
    "order",
    null,
    labels.field("item"),
    itemName(order.itemId),
    null,
    null,
    null,
  ]);
  for (const field of [
    "quantity",
    "scrapAllowance",
    "completed",
    "scrapped",
    "received",
    "customer",
    "reference",
    "startedAt",
    "completedAt",
  ] as const) {
    const value = order[field];
    if (value === null || value === "") continue;
    const amount =
      field !== "customer" && field !== "reference" && !field.endsWith("At");
    rows.push([
      "order",
      null,
      labels.field(field),
      amount && unit ? `${value} ${unit}` : value,
      null,
      null,
      null,
    ]);
  }
  for (const entry of facts.operations) {
    rows.push([
      "operation",
      entry.name,
      entry.workCenterId ? (names.workCenters[entry.workCenterId] ?? "") : "",
      `${entry.good} / ${entry.target}`,
      null,
      person(entry.finishedBy),
      entry.finishedAt ?? entry.startedAt,
    ]);
  }
  for (const report of facts.reports) {
    rows.push([
      "report",
      operation(report.operationId),
      [labels.report[report.kind], report.reason].filter(Boolean).join(": "),
      report.quantity,
      report.lot,
      person(report.userId),
      report.at,
    ]);
  }
  for (const step of facts.steps) {
    const value =
      step.value === true
        ? labels.yes
        : step.value === false
          ? labels.no
          : step.value === null
            ? null
            : [String(step.value), step.unit].filter(Boolean).join(" ");
    rows.push([
      "step",
      operation(step.operationId),
      step.label,
      value,
      step.lot,
      person(step.userId),
      step.at,
    ]);
  }
  for (const inspection of facts.inspections) {
    rows.push([
      "inspection",
      operation(inspection.operationId),
      inspection.name,
      labels.inspection(inspection.outcome, inspection.status),
      null,
      person(inspection.userId),
      inspection.at,
    ]);
  }
  for (const instruction of facts.instructions) {
    rows.push([
      "instruction",
      operation(instruction.operationId),
      `${instruction.number} v${instruction.version} ${instruction.name}`,
      instruction.overrideReason,
      instruction.lot,
      person(instruction.userId),
      instruction.finishedAt,
    ]);
  }
  for (const material of facts.materials) {
    rows.push([
      "material",
      null,
      itemName(material.itemId),
      [material.quantity, names.items[material.itemId]?.unit]
        .filter(Boolean)
        .join(" "),
      material.lot,
      null,
      null,
    ]);
  }
  for (const output of facts.output) {
    rows.push([
      "output",
      null,
      output.document,
      [output.quantity, unit].filter(Boolean).join(" "),
      output.lot,
      null,
      output.date,
    ]);
  }
  const lines = [
    labels.header.map(csvCell).join(","),
    ...rows.map(([section, ...rest]) =>
      [labels.section[section], ...rest].map(csvCell).join(","),
    ),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
