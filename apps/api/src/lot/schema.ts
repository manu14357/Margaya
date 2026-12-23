import { LOT_KINDS, LOT_STATUSES } from "../database/schema";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import { LOT_VIEWS } from "./queries";
import { isCalendarDay, MAX_LOT_NUMBER } from "./rules";
import { MAX_MERGE } from "./split-merge";

const id = z.string().min(1).max(64);
export const day = z
  .string()
  .refine(isCalendarDay, { message: "Enter a date as YYYY-MM-DD" })
  .openapi({ format: "date" });
const shortText = z.string().trim().max(200);
/** Why somebody did something: kept in the history of the lot. */
export const reason = z.string().trim().min(3).max(1_000);
export const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description: "Send the same key on a retry: it is done once only.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const lotParam = workspaceParam.extend({ lotId: z.string() });
export const lotHoldParam = lotParam.extend({ holdId: z.string() });

export const listLotsQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Part of the lot number, the supplier's lot or the item.",
  }),
  itemId: id.optional(),
  status: z.enum(LOT_STATUSES).optional(),
  kind: z.enum(LOT_KINDS).optional(),
  siteId: id.optional().openapi({ description: "With stock at this site." }),
  binId: id.optional().openapi({
    description: "With stock in this location or a place inside it.",
  }),
  view: z.enum(LOT_VIEWS).default("all").openapi({
    description:
      "all; in_stock; expiring (within the item's notice days, in stock); expired (in stock); or used_up.",
  }),
  cursor: z.string().max(600).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const updateLotBody = z
  .object({
    number: z.string().trim().min(1).max(MAX_LOT_NUMBER),
    expiresOn: day.nullable(),
    manufacturedOn: day.nullable(),
    supplierLot: shortText.nullable(),
    supplierName: shortText.nullable(),
    notes: z.string().max(4_000).nullable(),
    properties: z
      .record(
        z.string().max(64),
        z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
      )
      .openapi({ description: "Property id to value; null clears one." }),
    reason: reason.openapi({
      description: "Why the expiry date changes; needed when it does.",
    }),
  })
  .partial();

export const reasonBody = z.object({ reason, idempotencyKey });
export const releaseBody = z.object({
  note: z.string().trim().max(1_000).nullish(),
});

export const splitBody = z.object({
  siteId: id,
  binId: id.nullish(),
  quantity: z.string().max(20).openapi({
    description: "Decimal text in the item's own unit.",
    example: "12.5",
  }),
  number: z.string().trim().min(1).max(MAX_LOT_NUMBER).nullish().openapi({
    description: "The new lot's number; left out: the next one.",
  }),
  idempotencyKey,
});

export const mergeBody = z.object({
  lotIds: z.array(id).min(1).max(MAX_MERGE).openapi({
    description: "The lots to put into this one.",
  }),
  acknowledgedWarnings: acknowledgedWarningsField,
  idempotencyKey,
});
