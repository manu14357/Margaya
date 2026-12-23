import { registerRecordPdfDocument } from "../app-record/registry";
import { addressLines, loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import type { PdfBlock, PdfKeyValue, PdfLabel, PdfSpec } from "../pdf/spec";
import { returnSlipEmail } from "../service/document-email";
import { SERVICE_RETURN_RECORD_TYPE } from "../service/types";
import { returnDetail } from "./queries";

// The return slip: the customer puts it in the parcel, and whoever opens the
// parcel scans its code. No prices and no internal notes.

const t = (key: string): PdfLabel => ({ t: `service:returns.pdf.${key}` });
const filled = (rows: PdfKeyValue[]) => rows.filter((row) => row.value !== "");

export async function buildReturnSlip(
  viewer: { workspaceId: string },
  returnId: string,
): Promise<PdfSpec> {
  const [found, company] = await Promise.all([
    returnDetail(
      {
        workspaceId: viewer.workspaceId,
        hiddenProjectIds: [],
        // The order's number is the customer's own business; nothing else
        // that needs a right is printed.
        can: (permission) => "sales_order" in permission,
      },
      returnId,
    ),
    loadCompanyProfile(db, viewer.workspaceId),
  ]);
  const draft: PdfBlock[] =
    found.status === "draft"
      ? [{ type: "heading", text: t("draft") }]
      : found.status === "cancelled"
        ? [{ type: "heading", text: t("cancelled") }]
        : [];
  return {
    title: t("title"),
    subtitle: found.number,
    headerQr: found.number,
    meta: filled([
      {
        label: t("date"),
        value: { date: found.authorizedAt ?? found.createdAt },
      },
    ]),
    blocks: [
      ...draft,
      {
        type: "keyValue",
        columns: 2,
        rows: filled([
          {
            label: t("to"),
            value: [
              company.displayName,
              ...addressLines(company),
              company.phone,
              company.email,
            ]
              .filter(Boolean)
              .join("\n"),
          },
          {
            label: t("from"),
            value: [found.customer.name, found.contact?.name]
              .filter(Boolean)
              .join("\n"),
          },
          { label: t("site"), value: found.site?.name ?? "" },
          { label: t("reference"), value: found.reference ?? "" },
          { label: t("order"), value: found.order?.number ?? "" },
        ]),
      },
      {
        type: "table",
        columns: [
          { header: t("line"), width: 0.08 },
          { header: t("what"), width: 0.44 },
          { header: t("quantity"), width: 0.16, align: "right" },
          { header: t("reason") },
        ],
        rows: found.lines.map((line, index) => [
          String(index + 1),
          [line.item?.number, line.description, line.serialNumber]
            .filter(Boolean)
            .join("\n"),
          { number: line.quantity },
          line.reason ?? "",
        ]),
        empty: t("noLines"),
      },
      ...(found.customerNotes
        ? ([
            { type: "heading", text: t("notes") },
            { type: "text", text: found.customerNotes },
          ] satisfies PdfBlock[])
        : []),
      { type: "text", text: t("instructions"), tone: "muted" },
    ],
    fileName: `return-slip-${found.number}`,
  };
}

registerRecordPdfDocument(SERVICE_RETURN_RECORD_TYPE, {
  key: "return-slip",
  build: buildReturnSlip,
  email: returnSlipEmail,
});
