import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type RecordViewer,
  registerRecordPdfDocument,
} from "../app-record/registry";
import db from "../database";
import { gaugeTable, registerItemTable } from "../database/schema";
import type { PdfBlock, PdfKeyValue, PdfLabel, PdfSpec } from "../pdf/spec";
import { studiesForPdf } from "./gauge-studies";
import { gaugeDetail } from "./gauges";
import { RECORD_TYPE } from "./platform";
import type { GaugeStatus } from "./types";

// The calibration summary of one gauge: what it is, where it stands and
// every calibration recorded, with readings as found and as left, for an
// auditor or a customer. Record data prints as it is; words are keys.

const STATUS: Record<GaugeStatus, PdfLabel> = {
  pending: { t: "quality:gaugeStatus.pending" },
  in_calibration: { t: "quality:gaugeStatus.in_calibration" },
  due_soon: { t: "quality:gaugeStatus.due_soon" },
  overdue: { t: "quality:gaugeStatus.overdue" },
  failed: { t: "quality:gaugeStatus.failed" },
};

const ROLE: Record<"working" | "master", PdfLabel> = {
  working: { t: "quality:gaugeRole.working" },
  master: { t: "quality:gaugeRole.master" },
};
const RESULT: Record<"pass" | "fail", PdfLabel> = {
  pass: { t: "quality:calibrationResult.pass" },
  fail: { t: "quality:calibrationResult.fail" },
};

const METHOD: Record<"average_range" | "anova", PdfLabel> = {
  average_range: { t: "quality:msa.method.average_range" },
  anova: { t: "quality:msa.method.anova" },
};
const VERDICT: Record<"acceptable" | "marginal" | "unacceptable", PdfLabel> = {
  acceptable: { t: "quality:msa.verdict.acceptable" },
  marginal: { t: "quality:msa.verdict.marginal" },
  unacceptable: { t: "quality:msa.verdict.unacceptable" },
};

type Reading = {
  label: string;
  nominal: number | null;
  reading: number | null;
  unit: string | null;
};

const number = (value: number | null | undefined) =>
  value === null || value === undefined ? "" : { number: String(value) };

/** One line per point: "label: nominal → as found / as left unit". */
export function readingRows(
  asFound: readonly Reading[] | null,
  asLeft: readonly Reading[] | null,
): string[][] {
  const found = asFound ?? [];
  const left = asLeft ?? [];
  const count = Math.max(found.length, left.length);
  const text = (value: number | null | undefined) =>
    value === null || value === undefined ? "" : String(value);
  return Array.from({ length: count }, (_, index) => {
    const a = found[index];
    const b = left[index];
    return [
      a?.label || b?.label || String(index + 1),
      text(a?.nominal ?? b?.nominal),
      text(a?.reading),
      text(b?.reading),
      a?.unit || b?.unit || "",
    ];
  });
}

export async function buildCalibrationSummary(
  viewer: RecordViewer,
  registerItemId: string,
): Promise<PdfSpec> {
  const [item] = await db
    .select({ row: registerItemTable })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .where(
      and(
        eq(gaugeTable.registerItemId, registerItemId),
        eq(gaugeTable.workspaceId, viewer.workspaceId),
      ),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: "Gauge not found" });
  const gauge = await gaugeDetail(item.row, [...viewer.hiddenProjectIds]);

  const details: PdfKeyValue[] = [
    { label: { t: "quality:gauge.status" }, value: STATUS[gauge.status] },
    {
      label: { t: "quality:gauge.role" },
      value: ROLE[gauge.gaugeRole],
    },
    { label: { t: "quality:gauge.asset" }, value: gauge.code ?? "" },
    {
      label: { t: "quality:gauge.location" },
      value: gauge.location?.name ?? "",
    },
    {
      label: { t: "quality:gauge.intervalShort" },
      value: gauge.calibrationIntervalDays
        ? {
            t: "quality:gaugePdf.intervalDays",
            values: { count: gauge.calibrationIntervalDays },
          }
        : "",
    },
    {
      label: { t: "quality:gauge.lastCalibratedLabel" },
      value: gauge.lastCalibratedAt ? { date: gauge.lastCalibratedAt } : "",
    },
    {
      label: { t: "quality:gauge.nextDue" },
      value: gauge.nextCalibrationDue
        ? { date: new Date(`${gauge.nextCalibrationDue}T00:00:00Z`) }
        : { t: "quality:gauges.noDueDate" },
    },
    {
      label: { t: "quality:gauge.ownerLabel" },
      value: gauge.owner?.name ?? "",
    },
  ];

  const blocks: PdfBlock[] = [
    { type: "keyValue", rows: details, columns: 2 },
    { type: "heading", text: { t: "quality:gauge.records" } },
    {
      type: "table",
      columns: [
        { header: { t: "quality:calibration.when" }, width: 0.18 },
        { header: { t: "quality:calibration.result" }, width: 0.1 },
        { header: { t: "quality:calibration.standard" }, width: 0.24 },
        { header: { t: "quality:gaugePdf.performedBy" }, width: 0.2 },
        { header: { t: "quality:gaugePdf.conditions" } },
      ],
      rows: gauge.records.map((record) => [
        { date: record.calibratedAt },
        RESULT[record.result],
        record.standardUsed ?? "",
        record.performedBy?.name ?? record.performedByText ?? "",
        [
          record.temperature === null ? null : `${record.temperature} °C`,
          record.humidity === null ? null : `${record.humidity} %`,
        ]
          .filter(Boolean)
          .join(" · "),
      ]),
      empty: { t: "quality:gauge.noRecords" },
    },
  ];

  // Gauge R&R studies, newest first, once they have results.
  const studies = (await studiesForPdf(registerItemId)).filter(
    (study) => study.results,
  );
  if (studies.length > 0) {
    blocks.push(
      { type: "heading", text: { t: "quality:msa.title" } },
      {
        type: "table",
        columns: [
          { header: { t: "quality:msa.studiedOn" }, width: 0.14 },
          { header: { t: "quality:msa.name" }, width: 0.26 },
          { header: { t: "quality:msa.methodLabel" }, width: 0.16 },
          { header: { t: "quality:msa.size" }, width: 0.12 },
          { header: { t: "quality:msa.grr" }, width: 0.1, align: "right" },
          { header: { t: "quality:msa.ndc" }, width: 0.08, align: "right" },
          { header: { t: "quality:msa.verdictLabel" } },
        ],
        rows: studies.map((study) => {
          const results = study.results;
          return [
            { date: new Date(`${study.studiedOn}T00:00:00Z`) },
            study.name,
            METHOD[study.method],
            `${study.operators.length} × ${study.partCount} × ${study.trialCount}`,
            results?.grrPercent === null || results?.grrPercent === undefined
              ? ""
              : `${results.grrPercent.toFixed(1)} %`,
            results?.ndc === null || results?.ndc === undefined
              ? ""
              : { number: String(results.ndc) },
            results?.verdict ? VERDICT[results.verdict] : "",
          ];
        }),
      },
    );
  }

  // Each calibration with readings gets its points, newest first.
  for (const record of gauge.records) {
    const rows = readingRows(
      record.asFound as Reading[] | null,
      record.asLeft as Reading[] | null,
    );
    if (rows.length === 0 && !record.note) continue;
    const facts: PdfKeyValue[] = [
      {
        label: { t: "quality:calibration.when" },
        value: { date: record.calibratedAt },
      },
    ];
    if (record.note) {
      facts.push({
        label: { t: "quality:calibration.note" },
        value: record.note,
      });
    }
    blocks.push({ type: "keyValue", rows: facts });
    if (rows.length > 0) {
      blocks.push({
        type: "table",
        columns: [
          { header: { t: "quality:calibration.point" }, width: 0.3 },
          {
            header: { t: "quality:calibration.nominal" },
            width: 0.17,
            align: "right",
          },
          {
            header: { t: "quality:calibration.asFound" },
            width: 0.17,
            align: "right",
          },
          {
            header: { t: "quality:calibration.asLeft" },
            width: 0.17,
            align: "right",
          },
          { header: { t: "quality:calibration.unit" } },
        ],
        rows: rows.map(([label, nominal, found, left, unit]) => [
          label ?? "",
          number(nominal ? Number(nominal) : null),
          number(found ? Number(found) : null),
          number(left ? Number(left) : null),
          unit ?? "",
        ]),
      });
    }
  }

  return {
    title: { t: "quality:gaugePdf.title" },
    subtitle: `${gauge.number} · ${gauge.name}`,
    meta: [
      { label: { t: "quality:gauge.status" }, value: STATUS[gauge.status] },
    ],
    headerQr: gauge.number,
    blocks,
    fileName: `calibration-${gauge.number}`,
  };
}

registerRecordPdfDocument(RECORD_TYPE.gauge, {
  key: "calibration",
  build: buildCalibrationSummary,
});
