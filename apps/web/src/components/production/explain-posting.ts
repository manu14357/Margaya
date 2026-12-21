import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { type PostingProblem, readPreflight } from "@/lib/posting/preflight";
import { useDescribeFloorProblem } from "./floor-ui";
import { useOrderError } from "./order-ui";

/**
 * Why a posting was refused, in one text: each problem in the floor's words,
 * and how to go ahead when they only warn. `about` names the record a
 * problem is about, for a posting over several.
 */
export function useExplainPosting(
  about?: (problem: PostingProblem) => string | null | undefined,
) {
  const { t } = useTranslation();
  const describe = useDescribeFloorProblem();
  const orderError = useOrderError();
  return useCallback(
    (caught: unknown): string => {
      const preflight = readPreflight(caught);
      if (!preflight || preflight.problems.length === 0) {
        return orderError(caught);
      }
      const texts = preflight.problems.map((problem) => {
        const name = about?.(problem);
        return name ? `${name}: ${describe(problem)}` : describe(problem);
      });
      if (preflight.kind === "warnings") {
        texts.push(t("production:batches.confirmWarnings"));
      }
      return [...new Set(texts)].join(" ");
    },
    [about, describe, orderError, t],
  );
}
