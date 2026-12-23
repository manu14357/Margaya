import { useTranslation } from "react-i18next";
import type { PostingProblem } from "@/lib/posting/preflight";
import { useFormatQuantity } from "./quantity";

/**
 * The problems of counting and posting a count in the reader's language;
 * undefined falls back to the server's own sentence.
 */
export function useCountProblemText() {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  return (problem: PostingProblem): string | undefined => {
    const values = problem.values ?? {};
    const text = (key: string) => String(values[key] ?? "");
    switch (problem.code) {
      case "nothing_counted":
        return t("inventory:counts.problems.nothingCounted");
      case "uncounted_lines":
        return t("inventory:counts.problems.uncounted", {
          count: Number(values.count ?? 0),
        });
      case "count_too_large":
        return t("inventory:counts.problems.tooLarge", { max: text("max") });
      case "count_overlap":
        return t("inventory:counts.problems.overlap", {
          count: Number(values.places ?? 0),
          counts: text("counts"),
        });
      case "bin_inactive":
        return t("inventory:counts.problems.binInactive", {
          bin: text("bin"),
        });
      case "negative_stock":
        return t("inventory:counts.problems.short", {
          item: text("item"),
          bin: text("bin") || t("inventory:counts.noBin"),
          onHand: format(text("onHand") || "0", text("unit")),
          needed: format(text("needed") || "0", text("unit")),
        });
      default:
        return undefined;
    }
  };
}
