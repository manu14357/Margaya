import type { CreateFmeaRowInput } from "@/fetchers/quality/risks";

/** A failure mode as it is typed; empty texts are saved as none. */
export type RowDraft = {
  failureMode: string;
  effect: string | null;
  cause: string | null;
  currentControls: string | null;
  recommendedAction: string | null;
  severity: number;
  occurrence: number;
  detection: number;
  revisedSeverity: number | null;
  revisedOccurrence: number | null;
  revisedDetection: number | null;
};

export const emptyRow = (): RowDraft => ({
  failureMode: "",
  effect: null,
  cause: null,
  currentControls: null,
  recommendedAction: null,
  severity: 5,
  occurrence: 5,
  detection: 5,
  revisedSeverity: null,
  revisedOccurrence: null,
  revisedDetection: null,
});

/** The same rule as the API: an RPN of 200 or more, or a severity of 9-10. */
export const needsAction = (severity: number, rpn: number) =>
  severity >= 9 || rpn >= 200;

/** What a saved row sends: its own fields only, trimmed. */
export function rowInput(draft: RowDraft): CreateFmeaRowInput {
  const text = (value: string | null) => value?.trim() || null;
  return {
    failureMode: draft.failureMode.trim(),
    effect: text(draft.effect),
    cause: text(draft.cause),
    currentControls: text(draft.currentControls),
    recommendedAction: text(draft.recommendedAction),
    severity: draft.severity,
    occurrence: draft.occurrence,
    detection: draft.detection,
    revisedSeverity: draft.revisedSeverity,
    revisedOccurrence: draft.revisedOccurrence,
    revisedDetection: draft.revisedDetection,
  };
}
