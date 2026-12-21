import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const financeSettingsSchema = z
  .object({
    costingMethod: z.enum(["average", "fifo"]),
    costingMethodSince: nullableResponseTimestamp.openapi({
      description: "When the current costing method took over.",
    }),
    billPriceTolerancePct: z.string(),
    billQuantityTolerancePct: z.string(),
    budgetControl: z.enum(["off", "warn", "block"]),
  })
  .openapi("FinanceSettings");

export const taxCodeSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    ratePercent: z.string(),
    appliesTo: z.enum(["sales", "purchase", "both"]),
    active: z.boolean(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("TaxCode");

export const taxCodeListSchema = z.array(taxCodeSchema).openapi("TaxCodeList");

export const deletedTaxCodeSchema = z
  .object({ id: z.string() })
  .openapi("DeletedTaxCode");
