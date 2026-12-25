import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import type { WithinToleranceMode } from "../database/schema";
import type { PostingProblem } from "../utils/posting";

// The over-quantity rule of the guard-rule engine: more than a source line
// asks for. Pure, so shipping and receiving answer the same way: over the
// tolerance is always blocked, within it the workspace's setting decides
// between a warning to acknowledge and silence.

export type OverQuantityInput = {
  /** "over_shipment" or "over_receipt". */
  code: string;
  /** What the problem is about: an item label or a line's text. */
  label: string;
  unitCode?: string | null;
  /** What the source line asks for. */
  ordered: string;
  /** Posted on it before, voids left out. */
  alreadyPosted: string;
  quantity: string;
  /** 0 to 100, as text. */
  tolerancePct: string;
  withinTolerance: WithinToleranceMode;
  target?: PostingProblem["target"];
};

export function overQuantityProblem(
  input: OverQuantityInput,
): PostingProblem | null {
  const total = addDecimal(input.alreadyPosted, input.quantity);
  // As stored it has all its places ("10.000000").
  const ordered = roundDecimal(input.ordered);
  if (compareDecimal(total, input.ordered) <= 0) return null;
  const limit = addDecimal(
    input.ordered,
    divideDecimal(multiplyDecimal(input.ordered, input.tolerancePct), "100"),
  );
  const over = compareDecimal(total, limit) > 0;
  if (!over && input.withinTolerance === "silent") return null;
  const unit = input.unitCode ? ` ${input.unitCode}` : "";
  return {
    code: input.code,
    severity: over ? "block" : "warn",
    message: `${input.label}: ${total}${unit} in total, ${ordered}${unit} ordered${over && compareDecimal(input.tolerancePct, "0") > 0 ? `, ${limit}${unit} at most with the tolerance` : ""}.`,
    values: {
      item: input.label,
      total,
      ordered,
      limit,
      unit: input.unitCode ?? null,
    },
    target: input.target ?? null,
  };
}
