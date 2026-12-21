import { useTranslation } from "react-i18next";
import type {
  Characteristic,
  LotSummary,
  PlanSummary,
} from "@/fetchers/quality/inspection";

export type PlanStatus = PlanSummary["status"];
export type PlanUsage = PlanSummary["usage"];
export type SamplingRule = PlanSummary["samplingRule"];
export type CharacteristicKind = Characteristic["kind"];
export type Frequency = Characteristic["frequency"];
export type LotStatus = LotSummary["status"];
export type LotSource = LotSummary["source"];
export type Severity = LotSummary["severity"];

export const PLAN_USAGES: PlanUsage[] = ["receipt", "operation", "final"];
export const SAMPLING_RULES: SamplingRule[] = [
  "all",
  "first_n",
  "percent",
  "aql",
];
export const CHARACTERISTIC_KINDS: CharacteristicKind[] = [
  "number",
  "pass_fail",
  "choice",
];
export const FREQUENCIES: Frequency[] = [
  "every_lot",
  "every_nth_lot",
  "first_piece",
];
export const AQL_LEVELS = ["I", "II", "III", "S1", "S2", "S3", "S4"] as const;
export const AQL_VALUES = [
  0.065, 0.1, 0.15, 0.25, 0.4, 0.65, 1, 1.5, 2.5, 4, 6.5, 10,
] as const;
export const OPEN_LOT_STATUSES: LotStatus[] = [
  "pending",
  "in_progress",
  "in_review",
];

/** Translated names of the inspection enums, from static keys. */
export function useInspectionLabels() {
  const { t } = useTranslation();
  const planStatus: Record<PlanStatus, string> = {
    draft: t("quality:plans.status.draft"),
    active: t("quality:plans.status.active"),
    archived: t("quality:plans.status.archived"),
  };
  const usage: Record<PlanUsage, string> = {
    receipt: t("quality:plans.usage.receipt"),
    operation: t("quality:plans.usage.operation"),
    final: t("quality:plans.usage.final"),
  };
  const samplingRule: Record<SamplingRule, string> = {
    all: t("quality:plans.sampling.all"),
    first_n: t("quality:plans.sampling.first_n"),
    percent: t("quality:plans.sampling.percent"),
    aql: t("quality:plans.sampling.aql"),
  };
  const kind: Record<CharacteristicKind, string> = {
    number: t("quality:plans.kind.number"),
    pass_fail: t("quality:plans.kind.pass_fail"),
    choice: t("quality:plans.kind.choice"),
  };
  const frequency: Record<Frequency, string> = {
    every_lot: t("quality:plans.frequency.every_lot"),
    every_nth_lot: t("quality:plans.frequency.every_nth_lot"),
    first_piece: t("quality:plans.frequency.first_piece"),
  };
  const lotStatus: Record<LotStatus, string> = {
    pending: t("quality:lots.status.pending"),
    in_progress: t("quality:lots.status.in_progress"),
    in_review: t("quality:lots.status.in_review"),
    accepted: t("quality:lots.status.accepted"),
    rejected: t("quality:lots.status.rejected"),
    cancelled: t("quality:lots.status.cancelled"),
  };
  const source: Record<LotSource, string> = {
    receipt: t("quality:lots.source.receipt"),
    operation: t("quality:lots.source.operation"),
    final: t("quality:lots.source.final"),
    manual: t("quality:lots.source.manual"),
  };
  const severity: Record<Severity, string> = {
    normal: t("quality:lots.severity.normal"),
    tightened: t("quality:lots.severity.tightened"),
    reduced: t("quality:lots.severity.reduced"),
  };
  return {
    planStatus,
    usage,
    samplingRule,
    kind,
    frequency,
    lotStatus,
    source,
    severity,
  };
}

export function planStatusVariant(status: PlanStatus) {
  return status === "active"
    ? ("success" as const)
    : status === "draft"
      ? ("info" as const)
      : ("outline" as const);
}

export function lotStatusVariant(status: LotStatus) {
  switch (status) {
    case "accepted":
      return "success" as const;
    case "rejected":
      return "error" as const;
    case "in_review":
      return "warning" as const;
    case "in_progress":
      return "info" as const;
    default:
      return "outline" as const;
  }
}

/** "9.9 – 10.1 mm", "≥ 9.9", "≤ 10.1", or "" without limits. */
export function limitsText(
  lower: number | null,
  upper: number | null,
  unit: string | null,
): string {
  const tail = unit ? ` ${unit}` : "";
  if (lower !== null && upper !== null) return `${lower} – ${upper}${tail}`;
  if (lower !== null) return `≥ ${lower}${tail}`;
  if (upper !== null) return `≤ ${upper}${tail}`;
  return "";
}

/** A characteristic's reading result while typing (mirrors the API). */
export function readingResult(
  rule: Pick<
    Characteristic,
    "kind" | "lowerLimit" | "upperLimit" | "acceptedChoices"
  >,
  reading: {
    numberValue?: number | null;
    result?: "pass" | "fail" | null;
    choiceValue?: string | null;
  },
): "pass" | "fail" | null {
  if (rule.kind === "number") {
    const value = reading.numberValue;
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return null;
    }
    if (rule.lowerLimit !== null && value < rule.lowerLimit) return "fail";
    if (rule.upperLimit !== null && value > rule.upperLimit) return "fail";
    return "pass";
  }
  if (rule.kind === "pass_fail") return reading.result ?? null;
  const choice = reading.choiceValue?.trim();
  if (!choice) return null;
  return rule.acceptedChoices.includes(choice) ? "pass" : "fail";
}
