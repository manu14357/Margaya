import { HTTPException } from "hono/http-exception";
import type { RecordPdfDocument, RecordViewer } from "../app-record/registry";
import type { PdfBlock, PdfKeyValue, PdfLabel, PdfSpec } from "../pdf/spec";
import { lotProjectId } from "./project";
import { findLot, LOT_NOT_FOUND, type LotStatus, lotDetail } from "./service";

// The inspection report of one lot: what was inspected, the sample, every
// reading against its limits, and who decided and reviewed it. The layout a
// workspace sets for printing applies by the title key, and signatures on
// the lot print after it (pdf/service.ts).

const STATUS: Record<LotStatus, PdfLabel> = {
  pending: { t: "quality:lots.status.pending" },
  in_progress: { t: "quality:lots.status.in_progress" },
  in_review: { t: "quality:lots.status.in_review" },
  accepted: { t: "quality:lots.status.accepted" },
  rejected: { t: "quality:lots.status.rejected" },
  cancelled: { t: "quality:lots.status.cancelled" },
};
const SOURCE: Record<string, PdfLabel> = {
  receipt: { t: "quality:lots.source.receipt" },
  operation: { t: "quality:lots.source.operation" },
  final: { t: "quality:lots.source.final" },
  manual: { t: "quality:lots.source.manual" },
};
const SEVERITY: Record<string, PdfLabel> = {
  normal: { t: "quality:lots.severity.normal" },
  tightened: { t: "quality:lots.severity.tightened" },
  reduced: { t: "quality:lots.severity.reduced" },
};
const RESULT = {
  pass: { t: "quality:lots.report.pass" },
  fail: { t: "quality:lots.report.fail" },
} as const;

const date = (value: Date | null) => (value ? { date: value, time: true } : "");
const limits = (
  low: number | null,
  high: number | null,
  unit: string | null,
) => {
  if (low === null && high === null) return "";
  const range = `${low ?? "…"} – ${high ?? "…"}`;
  return unit ? `${range} ${unit}` : range;
};

export async function buildInspectionReport(
  viewer: RecordViewer,
  lotId: string,
): Promise<PdfSpec> {
  const lot = await findLot(lotId);
  // The route checked the record; this keeps a direct caller in bounds too.
  const projectId = lot ? await lotProjectId(lot.id) : null;
  if (
    !lot ||
    lot.workspaceId !== viewer.workspaceId ||
    (projectId && viewer.hiddenProjectIds.has(projectId))
  ) {
    throw new HTTPException(404, { message: LOT_NOT_FOUND });
  }
  const detail = await lotDetail(lot, viewer.userId);
  const subject =
    detail.item?.number && detail.item.name
      ? `${detail.item.number} · ${detail.item.name}`
      : "";
  const details: PdfKeyValue[] = [
    {
      label: { t: "quality:lots.fields.source" },
      value: SOURCE[lot.source] ?? "",
    },
    {
      label: { t: "quality:lots.fields.plan" },
      value: detail.plan
        ? `${detail.plan.number} · ${detail.plan.name} (${detail.plan.revision})`
        : "",
    },
    { label: { t: "quality:lots.fields.item" }, value: subject },
    {
      label: { t: "quality:lots.fields.supplier" },
      value: detail.supplier ? detail.supplier.name : "",
    },
    {
      label: { t: "quality:lots.fields.origin" },
      value: [
        detail.document?.number,
        detail.workOrder?.number,
        detail.operation?.name,
        detail.reference,
      ]
        .filter(Boolean)
        .join(" · "),
    },
    {
      label: { t: "quality:lots.fields.lotSize" },
      value: { number: lot.lotSize },
    },
    {
      label: { t: "quality:lots.fields.sample" },
      value: `${lot.sampleSize}${lot.codeLetter ? ` (${lot.codeLetter})` : ""}`,
    },
    {
      label: { t: "quality:lots.fields.acceptReject" },
      value: `${lot.acceptNumber} / ${lot.rejectNumber}`,
    },
    {
      label: { t: "quality:lots.fields.severity" },
      value: SEVERITY[lot.severity] ?? "",
    },
    {
      label: { t: "quality:lots.fields.decidedBy" },
      value: detail.decidedBy?.name ?? "",
    },
    {
      label: { t: "quality:lots.fields.decidedAt" },
      value: date(lot.decidedAt),
    },
  ];
  if (lot.reviewRequired) {
    details.push(
      {
        label: { t: "quality:lots.fields.reviewedBy" },
        value: detail.reviewedBy?.name ?? "",
      },
      {
        label: { t: "quality:lots.fields.reviewedAt" },
        value: date(lot.reviewedAt),
      },
    );
  }
  const blocks: PdfBlock[] = [{ type: "keyValue", rows: details, columns: 2 }];
  const tally = new Map(detail.verdict.tallies.map((row) => [row.id, row]));
  blocks.push(
    { type: "heading", text: { t: "quality:lots.report.characteristics" } },
    {
      type: "table",
      columns: [
        { header: { t: "quality:plans.fields.characteristic" }, width: 0.3 },
        { header: { t: "quality:plans.fields.limits" }, width: 0.22 },
        {
          header: { t: "quality:lots.report.samples" },
          width: 0.14,
          align: "right",
        },
        {
          header: { t: "quality:lots.report.failed" },
          width: 0.14,
          align: "right",
        },
        { header: { t: "quality:lots.report.outcome" } },
      ],
      rows: detail.characteristics.map((row) => {
        const counts = tally.get(row.id);
        const rejected = detail.verdict.rejectedBy.includes(row.id);
        return [
          row.critical ? `${row.name} ⚠` : row.name,
          row.kind === "number"
            ? limits(row.lowerLimit, row.upperLimit, row.unit)
            : row.kind === "choice"
              ? row.acceptedChoices.join(", ")
              : "",
          `${counts?.recorded ?? 0} / ${row.samples}`,
          String(counts?.failed ?? 0),
          rejected
            ? RESULT.fail
            : counts && counts.recorded >= row.samples
              ? RESULT.pass
              : "",
        ];
      }),
      empty: { t: "quality:lots.report.noCharacteristics" },
    },
  );
  const names = new Map(
    detail.characteristics.map((row) => [row.id, row.name]),
  );
  blocks.push(
    { type: "heading", text: { t: "quality:lots.report.readings" } },
    {
      type: "table",
      columns: [
        { header: { t: "quality:plans.fields.characteristic" }, width: 0.28 },
        {
          header: { t: "quality:lots.report.sampleNo" },
          width: 0.1,
          align: "right",
        },
        { header: { t: "quality:lots.report.value" }, width: 0.16 },
        { header: { t: "quality:lots.report.outcome" }, width: 0.12 },
        { header: { t: "quality:lots.report.gauge" }, width: 0.16 },
        { header: { t: "quality:lots.report.recordedBy" } },
      ],
      rows: detail.measurements.map((row) => [
        names.get(row.characteristicId) ?? "",
        String(row.sampleIndex),
        row.numberValue !== null
          ? String(row.numberValue)
          : (row.choiceValue ?? ""),
        row.result ? RESULT[row.result] : "",
        row.gauge ? row.gauge.number : "",
        row.recordedBy?.name ?? "",
      ]),
      empty: { t: "quality:lots.report.noReadings" },
    },
  );
  if (lot.decisionNote) {
    blocks.push(
      { type: "heading", text: { t: "quality:lots.fields.decisionNote" } },
      { type: "text", text: lot.decisionNote },
    );
  }
  if (lot.reviewNote) {
    blocks.push(
      { type: "heading", text: { t: "quality:lots.fields.reviewNote" } },
      { type: "text", text: lot.reviewNote },
    );
  }
  return {
    title: { t: "quality:lots.report.title" },
    subtitle: subject ? `${lot.number} · ${subject}` : lot.number,
    meta: [
      { label: { t: "quality:lots.fields.status" }, value: STATUS[lot.status] },
    ],
    headerQr: lot.number,
    blocks,
    fileName: `inspection-${lot.number}`,
  };
}

export const inspectionReportDocument: RecordPdfDocument = {
  key: "report",
  build: buildInspectionReport,
};
