import { divideDecimal } from "@margaya/apps";
import type {
  WorkOrderOperationStatus,
  WorkOrderRecordStatus,
} from "../database/schema";
import { defaultPaper, pdfFileName, renderPdf } from "../pdf/render";
import { type RenderedPdf, workspacePrintInfo } from "../pdf/service";
import type {
  PdfBlock,
  PdfKeyValue,
  PdfLabel,
  PdfPaper,
  PdfSpec,
  PdfValue,
} from "../pdf/spec";
import type { WorkOrderRow } from "../work-order/service";
import type { RecordFacts } from "./facts";
import { recordVersion } from "./records";

// One saved version of a production record as a PDF, for the customer or the
// file. It prints the frozen copy, never the order as it is now, and has no
// costs in it, like the record itself.

const STATUS: Record<WorkOrderRecordStatus, PdfLabel> = {
  draft: { t: "production:records.status.draft" },
  reviewed: { t: "production:records.status.reviewed" },
  confirmed: { t: "production:records.status.confirmed" },
  superseded: { t: "production:records.status.superseded" },
};
const OPERATION_STATUS: Record<WorkOrderOperationStatus, PdfLabel> = {
  waiting: { t: "production:records.operationStatus.waiting" },
  ready: { t: "production:records.operationStatus.ready" },
  in_progress: { t: "production:records.operationStatus.in_progress" },
  paused: { t: "production:records.operationStatus.paused" },
  done: { t: "production:records.operationStatus.done" },
  cancelled: { t: "production:records.operationStatus.cancelled" },
};
const REPORT_KIND: Record<RecordFacts["reports"][number]["kind"], PdfLabel> = {
  good: { t: "production:records.fields.good" },
  scrap: { t: "production:records.fields.scrapped" },
  rework: { t: "production:records.fields.reworked" },
};

const timeKind = (kind: string): PdfLabel =>
  kind === "machine"
    ? { t: "production:records.kinds.machine" }
    : kind === "setup"
      ? { t: "production:records.kinds.setup" }
      : { t: "production:records.kinds.labour" };

const PASSED: PdfLabel = { t: "production:records.values.passed" };
const FAILED: PdfLabel = { t: "production:records.values.failed" };
const FINISHED: PdfLabel = { t: "production:records.values.finished" };
const NOT_FINISHED: PdfLabel = { t: "production:records.values.notFinished" };

const moment = (value: string | Date | null): PdfValue =>
  value ? { date: new Date(value), time: true } : "";
const number = (value: string): PdfValue => ({ number: value });
const hours = (seconds: number): PdfValue =>
  number(divideDecimal(String(Math.round(seconds)), "3600", 2));

function answer(step: RecordFacts["steps"][number]): PdfValue {
  if (step.value === true) return { t: "production:records.values.yes" };
  if (step.value === false) return { t: "production:records.values.no" };
  if (step.value !== null) {
    return [String(step.value), step.unit].filter(Boolean).join(" ");
  }
  if (step.file) return { t: "production:records.values.file" };
  return step.at
    ? { t: "production:records.values.done" }
    : { t: "production:records.values.notAnswered" };
}

const result = (passed: boolean | null): PdfValue =>
  passed === null ? "" : passed ? PASSED : FAILED;

export function recordPdfSpec(
  record: Awaited<ReturnType<typeof recordVersion>>,
): PdfSpec {
  const { facts } = record;
  const { order, names } = facts;
  const person = (id: string | null): PdfValue =>
    id ? (names.people[id] ?? { t: "production:records.removedPerson" }) : "";
  const operationName = new Map(facts.operations.map((o) => [o.id, o.name]));
  const at = (id: string | null) => (id ? (operationName.get(id) ?? "") : "");
  const item = (id: string) => {
    const found = names.items[id];
    return found
      ? `${[found.number, found.revision].filter(Boolean).join(" ")} · ${found.name}`
      : "";
  };
  const product = names.items[order.itemId];

  const details: PdfKeyValue[] = [
    {
      label: { t: "production:records.fields.item" },
      value: item(order.itemId),
    },
    {
      label: { t: "production:records.fields.unit" },
      value: product?.unit ?? "",
    },
    {
      label: { t: "production:records.fields.quantity" },
      value: number(order.quantity),
    },
    {
      label: { t: "production:records.fields.completed" },
      value: number(order.completed),
    },
    {
      label: { t: "production:records.fields.scrapped" },
      value: number(order.scrapped),
    },
    {
      label: { t: "production:records.fields.received" },
      value: number(order.received),
    },
    {
      label: { t: "production:records.fields.customer" },
      value: order.customer ?? "",
    },
    {
      label: { t: "production:records.fields.reference" },
      value: order.reference ?? "",
    },
    {
      label: { t: "production:records.fields.startedAt" },
      value: moment(order.startedAt),
    },
    {
      label: { t: "production:records.fields.completedAt" },
      value: moment(order.completedAt),
    },
  ];

  const blocks: PdfBlock[] = [
    { type: "keyValue", rows: details, columns: 2 },
    { type: "heading", text: { t: "production:records.sections.operation" } },
    {
      type: "table",
      columns: [
        { header: { t: "production:records.fields.operation" }, width: 0.24 },
        { header: { t: "production:records.fields.workCenter" }, width: 0.18 },
        { header: { t: "production:records.fields.status" }, width: 0.14 },
        {
          header: { t: "production:records.fields.good" },
          width: 0.1,
          align: "right",
        },
        {
          header: { t: "production:records.fields.scrapped" },
          width: 0.1,
          align: "right",
        },
        { header: { t: "production:records.fields.finishedBy" } },
      ],
      rows: facts.operations.map((operation) => [
        operation.shortReason
          ? `${operation.name}\n${operation.shortReason}`
          : operation.name,
        operation.workCenterId
          ? (names.workCenters[operation.workCenterId] ?? "")
          : "",
        OPERATION_STATUS[operation.status as WorkOrderOperationStatus],
        number(operation.good),
        number(operation.scrapped),
        person(operation.finishedBy),
      ]),
    },
  ];
  const table = (
    heading: PdfLabel,
    columns: Extract<PdfBlock, { type: "table" }>["columns"],
    rows: PdfValue[][],
  ) => {
    if (rows.length === 0) return;
    blocks.push(
      { type: "heading", text: heading },
      { type: "table", columns, rows },
    );
  };

  table(
    { t: "production:records.sections.time" },
    [
      { header: { t: "production:records.fields.operation" }, width: 0.34 },
      { header: { t: "production:records.fields.person" }, width: 0.34 },
      { header: { t: "production:records.fields.kind" }, width: 0.18 },
      {
        header: { t: "production:records.fields.hours" },
        align: "right",
      },
    ],
    facts.operations.flatMap((operation) =>
      operation.time.map((time) => [
        operation.name,
        person(time.userId),
        timeKind(time.kind),
        hours(time.seconds),
      ]),
    ),
  );
  table(
    { t: "production:records.sections.report" },
    [
      { header: { t: "production:records.fields.operation" }, width: 0.2 },
      { header: { t: "production:records.fields.kind" }, width: 0.1 },
      {
        header: { t: "production:records.fields.quantity" },
        width: 0.1,
        align: "right",
      },
      { header: { t: "production:records.fields.reason" }, width: 0.18 },
      { header: { t: "production:records.fields.person" }, width: 0.16 },
      { header: { t: "production:records.fields.when" } },
    ],
    facts.reports.map((report) => [
      at(report.operationId),
      REPORT_KIND[report.kind],
      number(report.quantity),
      [report.reason, report.lot, report.note].filter(Boolean).join("\n"),
      person(report.userId),
      moment(report.at),
    ]),
  );
  table(
    { t: "production:records.sections.step" },
    [
      { header: { t: "production:records.fields.step" }, width: 0.32 },
      { header: { t: "production:records.fields.lot" }, width: 0.13 },
      { header: { t: "production:records.fields.answer" }, width: 0.17 },
      { header: { t: "production:records.fields.result" }, width: 0.1 },
      { header: { t: "production:records.fields.person" } },
    ],
    facts.steps.map((step) => [
      [`${at(step.operationId)} · ${step.label}`, step.note]
        .filter(Boolean)
        .join("\n"),
      step.lot ?? "",
      answer(step),
      result(step.passed),
      person(step.userId),
    ]),
  );
  table(
    { t: "production:records.sections.inspection" },
    [
      { header: { t: "production:records.fields.inspection" }, width: 0.4 },
      { header: { t: "production:records.fields.result" }, width: 0.18 },
      { header: { t: "production:records.fields.person" }, width: 0.2 },
      { header: { t: "production:records.fields.when" } },
    ],
    facts.inspections.map((run) => [
      [at(run.operationId), run.name].filter(Boolean).join(" · "),
      run.outcome === "pass"
        ? PASSED
        : run.outcome === "fail"
          ? FAILED
          : NOT_FINISHED,
      person(run.userId),
      moment(run.at),
    ]),
  );
  table(
    { t: "production:records.sections.instruction" },
    [
      { header: { t: "production:records.fields.instruction" }, width: 0.4 },
      {
        header: { t: "production:records.fields.version" },
        width: 0.1,
        align: "right",
      },
      { header: { t: "production:records.fields.lot" }, width: 0.13 },
      { header: { t: "production:records.fields.status" }, width: 0.14 },
      { header: { t: "production:records.fields.person" } },
    ],
    facts.instructions.map((run) => [
      [`${run.number} · ${run.name}`, run.overrideReason]
        .filter(Boolean)
        .join("\n"),
      String(run.version),
      run.lot ?? "",
      run.finishedAt ? FINISHED : NOT_FINISHED,
      person(run.userId),
    ]),
  );
  table(
    { t: "production:records.sections.material" },
    [
      { header: { t: "production:records.fields.item" }, width: 0.56 },
      { header: { t: "production:records.fields.lot" }, width: 0.2 },
      {
        header: { t: "production:records.fields.quantity" },
        width: 0.14,
        align: "right",
      },
      { header: { t: "production:records.fields.unit" } },
    ],
    facts.materials.map((line) => [
      item(line.itemId),
      line.lot ?? "",
      number(line.quantity),
      names.items[line.itemId]?.unit ?? "",
    ]),
  );
  table(
    { t: "production:records.sections.output" },
    [
      { header: { t: "production:records.fields.document" }, width: 0.3 },
      { header: { t: "production:records.fields.lot" }, width: 0.26 },
      { header: { t: "production:records.fields.expiresOn" }, width: 0.2 },
      {
        header: { t: "production:records.fields.quantity" },
        align: "right",
      },
    ],
    facts.output.map((line) => [
      line.document,
      line.lot ?? "",
      line.expiresOn ?? "",
      number(line.quantity),
    ]),
  );

  // Who checked it, last: the signature block of a paper record.
  const signed = (
    label: PdfLabel,
    name: string | null,
    date: Date | null,
  ): PdfKeyValue[] =>
    date
      ? [
          { label, value: name ?? { t: "production:records.removedPerson" } },
          {
            label: { t: "production:records.fields.when" },
            value: moment(date),
          },
        ]
      : [];
  blocks.push(
    { type: "heading", text: { t: "production:records.checked" } },
    {
      type: "keyValue",
      columns: 2,
      rows: [
        ...signed(
          { t: "production:records.savedBy" },
          record.createdByName,
          record.createdAt,
        ),
        ...signed(
          { t: "production:records.reviewedBy" },
          record.reviewedByName,
          record.reviewedAt,
        ),
        ...signed(
          { t: "production:records.confirmedBy" },
          record.confirmedByName,
          record.confirmedAt,
        ),
      ],
    },
  );
  return {
    title: { t: "production:records.title" },
    subtitle: [order.number, product?.name].filter(Boolean).join(" · "),
    meta: [
      {
        label: { t: "production:records.fields.version" },
        value: String(record.version),
      },
      {
        label: { t: "production:records.fields.status" },
        value: STATUS[record.status],
      },
      ...(record.correctionReason
        ? [
            {
              label: { t: "production:records.correctionReason" } as const,
              value: record.correctionReason,
            },
          ]
        : []),
    ],
    headerQr: order.number,
    blocks,
    fileName: `production-record-${order.number}-v${record.version}`,
  };
}

export async function renderProductionRecordPdf(input: {
  order: WorkOrderRow;
  version: number;
  locale: string;
  paper?: PdfPaper;
}): Promise<RenderedPdf> {
  const [record, workspace] = await Promise.all([
    recordVersion(input.order, input.version),
    workspacePrintInfo(input.order.workspaceId),
  ]);
  const spec = recordPdfSpec(record);
  const bytes = await renderPdf(spec, {
    workspaceId: input.order.workspaceId,
    locale: input.locale,
    workspaceName: workspace.name,
    timeZone: workspace.timeZone,
    paper: input.paper ?? workspace.paper ?? defaultPaper(input.locale),
  });
  return { bytes, fileName: pdfFileName(spec.fileName) };
}
