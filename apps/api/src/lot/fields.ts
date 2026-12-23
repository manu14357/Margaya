import { isDecimalString } from "@margaya/apps";
import { LOT_STATUSES } from "../database/schema";
import { z } from "../openapi";
import { isCalendarDay, MAX_LOT_NUMBER } from "./rules";

// How a request names the lots of a line, for every route that moves stock.

const id = z.string().min(1).max(64);
const day = z
  .string()
  .refine(isCalendarDay, { message: "Enter a date as YYYY-MM-DD" })
  .openapi({ format: "date" });
const quantity = z
  .string()
  .max(20)
  .refine((value) => isDecimalString(value) && !value.startsWith("-"), {
    message: "Enter a number, zero or more",
  })
  .openapi({
    description: "Decimal text in the item's own unit; 1 for a serial number.",
    example: "12.5",
  });

export const MAX_LOTS_PER_LINE = 1_000;
const DESCRIPTION =
  "Batch and serial items only: which lots the line moves. They add up to its quantity in the item's own unit.";

export const lotPropertyValues = z
  .record(
    z.string().max(64),
    z.union([z.string().max(500), z.number(), z.boolean()]),
  )
  .openapi({ description: "Property id to value." });

/** Lots that exist, or new ones where stock comes in. */
export const lineLotsField = z
  .array(
    z.object({
      lotId: id.nullish(),
      number: z.string().trim().max(MAX_LOT_NUMBER).nullish().openapi({
        description:
          "Instead of lotId. Where stock comes in a new number becomes a lot, and one left out takes the next number.",
      }),
      quantity,
      expiresOn: day.nullish(),
      manufacturedOn: day.nullish(),
      supplierLot: z.string().trim().max(200).nullish(),
      properties: lotPropertyValues.optional(),
      overrideReason: z.string().trim().max(1_000).nullish().openapi({
        description: "Why expired stock is used, when the policy asks.",
      }),
    }),
  )
  .max(MAX_LOTS_PER_LINE)
  .optional()
  .openapi({ description: DESCRIPTION });

/** Lots a line moved before, of which a part arrives or is put away now. */
export const knownLotsField = z
  .array(z.object({ lotId: id, quantity }))
  .max(MAX_LOTS_PER_LINE)
  .optional()
  .openapi({
    description: `${DESCRIPTION} Left out when all that is left goes, or it is one lot.`,
  });

/** A lot where a list names it. */
export const lotRefSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: z.enum(LOT_STATUSES),
    expiresOn: z.string().nullable(),
  })
  .openapi("LotRef");
