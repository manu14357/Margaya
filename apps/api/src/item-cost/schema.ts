import { z } from "../openapi";

export const itemIdParam = z.object({ itemId: z.string().min(1).max(64) });

export const setItemCostBody = z
  .object({
    unitCost: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,6})?$/, "zero or more, up to 6 decimals")
      .openapi({
        description:
          "What one of the item's own unit costs, in the company's currency.",
        example: "12.5",
      }),
    locked: z.boolean().default(true).openapi({
      description: "Keep this cost when the item is bought at another price.",
    }),
  })
  .openapi("SetItemCost");
