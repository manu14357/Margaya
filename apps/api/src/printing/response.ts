import {
  LABEL_KINDS,
  PRINT_JOB_STATUSES,
  PRINT_TRIGGERS,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { labelElementSchema, pdfTemplateSettingsSchema } from "./schema";

export const printingSettingsSchema = z
  .object({ allowedHosts: z.array(z.string()) })
  .openapi("PrintingSettings");

export const printerSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    host: z.string().nullable().openapi({
      description: "Null without printing:manage, like the port.",
    }),
    port: z.number().int().nullable(),
    dpi: z.number().int(),
    siteId: z.string().nullable(),
    siteName: z.string().nullable(),
    workCenterId: z.string().nullable(),
    workCenterName: z.string().nullable(),
    labelKinds: z.array(z.enum(LABEL_KINDS)),
    printOn: z.array(z.enum(PRINT_TRIGGERS)),
    active: z.boolean(),
    allowed: z.boolean().openapi({
      description: "Whether its host is on the allow-list now.",
    }),
  })
  .openapi("Printer");

export const printerListSchema = z
  .object({ printers: z.array(printerSchema) })
  .openapi("PrinterList");

export const labelTemplateSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(LABEL_KINDS),
    widthMm: z.number(),
    heightMm: z.number(),
    elements: z.array(labelElementSchema),
    isDefault: z.boolean(),
    updatedAt: responseTimestamp,
  })
  .openapi("LabelTemplate");

export const labelKindInfoSchema = z.object({
  kind: z.enum(LABEL_KINDS),
  appKey: z.string().nullable(),
  fields: z.array(z.string()),
  sample: z.record(z.string(), z.string()),
  available: z.boolean().openapi({
    description: "False while no app gives this kind its records.",
  }),
});

export const labelTemplateListSchema = z
  .object({
    templates: z.array(labelTemplateSchema),
    kinds: z.array(labelKindInfoSchema),
  })
  .openapi("LabelTemplateList");

export const printJobSchema = z
  .object({
    id: z.string(),
    printerId: z.string().nullable(),
    printerName: z.string(),
    labelKind: z.enum(LABEL_KINDS),
    recordId: z.string(),
    recordLabel: z.string().nullable(),
    copies: z.number().int(),
    status: z.enum(PRINT_JOB_STATUSES),
    attempts: z.number().int(),
    error: z.string().nullable().openapi({
      description:
        "Why it failed, as a code: PRINTER_UNREACHABLE (any network failure), HOST_NOT_ALLOWED or PRINTER_UNAVAILABLE.",
    }),
    createdBy: z.string().nullable(),
    automatic: z.boolean().openapi({
      description: "Printed by itself, on a printer's print-on choice.",
    }),
    createdAt: responseTimestamp,
    finishedAt: nullableResponseTimestamp,
  })
  .openapi("PrintJob");

export const printJobListSchema = z
  .object({ jobs: z.array(printJobSchema) })
  .openapi("PrintJobList");

export const printOptionsSchema = z
  .object({
    templates: z.array(
      z.object({ id: z.string(), name: z.string(), isDefault: z.boolean() }),
    ),
    printers: z.array(z.object({ id: z.string(), name: z.string() })),
    suggestedPrinterId: z.string().nullable(),
  })
  .openapi("PrintOptions");

export const pdfTemplateListSchema = z
  .object({
    documents: z.array(
      z.object({
        id: z.string(),
        titleKey: z.string(),
        appKey: z.string(),
        hasOwn: z.boolean(),
        canPreview: z.boolean(),
      }),
    ),
    defaultSettings: pdfTemplateSettingsSchema,
    templates: z.record(z.string(), pdfTemplateSettingsSchema),
    hasLogo: z.boolean(),
    hasWatermark: z.boolean(),
    accents: z.array(
      z.object({ key: z.string(), text: z.string(), tint: z.string() }),
    ),
    fonts: z.array(z.string()),
  })
  .openapi("PdfTemplateList");

export const pdfPreviewSchema = z
  .object({
    pdf: z.string().openapi({ description: "The PDF, base64 encoded." }),
    sections: z.array(z.string()),
    columns: z.array(z.string()),
    recordLabel: z.string().nullable().openapi({
      description: "The record the preview shows; null for the plain sample.",
    }),
  })
  .openapi("PdfTemplatePreview");

export const okSchema = z.object({ ok: z.literal(true) }).openapi("PrintingOk");

export const itemGtinsSchema = z
  .object({ gtins: z.array(z.string()) })
  .openapi("ItemGtins");
