import { SERVICE_UNIT_STATUSES } from "../database/schema";
import { isCalendarDay } from "../lot/rules";
import { z } from "../openapi";
import {
  MAX_IMPORT_BYTES,
  MAX_REASON,
  MAX_SERIAL,
  MAX_UNIT_NAME,
  MAX_UNIT_NOTES,
  WARRANTY_SOON_DAYS,
} from "./types";

const id = z.string().min(1).max(64);
const day = z
  .string()
  .max(10)
  .refine(isCalendarDay, { message: "Not a calendar date" })
  .openapi({ description: "A calendar date, YYYY-MM-DD." });

export const workspaceParam = z.object({ workspaceId: z.string() });
export const unitParam = workspaceParam.extend({ unitId: z.string() });

export const WARRANTY_FILTERS = ["covered", "ending", "expired"] as const;
export type WarrantyFilter = (typeof WARRANTY_FILTERS)[number];

/** The list's filters; the CSV export reads the same ones. */
export const listUnitsFilters = {
  q: z.string().max(200).optional().openapi({
    description: "Serial number, name, item or customer.",
  }),
  customerId: id.optional(),
  itemId: id.optional(),
  status: z
    .enum([...SERVICE_UNIT_STATUSES, "current"])
    .optional()
    .openapi({
      description: "One status, or current for every unit that is not retired.",
    }),
  warranty: z
    .enum(WARRANTY_FILTERS)
    .optional()
    .openapi({
      description: `covered: labour or parts are in warranty today; ending: the last of both ends within ${WARRANTY_SOON_DAYS} days; expired: neither is, or there never was one.`,
    }),
};
export const listUnitsQuery = z.object({
  ...listUnitsFilters,
  cursor: z.string().max(1_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const fields = {
  itemId: id.nullable().optional().openapi({
    description: "The item it is, when the Items app knows it.",
  }),
  serialNumber: z.string().max(MAX_SERIAL).nullable().optional(),
  customerSiteId: id.nullable().optional(),
  shippedOn: day.nullable().optional(),
  labourWarrantyEnds: day.nullable().optional().openapi({
    description:
      "The last day labour is covered; null for none. On a new unit, left out: worked out from shippedOn and the Service settings.",
  }),
  partsWarrantyEnds: day.nullable().optional(),
  notes: z.string().max(MAX_UNIT_NOTES).nullable().optional(),
};

export const createUnitBody = z
  .object({
    customerId: id,
    name: z.string().max(MAX_UNIT_NAME).optional().openapi({
      description: "What people call it; the item's name when left out.",
    }),
    ...fields,
  })
  .openapi("CreateServiceUnitRequest");

export const updateUnitBody = z
  .object({ name: z.string().min(1).max(MAX_UNIT_NAME).optional(), ...fields })
  .openapi("UpdateServiceUnitRequest");

export const moveUnitBody = z
  .object({
    customerId: id,
    customerSiteId: id.nullable().optional(),
    movedOn: day.optional().openapi({
      description: "The day it changed hands; today when left out.",
    }),
    restartWarranty: z.boolean().optional().openapi({
      description:
        "Starts a new warranty on that day, by the Service settings. Left out or false: the warranty stays as it is.",
    }),
    note: z.string().max(MAX_REASON).nullable().optional(),
  })
  .openapi("MoveServiceUnitRequest");

export const unitStatusBody = z
  .object({
    status: z.enum(SERVICE_UNIT_STATUSES),
    reason: z.string().max(MAX_REASON).nullable().optional().openapi({
      description: "Why; needed to retire a unit.",
    }),
  })
  .openapi("ServiceUnitStatusRequest");

export const unitAssetBody = z
  .object({
    code: z.string().max(64).optional().openapi({
      description:
        "The code on its label; made from the serial number when left out.",
    }),
    registerItemId: id.optional().openapi({
      description: "An asset that is there already, instead of a new one.",
    }),
  })
  .openapi("ServiceUnitAssetRequest");

export const importUnitsBody = z
  .object({
    csv: z.string().max(MAX_IMPORT_BYTES),
    dryRun: z.boolean().optional(),
  })
  .openapi("ImportServiceUnitsRequest");
