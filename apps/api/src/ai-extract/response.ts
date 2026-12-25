import {
  DOCUMENT_READING_KINDS,
  DOCUMENT_READING_STATUSES,
} from "../database/schema";
import { responseTimestamp, z } from "../openapi";

const place = z
  .object({
    page: z.number().int(),
    box: z
      .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
      .openapi({ description: "Fractions of the page, from its top left." }),
  })
  .nullable();

const value = z.object({
  key: z.string(),
  text: z.string().openapi({ description: "As printed." }),
  value: z.string().nullable().openapi({
    description:
      "A date as YYYY-MM-DD, a number as a plain decimal; null when it can't be told for certain.",
  }),
  check: z
    .enum(["not_found", "unreadable", "ambiguous", "unsure"])
    .nullable()
    .openapi({ description: "Why a person should look at it, or null." }),
  place,
});

const link = z.object({
  type: z.string(),
  id: z.string(),
  number: z.string().nullable(),
  title: z.string(),
  path: z.string().openapi({ description: "Web path in the workspace." }),
});

export const readingSchema = z
  .object({
    id: z.string(),
    kind: z.enum(DOCUMENT_READING_KINDS),
    status: z.enum(DOCUMENT_READING_STATUSES),
    fileName: z.string(),
    contentType: z.string(),
    size: z.number(),
    pageCount: z.number().nullable(),
    pages: z.array(
      z.object({ page: z.number(), width: z.number(), height: z.number() }),
    ),
    looksLike: z
      .enum([...DOCUMENT_READING_KINDS, "other"])
      .nullable()
      .openapi({ description: "Set when it seems to be another document." }),
    truncated: z.boolean(),
    fields: z.array(value),
    lines: z.array(z.object({ place, cells: z.array(value) })),
    earlier: z.array(link.extend({ at: responseTimestamp })).openapi({
      description: "Records made from the same file before.",
    }),
    result: link.nullable(),
    canUndo: z.boolean(),
    progress: z
      .object({ done: z.number().int(), total: z.number().int() })
      .nullable()
      .openapi({
        description:
          "While it is being read: the parts that are done, of how many. A long document is read in parts.",
      }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("DocumentReading");

export const readingListSchema = z
  .object({
    readings: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(DOCUMENT_READING_KINDS),
        status: z.enum(DOCUMENT_READING_STATUSES),
        fileName: z.string(),
        updatedAt: responseTimestamp,
      }),
    ),
  })
  .openapi("DocumentReadingList");

const source = z.enum(["exact", "suggested"]).nullable().openapi({
  description:
    "exact: found by number, tax ID, email address or name. suggested: a proposal to check.",
});

export const readingMatchSchema = z
  .object({
    party: z.object({
      type: z.enum(["supplier", "customer"]),
      id: z.string().nullable(),
      source,
      candidates: z.array(
        z.object({
          id: z.string(),
          number: z.string(),
          name: z.string(),
          currency: z.string().nullable(),
        }),
      ),
    }),
    order: z.object({
      id: z.string().nullable(),
      source,
      candidates: z.array(
        z.object({
          id: z.string(),
          number: z.string(),
          type: z.enum(["purchase_order", "supplier_quote"]),
          status: z.string(),
          title: z.string().nullable(),
        }),
      ),
      details: z
        .object({
          id: z.string(),
          number: z.string(),
          type: z.enum(["purchase_order", "supplier_quote"]),
          status: z.string(),
          title: z.string().nullable(),
          partyId: z.string(),
          partyName: z.string(),
          currency: z.string(),
          lines: z.array(
            z.object({
              id: z.string(),
              itemId: z.string().nullable(),
              itemNumber: z.string().nullable(),
              description: z.string(),
              partNumber: z.string().nullable(),
              quantity: z.string(),
              outstanding: z.string().nullable(),
              quantities: z.array(z.string()),
              unitPrice: z.string().nullable(),
              unit: z.string().nullable(),
            }),
          ),
        })
        .nullable(),
    }),
    lines: z.array(
      z.object({
        source,
        itemId: z.string().nullable(),
        orderLineId: z.string().nullable(),
        items: z.array(
          z.object({
            id: z.string(),
            number: z.string(),
            name: z.string(),
            unit: z.string(),
          }),
        ),
        orderLineIds: z.array(z.string()),
      }),
    ),
    lots: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        supplierLot: z.string().nullable(),
        itemNumber: z.string(),
        itemName: z.string(),
        line: z.number().nullable(),
      }),
    ),
    prices: z.boolean().openapi({
      description: "False: the caller may not see prices, so none are given.",
    }),
    existing: z.array(link).openapi({
      description: "Records that already carry this document's number.",
    }),
    taxRates: z.array(z.string()),
    taxRate: z.string().nullable(),
  })
  .openapi("DocumentMatch");

export const draftResultSchema = z
  .object({
    reading: readingSchema,
    fileKept: z.boolean().openapi({
      description: "False: the document could not be added to the record.",
    }),
  })
  .openapi("DraftFromDocument");
