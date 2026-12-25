import { responseTimestamp, z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";

// Requests and answers of pricing rules and the quote cost roll-up.

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ format: "date", example: "2027-01-01" });
const decimal = z.string().max(40);

export const pricingRuleParam = z.object({
  workspaceId: z.string().min(1),
  pricingRuleId: z.string().min(1),
});
export const quoteCostParam = z.object({
  workspaceId: z.string().min(1),
  quoteId: z.string().min(1),
});

const ruleFields = {
  name: z.string().min(1).max(120).openapi({ example: "Distributor rule" }),
  active: z.boolean(),
  priority: z.number().int().min(-1000).max(1000).openapi({
    description: "Higher first; among equals the most specific rule wins.",
  }),
  customerId: z.string().nullable(),
  customerType: z.string().max(120).nullable().openapi({
    description: "A customer type such as Distributor; not with customerId.",
  }),
  itemId: z.string().nullable(),
  itemCategoryId: z.string().nullable().openapi({
    description: "An item group; not with itemId.",
  }),
  minQuantity: decimal.nullable(),
  validFrom: day.nullable(),
  validTo: day.nullable(),
  kind: z.enum(["price", "discount"]),
  unitPrice: decimal.nullable().openapi({
    description: "A price rule: the unit price in `currency`.",
  }),
  currency: z.string().length(3).nullable(),
  discountPercent: decimal.nullable().openapi({
    description: "A discount rule: the percent off the price list's price.",
  }),
};

export const createPricingRuleBody = z
  .object({
    ...ruleFields,
    active: ruleFields.active.optional(),
    priority: ruleFields.priority.optional(),
    customerId: ruleFields.customerId.optional(),
    customerType: ruleFields.customerType.optional(),
    itemId: ruleFields.itemId.optional(),
    itemCategoryId: ruleFields.itemCategoryId.optional(),
    minQuantity: ruleFields.minQuantity.optional(),
    validFrom: ruleFields.validFrom.optional(),
    validTo: ruleFields.validTo.optional(),
    unitPrice: ruleFields.unitPrice.optional(),
    currency: ruleFields.currency.optional(),
    discountPercent: ruleFields.discountPercent.optional(),
  })
  .openapi("CreatePricingRuleRequest");

export const updatePricingRuleBody = z
  .object(
    Object.fromEntries(
      Object.entries(ruleFields).map(([key, schema]) => [
        key,
        schema.optional(),
      ]),
    ) as {
      [K in keyof typeof ruleFields]: z.ZodOptional<(typeof ruleFields)[K]>;
    },
  )
  .openapi("UpdatePricingRuleRequest");

const ref = z.object({ id: z.string(), name: z.string() });

export const pricingRuleSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    active: z.boolean(),
    priority: z.number().int(),
    customer: ref.nullable(),
    customerType: z.string().nullable(),
    item: z
      .object({ id: z.string(), number: z.string(), name: z.string() })
      .nullable(),
    itemCategory: ref.nullable(),
    minQuantity: z.string().nullable(),
    validFrom: z.string().nullable(),
    validTo: z.string().nullable(),
    kind: z.enum(["price", "discount"]),
    unitPrice: z.string().nullable(),
    currency: z.string().nullable(),
    discountPercent: z.string().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("PricingRule");

export const pricingRuleListSchema = z
  .array(pricingRuleSchema)
  .openapi("PricingRuleList");

export const deletedPricingRuleSchema = z
  .object({ id: z.string() })
  .openapi("DeletedPricingRule");

export const quoteCostBody = z
  .object({
    lineId: z.string().nullable().optional().openapi({
      description: "One line; left out: every line of goods.",
    }),
    markupPercent: decimal.nullable().optional().openapi({
      description:
        "Cost plus this percent becomes each quantity's price. Left out (and no markups): prices stay, except those made by a markup before, which follow the new cost with the markups they had.",
      example: "35",
    }),
    markups: z
      .object({
        material: decimal,
        operations: decimal,
        outside: decimal,
      })
      .strict()
      .nullable()
      .optional()
      .openapi({
        description:
          "Instead of markupPercent: a percent on each part of the cost. Operations are people, machines and overhead. Each quantity's price becomes the parts plus their markups.",
        example: { material: "20", operations: "40", outside: "10" },
      }),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("QuoteCostRollupRequest");

export const quoteCostResultSchema = z
  .object({
    updated: z.number().int().openapi({
      description: "Quantities whose cost was written.",
    }),
    missingCosts: z.array(z.string()).openapi({
      description: "Items with no cost to roll up from.",
    }),
    missingRates: z.array(z.string()).openapi({
      description:
        "Operations with time and no rate, or outside work with no supplier price.",
    }),
  })
  .openapi("QuoteCostRollupResult");
