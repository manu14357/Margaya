import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Label printing, printers, the print queue and PDF layouts (/api/printing).
// Reading needs printing:read (every member); changing needs printing:manage.

const api = () => client.printing.workspace[":workspaceId"];
type Api = ReturnType<typeof api>;

export type PrintingSettings = InferResponseType<Api["settings"]["$get"], 200>;
export type PrinterList = InferResponseType<Api["printers"]["$get"], 200>;
export type Printer = PrinterList["printers"][number];
export type PrinterInput = InferRequestType<Api["printers"]["$post"]>["json"];
export type LabelTemplateList = InferResponseType<
  Api["label-templates"]["$get"],
  200
>;
export type LabelTemplate = LabelTemplateList["templates"][number];
export type LabelKindInfo = LabelTemplateList["kinds"][number];
export type LabelKind = LabelTemplate["kind"];
export type LabelElement = LabelTemplate["elements"][number];
export type CreateLabelTemplateInput = InferRequestType<
  Api["label-templates"]["$post"]
>["json"];
export type UpdateLabelTemplateInput = InferRequestType<
  Api["label-templates"][":templateId"]["$patch"]
>["json"];
export type PrintOptions = InferResponseType<Api["print-options"]["$get"], 200>;
export type PrintInput = InferRequestType<Api["print"]["$post"]>["json"];
export type PrintJob = InferResponseType<Api["print"]["$post"], 200>;
export type PrintManyInput = InferRequestType<
  Api["print-many"]["$post"]
>["json"];
export type PrintJobList = InferResponseType<Api["jobs"]["$get"], 200>;
export type PdfTemplateList = InferResponseType<
  Api["pdf-templates"]["$get"],
  200
>;
export type PdfTemplateSettings = PdfTemplateList["defaultSettings"];
export type PdfDocumentInfo = PdfTemplateList["documents"][number];
export type PdfPreview = InferResponseType<
  Api["pdf-templates"][":document"]["preview"]["$post"],
  200
>;

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

async function json<T>(promise: Promise<Response>): Promise<T> {
  const response = await promise;
  await ok(response);
  return (await response.json()) as T;
}

export const getPrintingSettings = (workspaceId: string) =>
  json<PrintingSettings>(api().settings.$get({ param: { workspaceId } }));

export const savePrintingSettings = (
  workspaceId: string,
  allowedHosts: string[],
) =>
  json<PrintingSettings>(
    api().settings.$put({ param: { workspaceId }, json: { allowedHosts } }),
  );

export const listPrinters = (workspaceId: string) =>
  json<PrinterList>(api().printers.$get({ param: { workspaceId } }));

export const createPrinter = (workspaceId: string, input: PrinterInput) =>
  json<Printer>(api().printers.$post({ param: { workspaceId }, json: input }));

export const updatePrinter = (
  workspaceId: string,
  printerId: string,
  input: PrinterInput,
) =>
  json<Printer>(
    api().printers[":printerId"].$put({
      param: { workspaceId, printerId },
      json: input,
    }),
  );

export const deletePrinter = (workspaceId: string, printerId: string) =>
  json<unknown>(
    api().printers[":printerId"].$delete({ param: { workspaceId, printerId } }),
  );

export const testPrinter = (workspaceId: string, printerId: string) =>
  json<PrintJob>(
    api().printers[":printerId"].test.$post({
      param: { workspaceId, printerId },
    }),
  );

export const listLabelTemplates = (workspaceId: string) =>
  json<LabelTemplateList>(
    api()["label-templates"].$get({ param: { workspaceId } }),
  );

export const getLabelTemplate = (workspaceId: string, templateId: string) =>
  json<LabelTemplate>(
    api()["label-templates"][":templateId"].$get({
      param: { workspaceId, templateId },
    }),
  );

export const createLabelTemplate = (
  workspaceId: string,
  input: CreateLabelTemplateInput,
) =>
  json<LabelTemplate>(
    api()["label-templates"].$post({ param: { workspaceId }, json: input }),
  );

export const updateLabelTemplate = (
  workspaceId: string,
  templateId: string,
  input: UpdateLabelTemplateInput,
) =>
  json<LabelTemplate>(
    api()["label-templates"][":templateId"].$patch({
      param: { workspaceId, templateId },
      json: input,
    }),
  );

export const deleteLabelTemplate = (workspaceId: string, templateId: string) =>
  json<unknown>(
    api()["label-templates"][":templateId"].$delete({
      param: { workspaceId, templateId },
    }),
  );

/** A one-page PDF of an unsaved design filled with sample values. */
export async function previewLabelTemplate(
  workspaceId: string,
  input: {
    kind: LabelKind;
    widthMm: number;
    heightMm: number;
    elements: LabelElement[];
  },
): Promise<Blob> {
  const response = await api()["label-templates"].preview.$post({
    param: { workspaceId },
    json: input,
  });
  await ok(response);
  return response.blob();
}

export const getPrintOptions = (
  workspaceId: string,
  query: { kind: LabelKind; siteId?: string; workCenterId?: string },
) =>
  json<PrintOptions>(
    api()["print-options"].$get({ param: { workspaceId }, query }),
  );

export const printLabel = (workspaceId: string, input: PrintInput) =>
  json<PrintJob>(api().print.$post({ param: { workspaceId }, json: input }));

/** The record's label as a PDF, one page per copy (the fallback to a printer). */
export async function downloadLabelPdf(
  workspaceId: string,
  input: {
    kind: LabelKind;
    recordId: string;
    templateId?: string | null;
    copies?: number;
  },
): Promise<Blob> {
  const response = await api().labels[":kind"][":recordId"].$get({
    param: { workspaceId, kind: input.kind, recordId: input.recordId },
    query: {
      format: "pdf",
      copies: String(input.copies ?? 1),
      ...(input.templateId ? { templateId: input.templateId } : {}),
    },
  });
  await ok(response);
  return response.blob();
}

export const printLabels = (workspaceId: string, input: PrintManyInput) =>
  json<PrintJob>(
    api()["print-many"].$post({ param: { workspaceId }, json: input }),
  );

/** The labels of several records as one PDF, one page per label. */
export async function downloadLabelsPdf(
  workspaceId: string,
  input: {
    kind: LabelKind;
    recordIds: string[];
    templateId?: string | null;
    copies?: number;
  },
): Promise<Blob> {
  const response = await api().labels[":kind"].$post({
    param: { workspaceId, kind: input.kind },
    json: {
      recordIds: input.recordIds,
      templateId: input.templateId ?? null,
      copies: input.copies ?? 1,
      format: "pdf",
    },
  });
  await ok(response);
  return response.blob();
}

export const listPrintJobs = (workspaceId: string) =>
  json<PrintJobList>(api().jobs.$get({ param: { workspaceId } }));

export const retryPrintJob = (workspaceId: string, jobId: string) =>
  json<PrintJob>(
    api().jobs[":jobId"].retry.$post({ param: { workspaceId, jobId } }),
  );

export const listPdfTemplates = (workspaceId: string) =>
  json<PdfTemplateList>(
    api()["pdf-templates"].$get({ param: { workspaceId } }),
  );

export const savePdfTemplate = (
  workspaceId: string,
  document: string,
  settings: PdfTemplateSettings,
) =>
  json<PdfTemplateList>(
    api()["pdf-templates"][":document"].$put({
      param: { workspaceId, document },
      json: settings,
    }),
  );

export const resetPdfTemplate = (workspaceId: string, document: string) =>
  json<PdfTemplateList>(
    api()["pdf-templates"][":document"].$delete({
      param: { workspaceId, document },
    }),
  );

export const previewPdfTemplate = (
  workspaceId: string,
  document: string,
  settings: PdfTemplateSettings,
) =>
  json<PdfPreview>(
    api()["pdf-templates"][":document"].preview.$post({
      param: { workspaceId, document },
      json: { settings },
    }),
  );

/** The default layout's pictures: the header logo and the page watermark. */
export type PdfLogoSlot = "logo" | "watermark";

export const uploadPdfLogo = (
  workspaceId: string,
  input: { contentType: "image/png" | "image/jpeg"; data: string },
  slot: PdfLogoSlot = "logo",
) =>
  json<unknown>(
    api()["pdf-templates"].logo.$put({
      param: { workspaceId },
      query: { slot },
      json: input,
    }),
  );

export const deletePdfLogo = (
  workspaceId: string,
  slot: PdfLogoSlot = "logo",
) =>
  json<unknown>(
    api()["pdf-templates"].logo.$delete({
      param: { workspaceId },
      query: { slot },
    }),
  );

/** The picture as a blob for an <img>, or null when none is set. */
export async function fetchPdfLogo(
  workspaceId: string,
  slot: PdfLogoSlot = "logo",
): Promise<Blob | null> {
  const response = await api()["pdf-templates"].logo.$get({
    param: { workspaceId },
    query: { slot },
  });
  if (response.status === 404) return null;
  await ok(response);
  return response.blob();
}

export type ItemGtins = InferResponseType<
  Api["items"][":itemId"]["gtins"]["$get"],
  200
>;

export const listItemGtins = (workspaceId: string, itemId: string) =>
  json<ItemGtins>(
    api().items[":itemId"].gtins.$get({ param: { workspaceId, itemId } }),
  );

export const saveItemGtins = (
  workspaceId: string,
  itemId: string,
  gtins: string[],
) =>
  json<ItemGtins>(
    api().items[":itemId"].gtins.$put({
      param: { workspaceId, itemId },
      json: { gtins },
    }),
  );
