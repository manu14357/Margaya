import {
  answerMap,
  loadAnswers,
  loadRun,
  runSections,
} from "../inspection/queries";
import { itemState } from "../inspection/scoring";

/**
 * The failed items of a run, as an NCR's affected material lines: the
 * item's label and, for a number item, the value against its range.
 */
export async function failedItemsOf(runId: string) {
  const { run } = await loadRun(runId);
  const { sections } = await runSections(run);
  const answers = answerMap(await loadAnswers(runId));
  const out: { label: string; detail: string | null }[] = [];
  for (const item of sections.flatMap((section) => section.items)) {
    const answer = answers.get(item.id);
    if (!answer || itemState(item, answer) !== "fail") continue;
    let detail: string | null = null;
    if (item.kind === "number" && answer.numberValue !== null) {
      const unit = item.unit ? ` ${item.unit}` : "";
      const range =
        item.nominal !== undefined && item.nominal !== null
          ? ` (${item.nominal} +${item.tolPlus ?? 0}/-${item.tolMinus ?? 0}${unit})`
          : item.min !== null || item.max !== null
            ? ` (${item.min ?? "…"} – ${item.max ?? "…"}${unit})`
            : "";
      detail = `${answer.numberValue}${unit}${range}`;
    } else if (answer.comment) {
      detail = answer.comment;
    }
    out.push({ label: item.label, detail });
  }
  return out;
}
