import { ITEM_COST_SOURCES } from "../database/schema";
import { responseTimestamp, z } from "../openapi";

export const itemCostSchema = z
  .object({
    currency: z.string().openapi({
      description: "The company's currency; a new cost is kept in it.",
    }),
    unitCode: z.string(),
    cost: z
      .object({
        unitCost: z.string(),
        currency: z.string(),
        source: z.enum(ITEM_COST_SOURCES),
        order: z
          .object({ id: z.string(), number: z.string() })
          .nullable()
          .openapi({ description: "The purchase order it came from." }),
        workOrder: z
          .object({ id: z.string(), number: z.string() })
          .nullable()
          .openapi({ description: "The work order it came from." }),
        locked: z.boolean(),
        updatedByName: z.string().nullable(),
        updatedAt: responseTimestamp,
      })
      .nullable(),
  })
  .openapi("ItemCost");
