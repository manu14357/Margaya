import type { RecordPdfDocument, RecordViewer } from "../app-record/registry";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import type { PdfBlock, PdfKeyValue, PdfSpec } from "../pdf/spec";
import { companyText, unitText } from "./estimate-pdf";
import { jobDetail } from "./queries";
import { hoursOf } from "./work";

// The service report: what was wrong, what was done and with what, for the
// customer to keep and sign. No prices: it lies on their desk.

export async function buildReport(
  viewer: RecordViewer,
  jobId: string,
): Promise<PdfSpec> {
  const { workspaceId } = viewer;
  const [job, company] = await Promise.all([
    jobDetail(
      {
        workspaceId,
        hiddenProjectIds: [...viewer.hiddenProjectIds],
        userId: viewer.userId,
        can: () => false,
      },
      jobId,
    ),
    loadCompanyProfile(db, workspaceId),
  ]);
  const facts: PdfKeyValue[] = [
    {
      label: { t: "service:jobs.report.from" },
      value: companyText(company),
    },
    {
      label: { t: "service:jobs.fields.customer" },
      value: [
        job.customer.name,
        job.contact?.name,
        ...(job.address ? [job.address.name, ...job.address.lines] : []),
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
  const fact = (
    label: PdfKeyValue["label"],
    value: PdfKeyValue["value"] | null,
  ) => {
    if (value) facts.push({ label, value });
  };
  fact({ t: "service:jobs.fields.unit" }, job.unit && unitText(job.unit));
  fact({ t: "service:jobs.fields.customerReference" }, job.customerReference);
  fact(
    { t: "service:jobs.fields.startedAt" },
    job.startedAt && { date: job.startedAt },
  );
  fact(
    { t: "service:jobs.fields.completedAt" },
    job.completedAt && { date: job.completedAt },
  );
  fact({ t: "service:jobs.fields.completedBy" }, job.completedBy?.name ?? null);
  const text = (
    label: PdfKeyValue["label"],
    value: string | null,
  ): PdfBlock[] =>
    value
      ? [
          { type: "heading", text: label },
          { type: "text", text: value },
        ]
      : [];
  return {
    title: { t: "service:jobs.report.title" },
    subtitle: `${job.number} · ${job.title}`,
    blocks: [
      { type: "keyValue", rows: facts, columns: 2 },
      ...text({ t: "service:jobs.fields.problem" }, job.problem),
      ...text({ t: "service:jobs.fields.findings" }, job.findings),
      ...text({ t: "service:jobs.fields.resolution" }, job.resolution),
      { type: "heading", text: { t: "service:jobs.report.used" } },
      {
        type: "table",
        columns: [
          { header: { t: "service:jobs.lines.description" }, width: 0.8 },
          {
            header: { t: "service:jobs.lines.quantity" },
            width: 0.2,
            align: "right",
          },
        ],
        rows: [
          ...(job.time.seconds > 0
            ? [
                [
                  { t: "service:jobs.report.hours" } as const,
                  { number: hoursOf(job.time.seconds) },
                ],
              ]
            : []),
          ...job.used.map((line) => [
            line.description,
            [line.quantity, line.item?.unit].filter(Boolean).join(" "),
          ]),
        ],
        empty: { t: "service:jobs.report.nothingUsed" },
      },
      {
        type: "keyValue",
        columns: 2,
        rows: [
          {
            label: { t: "service:jobs.report.signedBy" },
            value: job.signedByName ?? "",
          },
          { label: { t: "service:jobs.report.signature" }, value: "" },
        ],
      },
    ],
    fileName: `${job.number}-report`,
  };
}

export const reportDocument: RecordPdfDocument = {
  key: "report",
  build: buildReport,
};
