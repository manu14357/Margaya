import {
  EXPIRED_POLICIES,
  ITEM_TRACKINGS,
  LOT_PROPERTY_TYPES,
  LOT_STATUSES,
  SHELF_LIFE_MODES,
} from "../database/schema";
import { updateSequenceBody } from "../numbering/schema";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import { MAX_LOT_PROPERTIES } from "./item-settings";
import { workspaceParam } from "./schema";

const id = z.string().min(1).max(64);
const days = z.number().int().min(0).max(3_650);
const expiredPolicy = z.enum(EXPIRED_POLICIES).openapi({
  description:
    "block: expired lots can't be used or shipped. block_with_reason: only with a reason. warn: after a warning.",
});

export const itemParam = workspaceParam.extend({ itemId: z.string() });

export const lotSettingsSchema = z
  .object({
    expiredPolicy,
    nearExpiryDays: z.number().int(),
    recallProject: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .openapi({ description: "Where the task of a recall opens." }),
    hiddenRecallProject: z.boolean().openapi({
      description: "A project is set that you can't see.",
    }),
  })
  .openapi("LotSettings");

export const updateLotSettingsBody = z
  .object({
    expiredPolicy,
    nearExpiryDays: days,
    recallProjectId: id.nullable(),
  })
  .partial()
  .openapi("UpdateLotSettingsRequest");

const property = {
  label: z.string().trim().min(1).max(80),
  type: z.enum(LOT_PROPERTY_TYPES),
  options: z.array(z.string().trim().max(80)).max(50),
  required: z.boolean(),
};

const propertySchema = z.object({
  id: z.string(),
  ...property,
  label: z.string(),
  options: z.array(z.string()),
});

export const itemLotSettingsSchema = z
  .object({
    item: z.object({
      id: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
      tracking: z.enum(ITEM_TRACKINGS),
      unitCode: z.string(),
      unitDecimals: z.number().int(),
    }),
    shelfLifeMode: z.enum(SHELF_LIFE_MODES).openapi({
      description:
        "none; fixed: shelfLifeDays from the day it was made or received; on_receipt: whoever receives types the date.",
    }),
    shelfLifeDays: z.number().int().nullable(),
    expiredPolicy: expiredPolicy.nullable().openapi({
      description: "Null: the workspace's.",
    }),
    nearExpiryDays: z.number().int().nullable(),
    workspace: z.object({ expiredPolicy, nearExpiryDays: z.number().int() }),
    ownNumbers: z.boolean(),
    expiryFromComponents: z.boolean().openapi({
      description:
        "A lot a work order makes never expires after the earliest expiry of the lots that went into it.",
    }),
    numbering: z
      .object({
        prefix: z.string(),
        suffix: z.string(),
        padding: z.number().int(),
        next: z.number().int(),
        preview: z.string(),
      })
      .openapi({
        description:
          "The sequence new lots take their number from: the item's own, or the workspace's.",
      }),
    properties: z.array(propertySchema),
  })
  .openapi("ItemLotSettings");

export const updateItemLotSettingsBody = z
  .object({
    shelfLifeMode: z.enum(SHELF_LIFE_MODES),
    shelfLifeDays: z.number().int().min(1).max(36_500).nullable(),
    expiredPolicy: expiredPolicy.nullable(),
    nearExpiryDays: days.nullable(),
    ownNumbers: z.boolean(),
    expiryFromComponents: z.boolean(),
    numbering: updateSequenceBody,
  })
  .partial()
  .openapi("UpdateItemLotSettingsRequest");

export const saveLotPropertiesBody = z
  .object({
    properties: z
      .array(
        z.object({
          id: id.optional().openapi({
            description: "One that is there; left out for a new one.",
          }),
          ...property,
          options: property.options.optional(),
          required: property.required.optional(),
        }),
      )
      .max(MAX_LOT_PROPERTIES),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("SaveLotPropertiesRequest");

export const itemLotsQuery = z.object({
  siteId: id.optional(),
  binId: id.optional().openapi({
    description: 'One location; "none" for stock at the site in no location.',
  }),
  q: z.string().max(200).optional(),
  ids: z
    .string()
    .max(20_000)
    .optional()
    .openapi({ description: "Lot ids, separated by commas." })
    .transform((value) => value?.split(",").filter(Boolean)),
  scope: z.enum(["in_stock", "all"]).default("in_stock").openapi({
    description: "all: also lots with no stock there.",
  }),
  limit: z.coerce.number().int().min(1).max(1_000).default(200),
});

export const itemLotsSchema = z
  .object({
    tracking: z.enum(ITEM_TRACKINGS),
    unit: z.object({ code: z.string(), decimals: z.number().int() }),
    expiredPolicy,
    shelfLifeMode: z.enum(SHELF_LIFE_MODES),
    properties: z.array(propertySchema).openapi({
      description: "What a new lot of this item carries.",
    }),
    lots: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: z.enum(LOT_STATUSES),
        expiresOn: z.string().nullable(),
        expired: z.boolean(),
        nearExpiry: z.boolean(),
        site: z.object({ id: z.string(), name: z.string() }).nullable(),
        bin: z
          .object({ id: z.string(), code: z.string(), nettable: z.boolean() })
          .nullable(),
        onHand: z.string().nullable().openapi({
          description:
            "Null without stock:read, or while a blind count covers the place.",
        }),
        usable: z.boolean().openapi({
          description:
            "In stock, available, not expired, in a location whose stock counts as available.",
        }),
      }),
    ),
    more: z.boolean(),
  })
  .openapi("ItemLots");
