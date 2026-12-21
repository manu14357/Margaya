import { LABEL_KINDS } from "../database/schema";
import { z } from "../openapi";
import {
  MAX_FOOTER_TEXT,
  MAX_HEADER_TEXT,
  PDF_ACCENT_KEYS,
  PDF_FONTS,
} from "../pdf/template";

export const workspaceParam = z.object({ workspaceId: z.string() });
export const printerParam = z.object({
  workspaceId: z.string(),
  printerId: z.string().max(64),
});
export const labelTemplateParam = z.object({
  workspaceId: z.string(),
  templateId: z.string().max(64),
});
export const jobParam = z.object({
  workspaceId: z.string(),
  jobId: z.string().max(64),
});
export const pdfDocumentParam = z.object({
  workspaceId: z.string(),
  document: z.string().max(64).openapi({
    description: "default (every document), or a document id from the list.",
  }),
});
export const labelParam = z.object({
  workspaceId: z.string(),
  kind: z.enum(LABEL_KINDS),
  recordId: z.string().max(64),
});

export const labelKindSchema = z.enum(LABEL_KINDS);

export const settingsBody = z
  .object({
    allowedHosts: z.array(z.string().trim().min(1).max(260)).max(50).openapi({
      description:
        "Hosts printers may be reached at: a name or address (port 9100), or host:port.",
    }),
  })
  .openapi("PrintingSettingsRequest");

export const printerBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    host: z.string().trim().min(1).max(253),
    port: z.number().int().min(1).max(65535).default(9100),
    dpi: z.union([z.literal(203), z.literal(300), z.literal(600)]).default(203),
    siteId: z.string().max(64).nullable().default(null),
    workCenterId: z.string().max(64).nullable().default(null),
    labelKinds: z.array(labelKindSchema).max(LABEL_KINDS.length).default([]),
    active: z.boolean().default(true),
  })
  .openapi("PrinterRequest");

const mm = z.number().min(0).max(300);

export const labelElementSchema = z
  .object({
    id: z.string().min(1).max(40),
    type: z.enum(["text", "field", "barcode", "qr", "line", "box"]),
    x: mm,
    y: mm,
    w: mm,
    h: mm,
    text: z.string().max(300).optional(),
    field: z
      .string()
      .regex(/^[a-z_]{1,40}$/)
      .optional(),
    size: z.number().min(4).max(72).optional(),
    bold: z.boolean().optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    thickness: z.number().min(0.1).max(5).optional(),
  })
  .openapi("LabelElement");

export const createLabelTemplateBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    kind: labelKindSchema,
    widthMm: z.number().min(10).max(300).optional(),
    heightMm: z.number().min(10).max(300).optional(),
    elements: z.array(labelElementSchema).max(60).optional().openapi({
      description: "Left out: the standard layout for the kind.",
    }),
  })
  .openapi("CreateLabelTemplateRequest");

export const updateLabelTemplateBody = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    widthMm: z.number().min(10).max(300).optional(),
    heightMm: z.number().min(10).max(300).optional(),
    elements: z.array(labelElementSchema).max(60).optional(),
    isDefault: z.boolean().optional().openapi({
      description: "Makes it the design its kind prints with first.",
    }),
  })
  .openapi("UpdateLabelTemplateRequest");

export const labelPreviewBody = z
  .object({
    kind: labelKindSchema,
    widthMm: z.number().min(10).max(300),
    heightMm: z.number().min(10).max(300),
    elements: z.array(labelElementSchema).max(60),
  })
  .openapi("LabelPreviewRequest");

export const printBody = z
  .object({
    kind: labelKindSchema,
    recordId: z.string().min(1).max(64),
    templateId: z.string().max(64).nullable().optional(),
    printerId: z.string().max(64).nullable().optional().openapi({
      description: "Left out: the printer routed for the kind and place.",
    }),
    siteId: z.string().max(64).nullable().optional(),
    workCenterId: z.string().max(64).nullable().optional(),
    copies: z.number().int().min(1).max(500).default(1),
  })
  .openapi("PrintLabelRequest");

export const printOptionsQuery = z.object({
  kind: labelKindSchema,
  siteId: z.string().max(64).optional(),
  workCenterId: z.string().max(64).optional(),
});

export const labelFileQuery = z.object({
  templateId: z.string().max(64).optional(),
  format: z.enum(["pdf", "zpl"]).default("pdf"),
  copies: z.coerce.number().int().min(1).max(500).default(1),
  dpi: z.coerce
    .number()
    .int()
    .refine((value) => [203, 300, 600].includes(value))
    .default(203),
});

export const pdfTemplateSettingsSchema = z
  .object({
    accent: z.enum(PDF_ACCENT_KEYS as [string, ...string[]]).default("slate"),
    font: z.enum(PDF_FONTS).default("sans"),
    showLogo: z.boolean().default(true),
    headerText: z.string().max(MAX_HEADER_TEXT).nullable().default(null),
    footerText: z.string().max(MAX_FOOTER_TEXT).nullable().default(null),
    hiddenSections: z.array(z.string().max(120)).max(100).default([]),
    hiddenColumns: z.array(z.string().max(120)).max(100).default([]),
  })
  .openapi("PdfTemplateSettings");

export const pdfPreviewBody = z
  .object({ settings: pdfTemplateSettingsSchema })
  .openapi("PdfTemplatePreviewRequest");

export const logoBody = z
  .object({
    contentType: z.enum(["image/png", "image/jpeg"]),
    data: z.string().min(1).max(700_000),
  })
  .openapi("PdfLogoUpload");
