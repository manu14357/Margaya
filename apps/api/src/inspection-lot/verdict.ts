// Pure rules of an inspection lot: what a reading means, which
// characteristics a lot checks and on how many samples, and whether the
// readings accept or reject the lot. No database here, so every rule is
// unit-tested on its own.

export type CharacteristicRule = {
  id: string;
  kind: "number" | "pass_fail" | "choice";
  lowerLimit: number | null;
  upperLimit: number | null;
  acceptedChoices: readonly string[];
  frequency: "every_lot" | "every_nth_lot" | "first_piece";
  frequencyN: number | null;
  critical: boolean;
};

export type Reading = {
  numberValue?: number | null;
  result?: "pass" | "fail" | null;
  choiceValue?: string | null;
};

/**
 * The result of one reading, or null while nothing is recorded. Limits are
 * inclusive; a number with no limits passes.
 */
export function readingResult(
  rule: Pick<
    CharacteristicRule,
    "kind" | "lowerLimit" | "upperLimit" | "acceptedChoices"
  >,
  reading: Reading,
): "pass" | "fail" | null {
  switch (rule.kind) {
    case "number": {
      const value = reading.numberValue;
      if (value === null || value === undefined || !Number.isFinite(value)) {
        return null;
      }
      if (rule.lowerLimit !== null && value < rule.lowerLimit) return "fail";
      if (rule.upperLimit !== null && value > rule.upperLimit) return "fail";
      return "pass";
    }
    case "pass_fail":
      return reading.result ?? null;
    case "choice": {
      const value = reading.choiceValue?.trim();
      if (!value) return null;
      return rule.acceptedChoices.includes(value) ? "pass" : "fail";
    }
  }
}

/**
 * Each characteristic's own sample size in a lot: the lot's sample, one
 * for a first-piece check, and none when an every-Nth characteristic skips
 * this lot. `lotIndex` is the lot's place among its family's lots from the
 * same supplier, the first being 1.
 */
export function characteristicSamples(
  rules: readonly Pick<CharacteristicRule, "id" | "frequency" | "frequencyN">[],
  sampleSize: number,
  lotIndex: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const rule of rules) {
    if (rule.frequency === "first_piece") {
      out[rule.id] = 1;
    } else if (rule.frequency === "every_nth_lot") {
      const n = Math.max(2, rule.frequencyN ?? 2);
      if ((lotIndex - 1) % n === 0) out[rule.id] = sampleSize;
    } else {
      out[rule.id] = sampleSize;
    }
  }
  return out;
}

export type CharacteristicTally = {
  id: string;
  samples: number;
  recorded: number;
  failed: number;
};

export type LotVerdict = {
  /** Every sample of every checked characteristic has a reading. */
  complete: boolean;
  /** What the readings say: accept, reject, or null while undecided. */
  suggestion: "accepted" | "rejected" | null;
  tallies: CharacteristicTally[];
  /** Characteristics whose failures reject the lot. */
  rejectedBy: string[];
};

/**
 * Counts failures per characteristic. A lot is rejected once a
 * characteristic reaches the reject number, or a critical one fails at all;
 * it is accepted once every reading is in and none did.
 */
export function lotVerdict(input: {
  rules: readonly Pick<CharacteristicRule, "id" | "critical">[];
  samples: Readonly<Record<string, number>>;
  results: readonly {
    characteristicId: string;
    sampleIndex: number;
    result: "pass" | "fail" | null;
  }[];
  rejectNumber: number;
}): LotVerdict {
  const tallies: CharacteristicTally[] = [];
  const rejectedBy: string[] = [];
  let complete = true;
  for (const rule of input.rules) {
    const samples = input.samples[rule.id];
    if (!samples) continue;
    const mine = input.results.filter(
      (entry) =>
        entry.characteristicId === rule.id &&
        entry.sampleIndex >= 1 &&
        entry.sampleIndex <= samples &&
        entry.result !== null,
    );
    const failed = mine.filter((entry) => entry.result === "fail").length;
    tallies.push({ id: rule.id, samples, recorded: mine.length, failed });
    if (mine.length < samples) complete = false;
    if ((rule.critical && failed > 0) || failed >= input.rejectNumber) {
      rejectedBy.push(rule.id);
    }
  }
  let suggestion: LotVerdict["suggestion"] = null;
  if (rejectedBy.length > 0) suggestion = "rejected";
  else if (complete && tallies.length > 0) suggestion = "accepted";
  return { complete, suggestion, tallies, rejectedBy };
}

/**
 * Who may review a lot: someone who neither recorded a reading in it nor
 * decided it.
 */
export function mayReview(
  reviewerId: string,
  lot: { decidedBy: string | null },
  recorders: readonly (string | null)[],
): boolean {
  if (lot.decidedBy === reviewerId) return false;
  return !recorders.includes(reviewerId);
}
