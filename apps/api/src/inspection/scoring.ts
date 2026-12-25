import type {
  InspectionAnswerValues,
  InspectionItem,
  InspectionOutcome,
  InspectionSection,
} from "./types";

// Pure rules of an inspection: what each answer means, the score, the
// outcome and what still blocks completion. No database here, so the web
// and the tests can reason about the same rules.

/** pass / fail for graded items, answered for text and photo, or none. */
export type ItemState = "pass" | "fail" | "na" | "answered" | "unanswered";

export function itemsOf(sections: readonly InspectionSection[]) {
  return sections.flatMap((section) => section.items);
}

export function isGraded(item: Pick<InspectionItem, "kind">) {
  return item.kind === "pass_fail" || item.kind === "number";
}

/** Decimal places a finite number is written with (1e-7 counts as 7). */
function decimalsOf(value: number): number {
  const text = String(Math.abs(value)).toLowerCase();
  const [mantissa = "", exponent] = text.split("e");
  const fraction = mantissa.split(".")[1]?.length ?? 0;
  return Math.max(0, fraction - (exponent ? Number(exponent) : 0));
}

/**
 * The accepted band of a nominal ± tolerance characteristic: nominal minus
 * tolMinus to nominal plus tolPlus, rounded to the most precise number the
 * spec states, so 0.8 - 0.1 is 0.7 and not 0.7000000000000001.
 */
export function toleranceLimits(
  nominal: number,
  tolPlus: number,
  tolMinus: number,
): { min: number; max: number } {
  const decimals = Math.min(
    15,
    Math.max(decimalsOf(nominal), decimalsOf(tolPlus), decimalsOf(tolMinus)),
  );
  const round = (value: number) => Number(value.toFixed(decimals));
  return {
    min: round(nominal - Math.abs(tolMinus)),
    max: round(nominal + Math.abs(tolPlus)),
  };
}

/** Whether a number is inside the item's limits (inclusive). */
export function withinLimits(
  item: Pick<InspectionItem, "min" | "max">,
  value: number,
): boolean {
  if (item.min !== null && value < item.min) return false;
  if (item.max !== null && value > item.max) return false;
  return true;
}

export function itemState(
  item: InspectionItem,
  answer: Partial<InspectionAnswerValues> | undefined,
): ItemState {
  if (!answer) return "unanswered";
  switch (item.kind) {
    case "pass_fail":
      return answer.result ?? "unanswered";
    case "number": {
      if (answer.result === "na") return "na";
      const value = answer.numberValue;
      if (value === null || value === undefined || !Number.isFinite(value)) {
        return "unanswered";
      }
      return withinLimits(item, value) ? "pass" : "fail";
    }
    case "text":
      return answer.textValue?.trim() ? "answered" : "unanswered";
    case "photo":
      return (answer.photoIds?.length ?? 0) > 0 ? "answered" : "unanswered";
  }
}

export type RunScore = {
  /** 0-100, or null when no graded item was answered pass or fail. */
  score: number | null;
  outcome: InspectionOutcome;
  criticalFailed: boolean;
  failedCount: number;
  failedItemIds: string[];
};

/**
 * Score: the weight of passed graded items over the weight of passed and
 * failed ones (N/A and unanswered items count for neither). The run fails
 * when a critical item fails, or when the score is below the pass mark.
 */
export function scoreRun(
  sections: readonly InspectionSection[],
  answers: ReadonlyMap<string, Partial<InspectionAnswerValues>>,
  passScore: number,
): RunScore {
  let earned = 0;
  let possible = 0;
  let criticalFailed = false;
  const failedItemIds: string[] = [];
  for (const item of itemsOf(sections)) {
    if (!isGraded(item)) continue;
    const state = itemState(item, answers.get(item.id));
    if (state === "pass") {
      earned += item.weight;
      possible += item.weight;
    } else if (state === "fail") {
      possible += item.weight;
      failedItemIds.push(item.id);
      if (item.critical) criticalFailed = true;
    }
  }
  const score = possible > 0 ? Math.round((earned / possible) * 100) : null;
  // With every graded item weighted 0 the score is unknown: any failure
  // fails the run, as it would at a pass mark of 100.
  const belowMark =
    score === null ? failedItemIds.length > 0 : score < passScore;
  return {
    score,
    outcome: criticalFailed || belowMark ? "fail" : "pass",
    criticalFailed,
    failedCount: failedItemIds.length,
    failedItemIds,
  };
}

export type Blocker = {
  itemId: string;
  reason: "required" | "photo_required";
};

/**
 * What keeps the run from completing: missing answers and missing photos.
 * With only optional items, a run nobody answered would be signed off as
 * passed, so every item counts as missing until one is answered.
 */
export function completionBlockers(
  sections: readonly InspectionSection[],
  answers: ReadonlyMap<string, Partial<InspectionAnswerValues>>,
): Blocker[] {
  const blockers: Blocker[] = [];
  const items = itemsOf(sections);
  const untouched = items.every(
    (item) => itemState(item, answers.get(item.id)) === "unanswered",
  );
  for (const item of items) {
    const answer = answers.get(item.id);
    const state = itemState(item, answer);
    if ((item.required || untouched) && state === "unanswered") {
      blockers.push({ itemId: item.id, reason: "required" });
    } else if (
      item.photoOnFail &&
      state === "fail" &&
      (answer?.photoIds?.length ?? 0) === 0
    ) {
      blockers.push({ itemId: item.id, reason: "photo_required" });
    }
  }
  return blockers;
}

/** Answered items over all items, for a progress bar. */
export function runProgress(
  sections: readonly InspectionSection[],
  answers: ReadonlyMap<string, Partial<InspectionAnswerValues>>,
) {
  const items = itemsOf(sections);
  const answered = items.filter(
    (item) => itemState(item, answers.get(item.id)) !== "unanswered",
  ).length;
  return { answered, total: items.length };
}
