import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";

// Pricing rules and the quote cost roll-up. A rule holds a
// price, so only pricing_rule:read sees them; the roll-up writes costs and
// needs cost:read too.

const finance = () => client.finance.workspace[":workspaceId"];
const rules = () => finance()["pricing-rules"];
const one = () => rules()[":pricingRuleId"];
const rollUp = () => finance().quotes[":quoteId"]["cost-rollup"];

export type PricingRule = InferResponseType<
  ReturnType<typeof rules>["$get"],
  200
>[number];
export type CreatePricingRuleInput = InferRequestType<
  ReturnType<typeof rules>["$post"]
>["json"];
export type UpdatePricingRuleInput = InferRequestType<
  ReturnType<typeof one>["$patch"]
>["json"];
export type QuoteCostInput = InferRequestType<
  ReturnType<typeof rollUp>["$post"]
>["json"];
export type QuoteCostResult = InferResponseType<
  ReturnType<typeof rollUp>["$post"],
  200
>;

export async function listPricingRules(workspaceId: string) {
  return json<PricingRule[]>(await rules().$get({ param: { workspaceId } }));
}

export async function createPricingRule(
  workspaceId: string,
  input: CreatePricingRuleInput,
) {
  return json<PricingRule>(
    await rules().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updatePricingRule(
  workspaceId: string,
  pricingRuleId: string,
  input: UpdatePricingRuleInput,
) {
  return json<PricingRule>(
    await one().$patch({ param: { workspaceId, pricingRuleId }, json: input }),
  );
}

export async function deletePricingRule(
  workspaceId: string,
  pricingRuleId: string,
) {
  return json<{ id: string }>(
    await one().$delete({ param: { workspaceId, pricingRuleId } }),
  );
}

export async function rollUpQuoteCost(
  param: { workspaceId: string; quoteId: string },
  input: QuoteCostInput,
) {
  return json<QuoteCostResult>(await rollUp().$post({ param, json: input }));
}

export type PriceTrace =
  | { kind: "price"; rule: string }
  | { kind: "discount"; rule: string; percent: string; list: string | null };

/** A line's stored trace; null for none, or one this version can't read. */
export function readPriceTrace(
  value: string | null | undefined,
): PriceTrace | null {
  if (!value) return null;
  try {
    const trace = JSON.parse(value) as Partial<
      Record<"kind" | "rule" | "percent" | "list", unknown>
    > | null;
    if (typeof trace?.rule !== "string") return null;
    if (trace.kind === "price") return { kind: "price", rule: trace.rule };
    if (trace.kind === "discount" && typeof trace.percent === "string") {
      return {
        kind: "discount",
        rule: trace.rule,
        percent: trace.percent,
        list: typeof trace.list === "string" ? trace.list : null,
      };
    }
  } catch {
    // Not ours to read.
  }
  return null;
}
