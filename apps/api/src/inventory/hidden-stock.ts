import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  assertPreflight,
  type PostingProblem,
  preflightResultSchema,
} from "../utils/posting";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";

// Refusals and warnings that say how much stock there is, worded for someone
// who may not know: asking for far too much would otherwise answer with what
// a place holds. The problem itself stays, with its code, item and place.

type Values = NonNullable<PostingProblem["values"]>;

const amount = (values: Values, key: string) =>
  `${values[key] ?? ""} ${values.unit ?? ""}`.trim();

const STOCK_PROBLEMS: Record<
  string,
  { hide: readonly string[]; text: (values: Values) => string }
> = {
  negative_stock: {
    hide: ["onHand"],
    text: () => "not enough stock there.",
  },
  inspection_hold: {
    hide: ["held"],
    text: () => "some of it waits for inspection.",
  },
  material_short: {
    hide: ["free", "available"],
    text: (values) =>
      `${amount(values, "needed")} needed, not enough is free at this site.`,
  },
};

/**
 * The problems without the stock they speak of. `split`: the server chose the
 * places, so the amount asked of one place tells what the others hold, and
 * goes too.
 */
export function hideStock(
  problems: readonly PostingProblem[],
  { split = false } = {},
): PostingProblem[] {
  return problems.map((problem) => {
    const secret = STOCK_PROBLEMS[problem.code];
    if (!secret) return problem;
    const values = { ...problem.values };
    for (const key of secret.hide) values[key] = null;
    if (split && problem.code === "negative_stock") values.needed = null;
    const { item, lot, bin } = values;
    return {
      ...problem,
      message: `${item ?? ""}${lot ? `, lot ${lot}` : ""}${bin ? ` in ${bin}` : ""}: ${secret.text(values)}`,
      values,
    };
  });
}

/**
 * The same refusal without the stock it speaks of, or null when `error` is
 * none or names no stock.
 */
export async function withoutStock(
  error: unknown,
  options?: Parameters<typeof hideStock>[1],
): Promise<HTTPException | null> {
  if (!(error instanceof HTTPException) || !error.res) return null;
  const answer = preflightResultSchema.safeParse(
    await error.res
      .clone()
      .json()
      .catch(() => null),
  );
  if (
    !answer.success ||
    !answer.data.problems.some((problem) => problem.code in STOCK_PROBLEMS)
  ) {
    return null;
  }
  try {
    assertPreflight(hideStock(answer.data.problems, options));
  } catch (refusal) {
    if (refusal instanceof HTTPException) return refusal;
  }
  return null;
}

export const mayReadStock = (c: Context) =>
  hasWorkspacePermission(c, { stock: ["read"] });

/**
 * Runs an action of another app that moves stock on the way. Without
 * stock:read its refusals don't say how much there is.
 */
export async function hidingStock<Result>(
  c: Context,
  run: () => Promise<Result>,
): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    const hidden = await withoutStock(error, { split: true });
    throw hidden && !(await mayReadStock(c)) ? hidden : error;
  }
}
