import { z } from "../openapi";

// Request schemas shared by the finance routes. Each part
// (bills, valuation, pricing) keeps its own schema file next to its routes.

export const workspaceIdParam = z.object({ workspaceId: z.string().min(1) });
export const taxCodeParam = z.object({
  workspaceId: z.string().min(1),
  taxCodeId: z.string().min(1),
});

const percentText = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,3})?$/, "A percent such as 2.5")
  .openapi({ example: "2.5" });

export const financeSettingsBody = z
  .object({
    costingMethod: z.enum(["average", "fifo"]).optional().openapi({
      description:
        "How stock is valued. A change counts only for movements from now on.",
    }),
    billPriceTolerancePct: percentText.optional().openapi({
      description:
        "How far a bill's price may differ from the order before it is a mismatch.",
    }),
    billQuantityTolerancePct: percentText.optional().openapi({
      description:
        "How far a bill's quantity may exceed what was received before it is a mismatch.",
    }),
    budgetControl: z.enum(["off", "warn", "block"]).optional().openapi({
      description:
        "What a purchase order or expense over its project's budget does.",
    }),
  })
  .openapi("FinanceSettingsRequest");

export const createTaxCodeBody = z
  .object({
    code: z.string().min(1).max(32).openapi({ example: "VAT20" }),
    name: z.string().min(1).max(120).openapi({ example: "Standard rate" }),
    ratePercent: percentText,
    appliesTo: z.enum(["sales", "purchase", "both"]).optional(),
  })
  .openapi("CreateTaxCodeRequest");

export const updateTaxCodeBody = z
  .object({
    code: z.string().min(1).max(32).optional(),
    name: z.string().min(1).max(120).optional(),
    ratePercent: percentText.optional().openapi({
      description:
        "Lines already written keep the rate they were given; a line takes the new rate when its code is picked again.",
    }),
    appliesTo: z.enum(["sales", "purchase", "both"]).optional(),
    active: z.boolean().optional(),
  })
  .openapi("UpdateTaxCodeRequest");
