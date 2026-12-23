import { DOCUMENT_READING_KINDS } from "../database/schema";
import { z } from "../openapi";
import { MAX_READ_LINES } from "./reading";

const id = z.string().min(1).max(64);

export const workspaceParam = z.object({ workspaceId: id });
export const readingParam = workspaceParam.extend({
  readingId: id.openapi({ description: "The reading's id." }),
});
export const pageParam = readingParam.extend({
  page: z.coerce.number().int().min(1).max(100),
});

export const kindField = z.enum(DOCUMENT_READING_KINDS).openapi({
  description:
    "What the document becomes: a supplier bill, a supplier quote, a quote for a customer's request, a sales order for a customer's order, a certificate on lots, or a receipt for a packing slip.",
});

export const uploadQuery = z.object({
  kind: kindField,
  fileName: z.string().trim().min(1).max(255),
});
export const binaryBody = z.string().openapi({ format: "binary" });

export const fromFileBody = z
  .object({
    kind: kindField,
    fileId: id.openapi({ description: "A file already kept on a record." }),
  })
  .openapi("ReadRecordFileRequest");

const chosen = z.string().max(64).optional();
export const matchBody = z
  .object({
    partyId: chosen.openapi({
      description:
        "The supplier or customer chosen, empty for none. Left out, the document's own.",
    }),
    orderId: chosen.openapi({
      description:
        "The purchase order, or the quote a request waits for; empty for none.",
    }),
    reference: z.string().max(1000).optional(),
  })
  .openapi("MatchDocumentRequest");

const values = z.record(z.string().max(64), z.string().max(1000).nullable());
export const draftBody = z
  .object({
    partyId: id.nullable().default(null),
    partyName: z.string().trim().max(200).nullable().default(null),
    orderId: id.nullable().default(null),
    siteId: id.nullable().default(null).openapi({
      description: "Where the goods of a packing slip came in.",
    }),
    values: values.default({}).openapi({
      description:
        "The checked fields: dates as YYYY-MM-DD, numbers as plain decimals.",
    }),
    notes: z.string().max(2000).nullable().default(null),
    lines: z
      .array(
        z.object({
          itemId: id.nullable().default(null),
          orderLineId: id.nullable().default(null),
          values,
        }),
      )
      .max(MAX_READ_LINES)
      .default([]),
    lotIds: z.array(id).max(50).default([]).openapi({
      description: "The lots a certificate belongs to.",
    }),
    acknowledgedWarnings: z.array(z.string().max(100)).max(50).optional(),
  })
  .openapi("DraftFromDocumentRequest");

export const undoBody = z
  .object({
    reason: z.string().trim().max(500).nullable().default(null).openapi({
      description: "Kept on a supplier bill, which is voided.",
    }),
  })
  .openapi("UndoDocumentDraftRequest");
