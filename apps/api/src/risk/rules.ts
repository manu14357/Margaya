// Pure scoring rules of the risk register and FMEA.

export type RiskBand = "low" | "medium" | "high";

/** Likelihood x severity, each 1-5. */
export function riskScore(likelihood: number, severity: number): number {
  return likelihood * severity;
}

/** 1-4 low, 5-12 medium, 15-25 high. */
export function riskBand(score: number): RiskBand {
  if (score <= 4) return "low";
  if (score <= 12) return "medium";
  return "high";
}

/** An open risk whose review day has passed (the day itself is not late). */
export function isReviewOverdue(
  reviewDate: string | null,
  status: string,
  today: string,
): boolean {
  return reviewDate !== null && status !== "closed" && reviewDate < today;
}

/** Severity x occurrence x detection, each 1-10. */
export function rpn(severity: number, occurrence: number, detection: number) {
  return severity * occurrence * detection;
}

/** The revised RPN once all three revised scores are given, else null. */
export function revisedRpn(row: {
  revisedSeverity: number | null;
  revisedOccurrence: number | null;
  revisedDetection: number | null;
}): number | null {
  const { revisedSeverity: s, revisedOccurrence: o, revisedDetection: d } = row;
  return s !== null && o !== null && d !== null ? rpn(s, o, d) : null;
}

/** An RPN of 200 or more, or a severity of 9-10, needs action first. */
export function needsAction(severity: number, value: number): boolean {
  return severity >= 9 || value >= 200;
}
