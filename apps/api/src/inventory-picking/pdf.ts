import { compareDecimal } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import {
  type RecordViewer,
  registerRecordPdfDocument,
} from "../app-record/registry";
import { stockItemLabel } from "../inventory/catalog";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import { getDocument } from "../inventory-document/queries";
import type { PdfLabel, PdfSpec } from "../pdf/spec";
import { PICKING_PURPOSE } from "./service";

// The paper a picker carries: lines in the order of the places they are
// taken from, a box to tick, and where everything goes. Quantities only.

const t = (key: string): PdfLabel => ({ t: `inventory:picking.pdf.${key}` });

const STATE: Record<"to_pick" | "picked" | "short" | "no_stock", PdfLabel> = {
  to_pick: { t: "inventory:picking.state.to_pick" },
  picked: { t: "inventory:picking.state.picked" },
  short: { t: "inventory:picking.state.short" },
  no_stock: { t: "inventory:picking.state.no_stock" },
};

export async function buildPickingList(
  viewer: RecordViewer,
  documentId: string,
): Promise<PdfSpec> {
  const document = await getDocument(viewer.workspaceId, documentId, {
    rights: { move: false, adjust: false },
    hiddenProjectIds: [...viewer.hiddenProjectIds],
  });
  if (document.purpose !== PICKING_PURPOSE || !document.picking) {
    throw new HTTPException(404, {
      message: "Only picking lists have this PDF",
    });
  }
  const lines = document.lines
    .filter(
      (line) =>
        compareDecimal(line.correctedQuantity ?? line.quantity, "0") > 0,
    )
    .sort((a, b) =>
      (a.fromBin?.code ?? "").localeCompare(b.fromBin?.code ?? "", "en", {
        numeric: true,
      }),
    );
  const { picking } = document;
  const lotsOf = (line: (typeof lines)[number]) =>
    line.lots
      .map((lot) =>
        line.item?.tracking === "serial"
          ? lot.number
          : `${lot.number}: ${lot.quantity}`,
      )
      .join(", ");
  return {
    title: t("title"),
    subtitle: document.number,
    headerQr: document.number,
    meta: [
      {
        label: t("created"),
        value: { date: new Date(document.createdAt) },
      },
    ],
    blocks: [
      ...(document.status === "voided"
        ? [{ type: "heading" as const, text: t("voided") }]
        : []),
      {
        type: "keyValue",
        columns: 2,
        rows: [
          { label: t("site"), value: document.site?.name ?? "" },
          { label: t("workOrder"), value: picking.workOrder?.number ?? "" },
          {
            label: t("task"),
            value: document.task
              ? `${document.task.key} ${document.task.title}`
              : "",
          },
          { label: t("picker"), value: picking.assignee?.name ?? "" },
        ].filter((row) => row.value !== ""),
      },
      {
        type: "table",
        columns: [
          { header: t("done"), width: 0.07 },
          { header: t("from"), width: 0.15 },
          { header: t("item"), width: 0.4 },
          { header: t("quantity"), width: 0.13, align: "right" },
          { header: t("unit"), width: 0.08 },
          { header: t("to") },
        ],
        rows: lines.map((line) => [
          line.pickState && line.pickState !== "to_pick"
            ? STATE[line.pickState]
            : "",
          line.fromBin?.code ?? "",
          [
            line.item ? stockItemLabel(line.item) : line.description,
            line.item?.name,
            lotsOf(line),
            line.note,
          ]
            .filter(Boolean)
            .join("\n"),
          { number: line.correctedQuantity ?? line.quantity },
          line.item?.unit ?? "",
          line.toBin?.code ?? "",
        ]),
        empty: t("noLines"),
      },
      ...(document.notes
        ? [
            { type: "heading" as const, text: t("notes") },
            { type: "text" as const, text: document.notes },
          ]
        : []),
      { type: "spacer", size: 24 },
      {
        type: "keyValue",
        columns: 2,
        rows: [
          { label: t("pickedBy"), value: "______________________" },
          { label: t("checkedBy"), value: "______________________" },
        ],
      },
    ],
    fileName: `picking-list-${document.number}`,
  };
}

registerRecordPdfDocument(STOCK_DOCUMENT_RECORD_TYPE, {
  key: "picking-list",
  build: buildPickingList,
});
