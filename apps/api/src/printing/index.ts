import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { defaultPaper, isRasterImage, renderPdf } from "../pdf/render";
import { workspacePrintInfo } from "../pdf/service";
import type { PdfSpec } from "../pdf/spec";
import { PDF_ACCENTS, PDF_FONTS, withPdfTemplate } from "../pdf/template";
import { requestLocale } from "../project-template/create";
import { decodeAvatarUpload } from "../user/avatar";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { listItemGtins, saveItemGtins } from "./gtins";
import { printJobFilter } from "./job-visibility";
import { labelSource, loadLabelData } from "./label-data";
import { LABEL_FIELDS, LABEL_SAMPLES } from "./label-fields";
import {
  renderLabelPdf,
  renderLabelsPdf,
  renderLabelZpl,
} from "./label-render";
import {
  cleanSettings,
  DEFAULT_DOCUMENT,
  loadPdfLogo,
  loadPdfTemplates,
  PDF_DOCUMENTS,
  pdfDocument,
  previewDocument,
  resetPdfTemplate,
  savePdfLogo,
  savePdfTemplate,
  toLayout,
} from "./pdf-templates";
import {
  itemGtinsSchema,
  labelTemplateListSchema,
  labelTemplateSchema,
  okSchema,
  pdfPreviewSchema,
  pdfTemplateListSchema,
  printerListSchema,
  printerSchema,
  printingSettingsSchema,
  printJobListSchema,
  printJobSchema,
  printOptionsSchema,
} from "./response";
import {
  createLabelTemplateBody,
  itemGtinParam,
  itemGtinsBody,
  jobParam,
  labelFileQuery,
  labelKindParam,
  labelParam,
  labelPreviewBody,
  labelsFileBody,
  labelTemplateParam,
  logoBody,
  logoSlotQuery,
  MAX_LABELS,
  pdfDocumentParam,
  pdfPreviewBody,
  pdfTemplateSettingsSchema,
  printBody,
  printerBody,
  printerParam,
  printManyBody,
  printOptionsQuery,
  settingsBody,
  updateLabelTemplateBody,
  workspaceParam,
} from "./schema";
import {
  createLabelTemplate,
  createPrinter,
  deleteLabelTemplate,
  deletePrinter,
  isHostAllowed,
  type LabelTemplateRow,
  labelDesignFor,
  listLabelTemplates,
  listPrinters,
  listPrintJobs,
  loadAllowedHosts,
  loadLabelTemplate,
  loadPrinter,
  loadPrintJob,
  type PrintJobRow,
  printsKind,
  queuePrint,
  retryPrintJob,
  routePrinter,
  saveAllowedHosts,
  updateLabelTemplate,
  updatePrinter,
} from "./service";
import "./label-sources";
import "./subscribers";
import "./auto-print";

// Documents and printing (tag "Printing"), mounted at /printing: PDF
// layouts, label designs, network label printers with their allow-list,
// and the print queue. Reading needs printing:read (everyone but guests by
// default); changing printers, designs, layouts and the allow-list needs
// printing:manage. Printing a label also needs the record's own read right,
// and its app on.

export { registerLabelSource } from "./label-data";

const TAGS = ["Printing"];
const read = requireWorkspacePermission({ printing: ["read"] });
const manage = requireWorkspacePermission({ printing: ["manage"] });
const ws = workspaceAccess.fromParam();
const json = <T>(schema: T) => ({
  body: {
    required: true,
    content: { "application/json": { schema } },
  },
});
const noRead = errorResponse("No workspace access, or missing printing:read");
const noManage = errorResponse(
  "No workspace access, or missing printing:manage",
);

const LABEL_APPS = {
  item: "items",
  lot: "lots",
  serial: "lots",
  bin: "inventory",
  handling_unit: "inventory",
  shipping: "inventory",
  work_order: "production",
  operation: "production",
  asset: null,
  gauge: "quality",
  tool: "maintenance",
} as const;

function refusal(status: 404 | 409, code: string, message: string) {
  return new HTTPException(status, {
    res: new Response(JSON.stringify({ code, message }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  });
}

const templateOut = (row: LabelTemplateRow) => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  widthMm: row.widthMm,
  heightMm: row.heightMm,
  elements: row.elements,
  isDefault: row.isDefault,
  updatedAt: row.updatedAt,
});

const jobOut = (row: PrintJobRow) => ({
  id: row.id,
  printerId: row.printerId,
  printerName: row.printerName,
  labelKind: row.labelKind,
  recordId: row.recordId,
  recordLabel: row.recordLabel,
  copies: row.copies,
  status: row.status,
  attempts: row.attempts,
  error: row.error,
  createdBy: row.createdBy,
  automatic: row.autoKey !== null,
  createdAt: row.createdAt,
  finishedAt: row.finishedAt,
});

async function printerOut(workspaceId: string, printerId: string) {
  const found = (await listPrinters(workspaceId)).find(
    (printer) => printer.id === printerId,
  );
  if (!found) throw refusal(404, "NOT_FOUND", "Unknown printer.");
  return found;
}

const mayManage = (c: Context) =>
  hasWorkspacePermission(c, { printing: ["manage"] });

/** A plain sample for documents with no record to draw yet. */
function sampleSpec(titleKey: string): PdfSpec {
  return {
    title: { t: titleKey as `${string}:${string}` },
    subtitle: "SAMPLE-0001",
    meta: [
      { label: { t: "pdf:sample.date" }, value: { date: new Date() } },
      { label: { t: "pdf:sample.reference" }, value: "REF-0042" },
    ],
    blocks: [
      { type: "heading", text: { t: "pdf:sample.section" } },
      { type: "text", text: { t: "pdf:sample.text" } },
      {
        type: "table",
        columns: [
          { header: { t: "pdf:sample.item" } },
          { header: { t: "pdf:sample.quantity" }, align: "right", width: 0.2 },
        ],
        rows: [
          ["P-1001 · Bracket", { number: "4" }],
          ["P-1002 · Plate", { number: "12" }],
        ],
      },
    ],
    fileName: "sample",
  };
}

// --- Settings: the allow-list -------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getPrintingSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Allowed printer hosts",
  description:
    "The hosts network printers may be reached at. Empty: no network printing, labels download as PDF. Needs printing:manage, because it names machines on your network.",
  middleware: [ws, manage] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The allow-list", printingSettingsSchema),
    403: noManage,
  },
});

const putSettingsRoute = createRoute({
  method: "put",
  operationId: "updatePrintingSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Set the allowed printer hosts",
  description:
    "Replaces the allow-list. Each entry is a host name or address (port 9100) or host:port. Loopback, link-local, metadata and multicast addresses are refused, and so is any port other than 9100 to 9109, unless the server's operator set other hosts and ports with MARGAYA_PRINTER_ALLOWED_HOSTS. Printers whose host leaves the list stop printing until it is added back. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: workspaceParam, ...json(settingsBody) },
  responses: {
    200: jsonResponse("The allow-list", printingSettingsSchema),
    403: noManage,
    422: errorResponse(
      "Not a host (code INVALID_HOST), an address or port this server doesn't print to (HOST_REFUSED, PORT_REFUSED), or more than 50",
    ),
  },
});

// --- Printers -------------------------------------------------------------------

const listPrintersRoute = createRoute({
  method: "get",
  operationId: "listPrinters",
  path: "/workspace/{workspaceId}/printers",
  tags: TAGS,
  summary: "List printers",
  description:
    "Network label printers with their site, work center and the label kinds they print by default. Needs printing:read; their host and port are null without printing:manage.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The printers", printerListSchema),
    403: noRead,
  },
});

const createPrinterRoute = createRoute({
  method: "post",
  operationId: "createPrinter",
  path: "/workspace/{workspaceId}/printers",
  tags: TAGS,
  summary: "Add a printer",
  description:
    "Adds a ZPL label printer reached over raw TCP. Its host and port must be on the allow-list. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: workspaceParam, ...json(printerBody) },
  responses: {
    200: jsonResponse("The printer", printerSchema),
    403: noManage,
    422: errorResponse(
      "Host not allowed (code HOST_NOT_ALLOWED), not a host, or an unknown site or work center",
    ),
  },
});

const updatePrinterRoute = createRoute({
  method: "put",
  operationId: "updatePrinter",
  path: "/workspace/{workspaceId}/printers/{printerId}",
  tags: TAGS,
  summary: "Change a printer",
  description: "Replaces the printer's settings. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: printerParam, ...json(printerBody) },
  responses: {
    200: jsonResponse("The printer", printerSchema),
    403: noManage,
    404: errorResponse("Unknown printer"),
    422: errorResponse("Host not allowed, or an unknown site or work center"),
  },
});

const deletePrinterRoute = createRoute({
  method: "delete",
  operationId: "deletePrinter",
  path: "/workspace/{workspaceId}/printers/{printerId}",
  tags: TAGS,
  summary: "Remove a printer",
  description:
    "Removes the printer. Its past print jobs stay listed. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: printerParam },
  responses: {
    200: jsonResponse("Removed", okSchema),
    403: noManage,
    404: errorResponse("Unknown printer"),
  },
});

const testPrinterRoute = createRoute({
  method: "post",
  operationId: "testPrinter",
  path: "/workspace/{workspaceId}/printers/{printerId}/test",
  tags: TAGS,
  summary: "Print a test label",
  description:
    "Sends a small test label to the printer and lists it in the print queue. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: printerParam },
  responses: {
    200: jsonResponse("The print job", printJobSchema),
    403: noManage,
    404: errorResponse("Unknown printer"),
  },
});

// --- Label designs ---------------------------------------------------------------

const listTemplatesRoute = createRoute({
  method: "get",
  operationId: "listLabelTemplates",
  path: "/workspace/{workspaceId}/label-templates",
  tags: TAGS,
  summary: "List label designs",
  description:
    "Every label design, and per kind (item, lot, serial, bin, handling unit, shipping) the fields it can print and sample values. Needs printing:read.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The designs", labelTemplateListSchema),
    403: noRead,
  },
});

const createTemplateRoute = createRoute({
  method: "post",
  operationId: "createLabelTemplate",
  path: "/workspace/{workspaceId}/label-templates",
  tags: TAGS,
  summary: "Add a label design",
  description:
    "Adds a design, starting from the standard layout of its kind unless elements are given. The first design of a kind becomes its default. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: workspaceParam, ...json(createLabelTemplateBody) },
  responses: {
    200: jsonResponse("The design", labelTemplateSchema),
    403: noManage,
    422: errorResponse("More than 60 elements, or two share an id"),
  },
});

const getTemplateRoute = createRoute({
  method: "get",
  operationId: "getLabelTemplate",
  path: "/workspace/{workspaceId}/label-templates/{templateId}",
  tags: TAGS,
  summary: "Get a label design",
  description: "One design with its elements. Needs printing:read.",
  middleware: [ws, read] as const,
  request: { params: labelTemplateParam },
  responses: {
    200: jsonResponse("The design", labelTemplateSchema),
    403: noRead,
    404: errorResponse("Unknown design"),
  },
});

const updateTemplateRoute = createRoute({
  method: "patch",
  operationId: "updateLabelTemplate",
  path: "/workspace/{workspaceId}/label-templates/{templateId}",
  tags: TAGS,
  summary: "Change a label design",
  description:
    "Renames, resizes or redraws a design, or makes it its kind's default. Elements are kept inside the label. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: labelTemplateParam, ...json(updateLabelTemplateBody) },
  responses: {
    200: jsonResponse("The design", labelTemplateSchema),
    403: noManage,
    404: errorResponse("Unknown design"),
    422: errorResponse("More than 60 elements, or two share an id"),
  },
});

const deleteTemplateRoute = createRoute({
  method: "delete",
  operationId: "deleteLabelTemplate",
  path: "/workspace/{workspaceId}/label-templates/{templateId}",
  tags: TAGS,
  summary: "Delete a label design",
  description:
    "Deletes the design. Its kind then prints with another design marked default, or the standard layout. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: labelTemplateParam },
  responses: {
    200: jsonResponse("Deleted", okSchema),
    403: noManage,
    404: errorResponse("Unknown design"),
  },
});

const previewTemplateRoute = createRoute({
  method: "post",
  operationId: "previewLabelTemplate",
  path: "/workspace/{workspaceId}/label-templates/preview",
  tags: TAGS,
  summary: "Preview a label design",
  description:
    "A one-page PDF of the design filled with sample values, before it is saved. Needs printing:read.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam, ...json(labelPreviewBody) },
  responses: {
    200: {
      description: "The PDF",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: noRead,
  },
});

// --- Printing a label --------------------------------------------------------------

const printOptionsRoute = createRoute({
  method: "get",
  operationId: "getPrintOptions",
  path: "/workspace/{workspaceId}/print-options",
  tags: TAGS,
  summary: "What a label can print with",
  description:
    "The designs of a label kind, the printers that may print it and the one routed for the place (work center, else site, else the workspace). Needs printing:read.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam, query: printOptionsQuery },
  responses: {
    200: jsonResponse("The options", printOptionsSchema),
    403: noRead,
  },
});

const printRoute = createRoute({
  method: "post",
  operationId: "printLabel",
  path: "/workspace/{workspaceId}/print",
  tags: TAGS,
  summary: "Print a label",
  description:
    "Renders the record's label as ZPL and sends it to the printer chosen, or routed for the kind and place. The job is listed in the print queue, also when it fails, for a retry. Without a printer it answers 409 NO_PRINTER: download the PDF instead. Needs printing:read and the record's read right.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam, ...json(printBody) },
  responses: {
    200: jsonResponse("The print job", printJobSchema),
    403: errorResponse(
      "Missing printing:read or the record's read right, or its app is off",
    ),
    404: errorResponse("Unknown record, design or printer"),
    409: errorResponse(
      "No printer for this label (code NO_PRINTER), or the printer is off or not allowed (code PRINTER_UNAVAILABLE)",
    ),
  },
});

const labelFileRoute = createRoute({
  method: "get",
  operationId: "downloadLabel",
  path: "/workspace/{workspaceId}/labels/{kind}/{recordId}",
  tags: TAGS,
  summary: "Download a label",
  description:
    "The record's label as PDF (one page per copy) or ZPL. Uses the design asked for, else the kind's default, else the standard layout. Needs printing:read and the record's read right.",
  middleware: [ws, read] as const,
  request: { params: labelParam, query: labelFileQuery },
  responses: {
    200: {
      description: "The label file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
        "text/plain": { schema: { type: "string" as const } },
      },
    },
    403: errorResponse(
      "Missing printing:read or the record's read right, or its app is off",
    ),
    404: errorResponse("Unknown record or design"),
  },
});

const printManyRoute = createRoute({
  method: "post",
  operationId: "printLabels",
  path: "/workspace/{workspaceId}/print-many",
  tags: TAGS,
  summary: "Print the labels of several records",
  description:
    "Like printing one label, for up to 200 records of one kind in the order given (every unit of a work order, say): one print job with all the labels. At most 1000 labels with copies. Needs printing:read and the read right of every record.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam, ...json(printManyBody) },
  responses: {
    200: jsonResponse("The print job", printJobSchema),
    403: errorResponse(
      "Missing printing:read or a record's read right, or its app is off",
    ),
    404: errorResponse("Unknown record, design or printer"),
    409: errorResponse(
      "No printer for this label (code NO_PRINTER), or the printer is off or not allowed (code PRINTER_UNAVAILABLE)",
    ),
    422: errorResponse("More than 1000 labels (code TOO_MANY_LABELS)"),
  },
});

const labelsFileRoute = createRoute({
  method: "post",
  operationId: "downloadLabels",
  path: "/workspace/{workspaceId}/labels/{kind}",
  tags: TAGS,
  summary: "Download the labels of several records",
  description:
    "The labels of up to 200 records of one kind as one PDF (one page per label) or one ZPL file, in the order given. At most 1000 labels with copies. Needs printing:read and the read right of every record.",
  middleware: [ws, read] as const,
  request: { params: labelKindParam, ...json(labelsFileBody) },
  responses: {
    200: {
      description: "The label file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
        "text/plain": { schema: { type: "string" as const } },
      },
    },
    403: errorResponse(
      "Missing printing:read or a record's read right, or its app is off",
    ),
    404: errorResponse("Unknown record or design"),
    422: errorResponse("More than 1000 labels (code TOO_MANY_LABELS)"),
  },
});

// --- GTINs of an item ----------------------------------------------------------------

const getGtinsRoute = createRoute({
  method: "get",
  operationId: "listItemGtins",
  path: "/workspace/{workspaceId}/items/{itemId}/gtins",
  tags: TAGS,
  summary: "An item's GTINs",
  description:
    "The GS1 trade item numbers the item goes by, as 14 digits; a scanned GS1 code finds the item by them. Needs the item's read right.",
  middleware: [ws] as const,
  request: { params: itemGtinParam },
  responses: {
    200: jsonResponse("The GTINs", itemGtinsSchema),
    403: errorResponse("No workspace access, or the Items app is off"),
    404: errorResponse("Unknown item"),
  },
});

const putGtinsRoute = createRoute({
  method: "put",
  operationId: "saveItemGtins",
  path: "/workspace/{workspaceId}/items/{itemId}/gtins",
  tags: TAGS,
  summary: "Set an item's GTINs",
  description:
    "Replaces the item's GTINs. Each must have the right check digit and belong to no other item of the workspace. Needs the item's update right.",
  middleware: [ws] as const,
  request: { params: itemGtinParam, ...json(itemGtinsBody) },
  responses: {
    200: jsonResponse("The GTINs", itemGtinsSchema),
    403: errorResponse("Missing the item's update right, or its app is off"),
    404: errorResponse("Unknown item"),
    409: errorResponse("A GTIN belongs to another item (code GTIN_TAKEN)"),
    422: errorResponse("Not a GTIN (code INVALID_GTIN), or more than 20"),
  },
});

// --- The print queue ----------------------------------------------------------------

const listJobsRoute = createRoute({
  method: "get",
  operationId: "listPrintJobs",
  path: "/workspace/{workspaceId}/jobs",
  tags: TAGS,
  summary: "The print queue",
  description:
    "The newest print jobs (kept 30 days) with where they went and whether they printed: your own with printing:read, everyone's with printing:manage. Jobs of records in projects you can't see are left out.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The jobs", printJobListSchema),
    403: noRead,
  },
});

const retryJobRoute = createRoute({
  method: "post",
  operationId: "retryPrintJob",
  path: "/workspace/{workspaceId}/jobs/{jobId}/retry",
  tags: TAGS,
  summary: "Send a failed print again",
  description:
    "Sends a failed job again, exactly as it was, to the same printer. Your own jobs with printing:read; anyone's with printing:manage.",
  middleware: [ws, read] as const,
  request: { params: jobParam },
  responses: {
    200: jsonResponse("The print job", printJobSchema),
    403: errorResponse("Not your job, and no printing:manage"),
    404: errorResponse("Unknown job"),
    409: errorResponse("The job did not fail (code NOT_FAILED)"),
  },
});

// --- PDF layouts ----------------------------------------------------------------------

const listPdfRoute = createRoute({
  method: "get",
  operationId: "listPdfTemplates",
  path: "/workspace/{workspaceId}/pdf-templates",
  tags: TAGS,
  summary: "PDF layouts",
  description:
    "The default layout every PDF prints with, the documents that have their own, and the colours and fonts to choose from. Needs printing:read.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The layouts", pdfTemplateListSchema),
    403: noRead,
  },
});

const getLogoRoute = createRoute({
  method: "get",
  operationId: "getPdfLogo",
  path: "/workspace/{workspaceId}/pdf-templates/logo",
  tags: TAGS,
  summary: "The PDF logo",
  description:
    "The logo PDFs print in their header, or with slot=watermark the picture printed faintly behind every page. Needs printing:read.",
  middleware: [ws, read] as const,
  request: { params: workspaceParam, query: logoSlotQuery },
  responses: {
    200: {
      description: "The logo",
      content: {
        "image/png": { schema: { type: "string" as const, format: "binary" } },
        "image/jpeg": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: noRead,
    404: errorResponse("No logo"),
  },
});

const putLogoRoute = createRoute({
  method: "put",
  operationId: "putPdfLogo",
  path: "/workspace/{workspaceId}/pdf-templates/logo",
  tags: TAGS,
  summary: "Upload the PDF logo",
  description:
    "A PNG or JPEG (base64, up to 512 KB) printed at the top of every PDF whose layout shows the logo, or with slot=watermark faintly behind every page of PDFs whose layout shows the watermark. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: {
    params: workspaceParam,
    query: logoSlotQuery,
    ...json(logoBody),
  },
  responses: {
    200: jsonResponse("Stored", okSchema),
    400: errorResponse("Not a PNG or JPEG, or too big"),
    403: noManage,
  },
});

const deleteLogoRoute = createRoute({
  method: "delete",
  operationId: "deletePdfLogo",
  path: "/workspace/{workspaceId}/pdf-templates/logo",
  tags: TAGS,
  summary: "Remove the PDF logo",
  description:
    "PDFs print without the logo, or with slot=watermark without the watermark. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: workspaceParam, query: logoSlotQuery },
  responses: {
    200: jsonResponse("Removed", okSchema),
    403: noManage,
  },
});

const putPdfRoute = createRoute({
  method: "put",
  operationId: "savePdfTemplate",
  path: "/workspace/{workspaceId}/pdf-templates/{document}",
  tags: TAGS,
  summary: "Save a PDF layout",
  description:
    "Saves the default layout, or a document's own layout: accent colour and font from the lists, the logo on or off, header and footer text, and the sections and columns to leave out. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: pdfDocumentParam, ...json(pdfTemplateSettingsSchema) },
  responses: {
    200: jsonResponse("The layouts", pdfTemplateListSchema),
    403: noManage,
    404: errorResponse("Unknown document"),
  },
});

const deletePdfRoute = createRoute({
  method: "delete",
  operationId: "resetPdfTemplate",
  path: "/workspace/{workspaceId}/pdf-templates/{document}",
  tags: TAGS,
  summary: "Reset a PDF layout",
  description:
    "A document goes back to the default layout; the default goes back to the plain one (the logo stays). Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: pdfDocumentParam },
  responses: {
    200: jsonResponse("The layouts", pdfTemplateListSchema),
    403: noManage,
    404: errorResponse("Unknown document"),
  },
});

const previewPdfRoute = createRoute({
  method: "post",
  operationId: "previewPdfTemplate",
  path: "/workspace/{workspaceId}/pdf-templates/{document}/preview",
  tags: TAGS,
  summary: "Preview a PDF layout",
  description:
    "Draws the document with the layout given, before it is saved: from the newest record of that kind you may read, or a plain sample when there is none. Answers its sections and columns too. Needs printing:manage.",
  middleware: [ws, manage] as const,
  request: { params: pdfDocumentParam, ...json(pdfPreviewBody) },
  responses: {
    200: jsonResponse("The preview", pdfPreviewSchema),
    403: noManage,
    404: errorResponse("Unknown document"),
  },
});

async function pdfTemplateList(workspaceId: string) {
  const rows = await loadPdfTemplates(workspaceId);
  const own = new Map(rows.map((row) => [row.document, row]));
  const templates: Record<string, ReturnType<typeof cleanSettings>> = {};
  for (const row of rows) {
    if (row.document !== DEFAULT_DOCUMENT) {
      templates[row.document] = cleanSettings(row.settings);
    }
  }
  return {
    documents: PDF_DOCUMENTS.map((document) => ({
      id: document.id,
      titleKey: document.titleKey,
      appKey: document.appKey,
      hasOwn: own.has(document.id),
      canPreview: Boolean(document.sample),
    })),
    defaultSettings: cleanSettings(own.get(DEFAULT_DOCUMENT)?.settings),
    templates,
    hasLogo: Boolean(own.get(DEFAULT_DOCUMENT)?.logoData),
    hasWatermark: Boolean(own.get(DEFAULT_DOCUMENT)?.watermarkData),
    accents: Object.entries(PDF_ACCENTS).map(([key, value]) => ({
      key,
      ...value,
    })),
    fonts: [...PDF_FONTS],
  };
}

function knownDocument(document: string) {
  if (document !== DEFAULT_DOCUMENT && !pdfDocument(document)) {
    throw new HTTPException(404, { message: "Unknown document" });
  }
}

function decodeImage(contentType: string, data: string, maxBytes: number) {
  try {
    const decoded = decodeAvatarUpload({ contentType, data });
    if (decoded.mimeType === "image/webp" || decoded.bytes.length > maxBytes) {
      throw new Error("Upload a PNG or JPEG.");
    }
    if (!isRasterImage(decoded.bytes)) {
      throw new Error("The picture is damaged or too large to print.");
    }
    return decoded as { mimeType: "image/png" | "image/jpeg"; bytes: Buffer };
  } catch (error) {
    throw new HTTPException(400, {
      message: error instanceof Error ? error.message : "Invalid image",
    });
  }
}

async function recordLabelData(
  c: Parameters<typeof assertRecordAccess>[0],
  workspaceId: string,
  kind: Parameters<typeof loadLabelData>[0],
  recordId: string,
) {
  const source = labelSource(kind);
  if (!source) throw refusal(404, "NOT_FOUND", "Unknown record.");
  if (source.recordType) {
    await assertRecordAccess(c, {
      workspaceId,
      recordType: source.recordType,
      recordId,
      need: "read",
    });
  } else if (
    !source.permission ||
    !(await hasWorkspacePermission(c, source.permission))
  ) {
    throw new HTTPException(403, {
      message: "Not allowed to read this record",
    });
  }
  const data = await loadLabelData(kind, workspaceId, recordId);
  if (!data) throw refusal(404, "NOT_FOUND", "Unknown record.");
  return data;
}

/** Every record's label data, in order; one refusal refuses them all. */
async function recordsLabelData(
  c: Parameters<typeof assertRecordAccess>[0],
  workspaceId: string,
  kind: Parameters<typeof loadLabelData>[0],
  recordIds: readonly string[],
) {
  const records = [];
  for (const recordId of recordIds) {
    records.push({
      recordId,
      ...(await recordLabelData(c, workspaceId, kind, recordId)),
    });
  }
  return records;
}

function checkLabelCount(records: number, copies: number) {
  if (records * copies > MAX_LABELS) {
    throw new HTTPException(422, {
      res: new Response(
        JSON.stringify({
          code: "TOO_MANY_LABELS",
          message: `At most ${MAX_LABELS} labels at once.`,
        }),
        { status: 422, headers: { "content-type": "application/json" } },
      ),
    });
  }
}

/** The label (or labels) of records of one kind, as one job on one printer. */
async function printRecords(
  c: Context,
  workspaceId: string,
  body: {
    kind: Parameters<typeof loadLabelData>[0];
    recordIds: readonly string[];
    templateId?: string | null;
    printerId?: string | null;
    siteId?: string | null;
    workCenterId?: string | null;
    copies: number;
  },
) {
  const recordIds = [...new Set(body.recordIds)];
  checkLabelCount(recordIds.length, body.copies);
  const records = await recordsLabelData(c, workspaceId, body.kind, recordIds);
  const { design, templateId } = await labelDesignFor(
    workspaceId,
    body.kind,
    body.templateId,
  );
  const printer = body.printerId
    ? await loadPrinter(workspaceId, body.printerId)
    : await routePrinter(workspaceId, body.kind, body);
  if (body.printerId && !printer) {
    throw refusal(404, "NOT_FOUND", "Unknown printer.");
  }
  if (!printer) {
    throw refusal(409, "NO_PRINTER", "No printer prints this label here.");
  }
  if (
    !printer.active ||
    !isHostAllowed(
      printer.host,
      printer.port,
      await loadAllowedHosts(workspaceId),
    )
  ) {
    throw refusal(
      409,
      "PRINTER_UNAVAILABLE",
      "This printer is turned off or its host is not allowed.",
    );
  }
  const parts = await Promise.all(
    records.map((record) =>
      renderLabelZpl(design, record.fields, {
        dpi: printer.dpi,
        copies: body.copies,
      }),
    ),
  );
  const [first] = records;
  return queuePrint({
    workspaceId,
    userId: c.get("userId"),
    printer,
    labelTemplateId: templateId,
    labelKind: body.kind,
    recordId: first?.recordId ?? recordIds[0] ?? "",
    recordLabel: manyLabel(records.map((record) => record.label)),
    copies: body.copies,
    payload: parts.join(""),
  });
}

/** How the queue names a job of several records: the first and how many more. */
export function manyLabel(labels: readonly string[]): string | null {
  const [first] = labels;
  if (first === undefined) return null;
  return labels.length > 1 ? `${first} +${labels.length - 1}` : first;
}

const printing = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(
      {
        allowedHosts: await loadAllowedHosts(c.req.valid("param").workspaceId),
      },
      200,
    ),
  )
  .openapi(putSettingsRoute, async (c) => {
    const allowedHosts = await saveAllowedHosts({
      workspaceId: c.req.valid("param").workspaceId,
      userId: c.get("userId"),
      hosts: c.req.valid("json").allowedHosts,
    });
    return c.json({ allowedHosts }, 200);
  })
  .openapi(listPrintersRoute, async (c) => {
    const printers = await listPrinters(c.req.valid("param").workspaceId);
    // Addresses on the internal network are for those who set printers up.
    const addresses = await mayManage(c);
    return c.json(
      {
        printers: addresses
          ? printers
          : printers.map((printer) => ({ ...printer, host: null, port: null })),
      },
      200,
    );
  })
  .openapi(createPrinterRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const row = await createPrinter(
      workspaceId,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await printerOut(workspaceId, row.id), 200);
  })
  .openapi(updatePrinterRoute, async (c) => {
    const { workspaceId, printerId } = c.req.valid("param");
    await updatePrinter(
      workspaceId,
      c.get("userId"),
      printerId,
      c.req.valid("json"),
    );
    return c.json(await printerOut(workspaceId, printerId), 200);
  })
  .openapi(deletePrinterRoute, async (c) => {
    const { workspaceId, printerId } = c.req.valid("param");
    await deletePrinter(workspaceId, c.get("userId"), printerId);
    return c.json({ ok: true as const }, 200);
  })
  .openapi(testPrinterRoute, async (c) => {
    const { workspaceId, printerId } = c.req.valid("param");
    const printer = await loadPrinter(workspaceId, printerId);
    if (!printer) throw refusal(404, "NOT_FOUND", "Unknown printer.");
    const payload = await renderLabelZpl(
      {
        widthMm: 50,
        heightMm: 25,
        elements: [
          {
            id: "name",
            type: "text",
            x: 3,
            y: 3,
            w: 44,
            h: 8,
            text: printer.name,
            size: 12,
            bold: true,
          },
          {
            id: "code",
            type: "barcode",
            x: 3,
            y: 12,
            w: 44,
            h: 10,
            text: "MARGAYA",
          },
        ],
      },
      {},
      { dpi: printer.dpi },
    );
    const job = await queuePrint({
      workspaceId,
      userId: c.get("userId"),
      printer,
      labelTemplateId: null,
      labelKind: "item",
      recordId: printer.id,
      recordLabel: printer.name,
      copies: 1,
      payload,
    });
    return c.json(jobOut(job), 200);
  })
  .openapi(listTemplatesRoute, async (c) => {
    const rows = await listLabelTemplates(c.req.valid("param").workspaceId);
    return c.json(
      {
        templates: rows.map(templateOut),
        kinds: (Object.keys(LABEL_FIELDS) as (keyof typeof LABEL_FIELDS)[]).map(
          (kind) => ({
            kind,
            appKey: LABEL_APPS[kind],
            fields: [...LABEL_FIELDS[kind]],
            sample: { ...LABEL_SAMPLES[kind], today: "2026-12-12" },
            available: Boolean(labelSource(kind)),
          }),
        ),
      },
      200,
    );
  })
  .openapi(previewTemplateRoute, async (c) => {
    const body = c.req.valid("json");
    const bytes = await renderLabelPdf(body, {
      ...LABEL_SAMPLES[body.kind],
      today: new Date().toISOString().slice(0, 10),
    });
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="label-preview.pdf"',
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(createTemplateRoute, async (c) => {
    const row = await createLabelTemplate(
      c.req.valid("param").workspaceId,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(templateOut(row), 200);
  })
  .openapi(getTemplateRoute, async (c) => {
    const { workspaceId, templateId } = c.req.valid("param");
    const row = await loadLabelTemplate(workspaceId, templateId);
    if (!row) throw refusal(404, "NOT_FOUND", "Unknown label design.");
    return c.json(templateOut(row), 200);
  })
  .openapi(updateTemplateRoute, async (c) => {
    const { workspaceId, templateId } = c.req.valid("param");
    const row = await updateLabelTemplate(
      workspaceId,
      c.get("userId"),
      templateId,
      c.req.valid("json"),
    );
    return c.json(templateOut(row), 200);
  })
  .openapi(deleteTemplateRoute, async (c) => {
    const { workspaceId, templateId } = c.req.valid("param");
    await deleteLabelTemplate(workspaceId, c.get("userId"), templateId);
    return c.json({ ok: true as const }, 200);
  })
  .openapi(printOptionsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const query = c.req.valid("query");
    const [templates, printers, allowed, suggested] = await Promise.all([
      listLabelTemplates(workspaceId),
      listPrinters(workspaceId),
      loadAllowedHosts(workspaceId),
      routePrinter(workspaceId, query.kind, query),
    ]);
    return c.json(
      {
        templates: templates
          .filter((row) => row.kind === query.kind)
          .map((row) => ({
            id: row.id,
            name: row.name,
            isDefault: row.isDefault,
          })),
        printers: printers
          .filter(
            (printer) =>
              printer.active &&
              printsKind(printer, query.kind) &&
              isHostAllowed(printer.host, printer.port, allowed),
          )
          .map((printer) => ({ id: printer.id, name: printer.name })),
        suggestedPrinterId: suggested?.id ?? null,
      },
      200,
    );
  })
  .openapi(printRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { recordId, ...body } = c.req.valid("json");
    const job = await printRecords(c, workspaceId, {
      ...body,
      recordIds: [recordId],
    });
    return c.json(jobOut(job), 200);
  })
  .openapi(printManyRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const job = await printRecords(c, workspaceId, c.req.valid("json"));
    return c.json(jobOut(job), 200);
  })
  .openapi(labelsFileRoute, async (c) => {
    const { workspaceId, kind } = c.req.valid("param");
    const body = c.req.valid("json");
    const recordIds = [...new Set(body.recordIds)];
    checkLabelCount(recordIds.length, body.copies);
    const records = await recordsLabelData(c, workspaceId, kind, recordIds);
    const { design } = await labelDesignFor(workspaceId, kind, body.templateId);
    const stem = `labels-${records[0]?.label ?? kind}`
      .replace(/[^\w.-]+/g, "-")
      .slice(0, 100);
    if (body.format === "zpl") {
      const parts = await Promise.all(
        records.map((record) =>
          renderLabelZpl(design, record.fields, {
            dpi: body.dpi,
            copies: body.copies,
          }),
        ),
      );
      return new Response(parts.join(""), {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${stem}.zpl"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const bytes = await renderLabelsPdf(
      design,
      records.map((record) => record.fields),
      body.copies,
    );
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${stem}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(labelFileRoute, async (c) => {
    const { workspaceId, kind, recordId } = c.req.valid("param");
    const query = c.req.valid("query");
    const data = await recordLabelData(c, workspaceId, kind, recordId);
    const { design } = await labelDesignFor(
      workspaceId,
      kind,
      query.templateId,
    );
    const stem = `label-${data.label}`.replace(/[^\w.-]+/g, "-").slice(0, 100);
    if (query.format === "zpl") {
      const zpl = await renderLabelZpl(design, data.fields, {
        dpi: query.dpi,
        copies: query.copies,
      });
      return new Response(zpl, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${stem}.zpl"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const bytes = await renderLabelPdf(design, data.fields, query.copies);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${stem}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(getGtinsRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    await assertRecordAccess(c, {
      workspaceId,
      recordType: "item",
      recordId: itemId,
      need: "read",
    });
    return c.json({ gtins: await listItemGtins(workspaceId, itemId) }, 200);
  })
  .openapi(putGtinsRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    await assertRecordAccess(c, {
      workspaceId,
      recordType: "item",
      recordId: itemId,
      need: "update",
    });
    const gtins = await saveItemGtins({
      workspaceId,
      itemId,
      userId: c.get("userId"),
      gtins: c.req.valid("json").gtins,
    });
    return c.json({ gtins }, 200);
  })
  .openapi(listJobsRoute, async (c) => {
    const jobs = await listPrintJobs(
      c.req.valid("param").workspaceId,
      (await mayManage(c)) ? null : c.get("userId"),
      printJobFilter(c.get("userId"), c.req.valid("param").workspaceId),
    );
    return c.json({ jobs: jobs.map(jobOut) }, 200);
  })
  .openapi(retryJobRoute, async (c) => {
    const { workspaceId, jobId } = c.req.valid("param");
    const job = await loadPrintJob(workspaceId, jobId);
    if (!job) throw refusal(404, "NOT_FOUND", "Unknown print job.");
    if (
      job.createdBy !== c.get("userId") &&
      !(await hasWorkspacePermission(c, { printing: ["manage"] }))
    ) {
      throw new HTTPException(403, { message: "Not your print job" });
    }
    const [shown] = await printJobFilter(c.get("userId"), workspaceId)([job]);
    if (!shown) throw refusal(404, "NOT_FOUND", "Unknown print job.");
    return c.json(jobOut(await retryPrintJob(workspaceId, jobId)), 200);
  })
  .openapi(listPdfRoute, async (c) =>
    c.json(await pdfTemplateList(c.req.valid("param").workspaceId), 200),
  )
  .openapi(getLogoRoute, async (c) => {
    const logo = await loadPdfLogo(
      c.req.valid("param").workspaceId,
      c.req.valid("query").slot,
    );
    if (!logo) throw new HTTPException(404, { message: "No logo" });
    return new Response(new Uint8Array(logo.data), {
      status: 200,
      headers: {
        "Content-Type": logo.mimeType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  })
  .openapi(putLogoRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    const decoded = decodeImage(body.contentType, body.data, 512 * 1024);
    await savePdfLogo({
      workspaceId,
      userId: c.get("userId"),
      mimeType: decoded.mimeType,
      bytes: decoded.bytes,
      slot: c.req.valid("query").slot,
    });
    return c.json({ ok: true as const }, 200);
  })
  .openapi(deleteLogoRoute, async (c) => {
    await savePdfLogo({
      workspaceId: c.req.valid("param").workspaceId,
      userId: c.get("userId"),
      mimeType: null,
      bytes: null,
      slot: c.req.valid("query").slot,
    });
    return c.json({ ok: true as const }, 200);
  })
  .openapi(putPdfRoute, async (c) => {
    const { workspaceId, document } = c.req.valid("param");
    knownDocument(document);
    await savePdfTemplate({
      workspaceId,
      userId: c.get("userId"),
      document,
      settings: c.req.valid("json"),
    });
    return c.json(await pdfTemplateList(workspaceId), 200);
  })
  .openapi(deletePdfRoute, async (c) => {
    const { workspaceId, document } = c.req.valid("param");
    knownDocument(document);
    await resetPdfTemplate({ workspaceId, userId: c.get("userId"), document });
    return c.json(await pdfTemplateList(workspaceId), 200);
  })
  .openapi(previewPdfRoute, async (c) => {
    const { workspaceId, document } = c.req.valid("param");
    knownDocument(document);
    const { settings } = c.req.valid("json");
    const [logo, watermark] = await Promise.all([
      loadPdfLogo(workspaceId),
      loadPdfLogo(workspaceId, "watermark"),
    ]);
    const layout = toLayout(
      settings,
      logo ? new Uint8Array(logo.data) : null,
      watermark ? new Uint8Array(watermark.data) : null,
    );
    const locale = await requestLocale(c, undefined);
    const preview =
      document === DEFAULT_DOCUMENT
        ? null
        : await previewDocument({ c, workspaceId, document, layout, locale });
    if (preview) {
      return c.json(
        {
          pdf: preview.pdf.toString("base64"),
          sections: preview.outline.sections,
          columns: preview.outline.columns,
          recordLabel: preview.recordLabel,
        },
        200,
      );
    }
    const titleKey =
      pdfDocument(document)?.titleKey ?? "pdf:sample.defaultTitle";
    const info = await workspacePrintInfo(workspaceId);
    const { result } = await withPdfTemplate(layout, () =>
      renderPdf(sampleSpec(titleKey), {
        locale,
        workspaceName: info.name,
        timeZone: info.timeZone,
        paper: info.paper ?? defaultPaper(locale),
      }),
    );
    return c.json(
      {
        pdf: result.toString("base64"),
        sections: [],
        columns: [],
        recordLabel: null,
      },
      200,
    );
  });

export default printing;
