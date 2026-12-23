import { registerRecordPdfDocument } from "../../app-record/registry";
import { buildBomReport, buildItemSheet } from "./item";

// The PDF documents this module provides. Other modules register their own
// from their own code (registerRecordPdfDocument, or `pdfDocuments` in their
// registerAppRecordType call).

registerRecordPdfDocument("item", { key: "sheet", build: buildItemSheet });
registerRecordPdfDocument("item", {
  key: "bom",
  permission: { item_method: ["read"] },
  build: buildBomReport,
});
