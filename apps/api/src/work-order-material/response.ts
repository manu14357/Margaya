import {
  INVENTORY_DOCUMENT_KINDS,
  INVENTORY_DOCUMENT_STATUSES,
  ITEM_TRACKINGS,
  LOT_STATUSES,
  WORK_ORDER_CONSUME_MODES,
  WORK_ORDER_STATUSES,
  WORK_ORDER_UNIT_STATUSES,
} from "../database/schema";
import { responseTimestamp, z } from "../openapi";
import { postingProblemSchema } from "../utils/posting";

const decimal = z.string();
const tracking = z.enum(ITEM_TRACKINGS);

const item = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.string(),
  name: z.string(),
  tracking,
  unit: z.string(),
  decimals: z.number().int(),
});

const document = z
  .object({
    id: z.string(),
    number: z.string(),
    kind: z.enum(INVENTORY_DOCUMENT_KINDS),
    status: z.enum(INVENTORY_DOCUMENT_STATUSES),
    postingDate: z.string().nullable(),
    reference: z.string().nullable(),
    stockPosted: z.boolean(),
    direction: z.enum(["in", "out"]).nullable(),
    quantity: decimal,
    lines: z.number().int(),
    createdAt: responseTimestamp,
    undoUntil: z.string().nullable().openapi({
      description:
        "Until when you may undo this issue yourself: your own, by hand, within an hour. Null otherwise.",
    }),
  })
  .openapi("WorkOrderStockDocument");

export const orderMaterialsSchema = z
  .object({
    inventory: z.boolean().openapi({
      description: "The Inventory app is on: an issue moves stock.",
    }),
    requireTrackedScan: z.boolean(),
    materials: z.array(
      z.object({
        id: z.string(),
        item,
        operation: z.object({ id: z.string(), name: z.string() }).nullable(),
        bin: z.object({ id: z.string(), code: z.string() }).nullable(),
        quantityPer: decimal,
        scrapPercent: decimal,
        required: decimal,
        issued: decimal,
        remaining: decimal,
        consume: z.enum(WORK_ORDER_CONSUME_MODES),
        note: z.string().nullable(),
        stock: z
          .object({
            available: decimal,
            promised: decimal.openapi({
              description: "What other released orders at the site still need.",
            }),
            short: z.boolean(),
          })
          .nullable()
          .openapi({
            description:
              "Null without Inventory, a site, or the permission stock:read.",
          }),
        lots: z
          .array(
            z.object({
              lotId: z.string(),
              number: z.string(),
              quantity: decimal,
            }),
          )
          .openapi({ description: "Lots on the order now." }),
      }),
    ),
    documents: z.array(document),
    pickingLists: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: z.enum(INVENTORY_DOCUMENT_STATUSES),
      }),
    ),
  })
  .openapi("WorkOrderMaterials");

export const orderOutputSchema = z
  .object({
    inventory: z.boolean(),
    tracking,
    unit: z.string(),
    decimals: z.number().int(),
    quantity: decimal,
    completed: decimal,
    received: decimal,
    waiting: decimal.openapi({
      description: "Finished pieces that are not in stock yet.",
    }),
    bin: z.object({ id: z.string(), code: z.string() }).nullable(),
    units: z.array(
      z.object({
        lotId: z.string(),
        number: z.string(),
        lotStatus: z.enum(LOT_STATUSES),
        status: z.enum(WORK_ORDER_UNIT_STATUSES),
        received: decimal,
      }),
    ),
    documents: z.array(document),
  })
  .openapi("WorkOrderOutput");

export const materialRefSchema = z
  .object({ id: z.string() })
  .openapi("WorkOrderMaterialRef");

export const moveResultSchema = z
  .object({ documentId: z.string(), number: z.string() })
  .openapi("WorkOrderMaterialDocument");

export const receiveResultSchema = z
  .object({
    documentId: z.string().nullable().openapi({
      description: "Null when nothing was waiting.",
    }),
    quantity: decimal,
  })
  .openapi("WorkOrderReceipt");

export const pickingResultSchema = z
  .object({
    documentId: z.string(),
    number: z.string(),
    short: z.array(z.object({ item: z.string() })).openapi({
      description:
        "Items there is not enough of to pick. How much is missing is not said.",
    }),
  })
  .openapi("WorkOrderPickingList");

export const scanResultSchema = z
  .object({
    matches: z.array(
      z.object({
        materialId: z.string(),
        item,
        lot: z
          .object({
            id: z.string(),
            number: z.string(),
            expiresOn: z.string().nullable(),
          })
          .nullable(),
        bin: z.object({ id: z.string(), code: z.string() }).nullable(),
        quantity: decimal,
        needsLot: z.boolean().openapi({
          description: "An item label of a batch or serial item: scan the lot.",
        }),
        problems: z.array(postingProblemSchema),
      }),
    ),
  })
  .openapi("WorkOrderMaterialScan");

export const demandListSchema = z
  .array(
    z.object({
      itemId: z.string(),
      siteId: z.string().nullable(),
      quantity: decimal,
    }),
  )
  .openapi("ProductionDemandList");

export const itemDemandSchema = z
  .object({
    total: decimal,
    sites: z.array(
      z.object({ siteId: z.string().nullable(), quantity: decimal }),
    ),
    orders: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: z.enum(WORK_ORDER_STATUSES),
        dueDate: z.string().nullable(),
        siteId: z.string().nullable(),
        makes: z.object({
          number: z.string(),
          revision: z.string(),
          name: z.string(),
        }),
        required: decimal,
        needed: decimal,
      }),
    ),
    more: z.number().int().openapi({
      description: "Orders left out: hidden projects, or beyond the first 100.",
    }),
  })
  .openapi("ItemProductionDemand");
