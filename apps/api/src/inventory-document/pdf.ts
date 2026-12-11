import { compareDecimal } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import {
  type RecordViewer,
  registerRecordPdfDocument,
} from "../app-record/registry";
import { addressLines, loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import { stockItemLabel } from "../inventory/catalog";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import type { PdfBlock, PdfKeyValue, PdfLabel, PdfSpec } from "../pdf/spec";
import { getDocument } from "./queries";

// Two papers: the packing slip that goes with a shipment (or a transfer to
// another site) and the receipt that stays with arrived goods. Quantities
// only; Inventory knows no prices.

type Document = Awaited<ReturnType<typeof getDocument>>;
type Line = Document["lines"][number];

const t = (key: string): PdfLabel => ({ t: `inventory:documents.pdf.${key}` });

const load = (viewer: RecordViewer, documentId: string) =>
  getDocument(viewer.workspaceId, documentId, {
    rights: { move: false, adjust: false },
    hiddenProjectIds: [...viewer.hiddenProjectIds],
  });

const counted = (line: Line) => line.correctedQuantity ?? line.quantity;

/** Lines that still count: one corrected to zero is not on the paper. */
const printed = (document: Document) =>
  document.lines.filter((line) => compareDecimal(counted(line), "0") > 0);

const nameOf = (line: Line) =>
  line.item
    ? `${stockItemLabel(line.item)}\n${line.item.name}${line.note ? `\n${line.note}` : ""}`
    : [line.description, line.note].filter(Boolean).join("\n");

const day = (value: string | null) =>
  value ? { date: new Date(`${value}T12:00:00Z`) } : "";

const voided = (document: Document): PdfBlock[] =>
  document.status === "voided"
    ? [{ type: "heading", text: t("voided") }]
    : document.status === "draft" || document.status === "in_approval"
      ? [{ type: "heading", text: t("draft") }]
      : [];

async function sender(workspaceId: string): Promise<PdfKeyValue[]> {
  const company = await loadCompanyProfile(db, workspaceId);
  return [
    {
      label: t("from"),
      value: [
        company.displayName,
        ...addressLines(company),
        company.phone,
        company.email,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}

const filled = (rows: PdfKeyValue[]) => rows.filter((row) => row.value !== "");

export async function buildPackingSlip(
  viewer: RecordViewer,
  documentId: string,
): Promise<PdfSpec> {
  const document = await load(viewer, documentId);
  if (
    document.kind !== "shipment" &&
    !(document.kind === "transfer" && document.toSite)
  ) {
    throw new HTTPException(404, {
      message: "Only shipments and transfers between sites have a packing slip",
    });
  }
  const lines = printed(document);
  return {
    title: t("packingSlip"),
    subtitle: document.number,
    headerQr: document.number,
    meta: filled([{ label: t("date"), value: day(document.postingDate) }]),
    blocks: [
      ...voided(document),
      {
        type: "keyValue",
        columns: 2,
        rows: filled([
          ...(await sender(viewer.workspaceId)),
          {
            label: t("to"),
            value: document.toSite?.name ?? document.partnerName ?? "",
          },
          { label: t("shippedFrom"), value: document.site?.name ?? "" },
          { label: t("reference"), value: document.reference ?? "" },
          { label: t("order"), value: document.source?.number ?? "" },
          { label: t("carrier"), value: document.carrier ?? "" },
          { label: t("tracking"), value: document.trackingNumber ?? "" },
        ]),
      },
      {
        type: "table",
        columns: [
          { header: t("line"), width: 0.08 },
          { header: t("item"), width: 0.6 },
          { header: t("quantity"), width: 0.2, align: "right" },
          { header: t("unit") },
        ],
        rows: lines.map((line, index) => [
          String(index + 1),
          nameOf(line),
          { number: counted(line) },
          line.item?.unit ?? "",
        ]),
        empty: t("noLines"),
      },
      ...(document.notes
        ? ([
            { type: "heading", text: t("notes") },
            { type: "text", text: document.notes },
          ] satisfies PdfBlock[])
        : []),
      { type: "spacer", size: 24 },
      {
        type: "keyValue",
        columns: 2,
        rows: [
          { label: t("packedBy"), value: document.shippedBy?.name ?? "" },
          { label: t("receivedBy"), value: "______________________" },
        ],
      },
    ],
    fileName: `packing-slip-${document.number}`,
  };
}

const INSPECTION: Record<"pending" | "passed" | "failed", PdfLabel> = {
  pending: t("inspection.pending"),
  passed: t("inspection.passed"),
  failed: t("inspection.failed"),
};

export async function buildReceipt(
  viewer: RecordViewer,
  documentId: string,
): Promise<PdfSpec> {
  const document = await load(viewer, documentId);
  if (document.kind !== "receipt") {
    throw new HTTPException(404, { message: "Only receipts have this PDF" });
  }
  const lines = printed(document);
  const inspected = lines.some((line) => line.inspection);
  return {
    title: t("receipt"),
    subtitle: document.number,
    headerQr: document.number,
    meta: filled([{ label: t("date"), value: day(document.postingDate) }]),
    blocks: [
      ...voided(document),
      {
        type: "keyValue",
        columns: 2,
        rows: filled([
          { label: t("from"), value: document.partnerName ?? "" },
          { label: t("receivedAt"), value: document.site?.name ?? "" },
          { label: t("reference"), value: document.reference ?? "" },
          { label: t("order"), value: document.source?.number ?? "" },
          { label: t("receivedBy"), value: document.postedBy?.name ?? "" },
        ]),
      },
      {
        type: "table",
        columns: [
          { header: t("line"), width: 0.08 },
          { header: t("item"), width: inspected ? 0.4 : 0.5 },
          { header: t("quantity"), width: 0.16, align: "right" },
          { header: t("unit"), width: 0.1 },
          { header: t("location") },
          ...(inspected ? [{ header: t("inspection.title") }] : []),
        ],
        rows: lines.map((line, index) => [
          String(index + 1),
          nameOf(line),
          { number: counted(line) },
          line.item?.unit ?? "",
          line.toBin?.code ?? "",
          ...(inspected
            ? [line.inspection ? INSPECTION[line.inspection.state] : ""]
            : []),
        ]),
        empty: t("noLines"),
      },
      ...(document.notes
        ? ([
            { type: "heading", text: t("notes") },
            { type: "text", text: document.notes },
          ] satisfies PdfBlock[])
        : []),
    ],
    fileName: `receipt-${document.number}`,
  };
}

registerRecordPdfDocument(STOCK_DOCUMENT_RECORD_TYPE, {
  key: "packing-slip",
  build: buildPackingSlip,
});
registerRecordPdfDocument(STOCK_DOCUMENT_RECORD_TYPE, {
  key: "receipt",
  build: buildReceipt,
});
