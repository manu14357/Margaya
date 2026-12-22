import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  RiskBand,
  RiskKind,
  RiskStatus,
  RiskTargetType,
} from "@/fetchers/quality/risks";

export const RISK_STATUSES: readonly RiskStatus[] = [
  "open",
  "mitigating",
  "accepted",
  "closed",
];
export const RISK_BANDS: readonly RiskBand[] = ["high", "medium", "low"];
export const RISK_KINDS: readonly RiskKind[] = ["risk", "opportunity"];
export const RISK_TARGETS: readonly RiskTargetType[] = [
  "none",
  "item",
  "supplier",
  "work_center",
  "project",
];

/** Static keys for the words of the risk register. */
export function useRiskLabels() {
  const { t } = useTranslation();
  return {
    status: {
      open: t("quality:risks.statuses.open"),
      mitigating: t("quality:risks.statuses.mitigating"),
      accepted: t("quality:risks.statuses.accepted"),
      closed: t("quality:risks.statuses.closed"),
    } satisfies Record<RiskStatus, string>,
    band: {
      low: t("quality:risks.bands.low"),
      medium: t("quality:risks.bands.medium"),
      high: t("quality:risks.bands.high"),
    } satisfies Record<RiskBand, string>,
    target: {
      none: t("quality:risks.targets.none"),
      item: t("quality:risks.targets.item"),
      supplier: t("quality:risks.targets.supplier"),
      work_center: t("quality:risks.targets.workCenter"),
      project: t("quality:risks.targets.project"),
    } satisfies Record<RiskTargetType, string>,
    /** 1 to 5, in words. */
    likelihood: [
      t("quality:risks.likelihoods.one"),
      t("quality:risks.likelihoods.two"),
      t("quality:risks.likelihoods.three"),
      t("quality:risks.likelihoods.four"),
      t("quality:risks.likelihoods.five"),
    ],
    severity: [
      t("quality:risks.severities.one"),
      t("quality:risks.severities.two"),
      t("quality:risks.severities.three"),
      t("quality:risks.severities.four"),
      t("quality:risks.severities.five"),
    ],
    type: {
      risk: t("quality:risks.types.risk"),
      opportunity: t("quality:risks.types.opportunity"),
    } satisfies Record<RiskKind, string>,
    /** An opportunity's second score: 1 to 5, in words. */
    benefit: [
      t("quality:risks.benefits.one"),
      t("quality:risks.benefits.two"),
      t("quality:risks.benefits.three"),
      t("quality:risks.benefits.four"),
      t("quality:risks.benefits.five"),
    ],
    kind: {
      design: t("quality:fmea.kinds.design"),
      process: t("quality:fmea.kinds.process"),
    },
  };
}

const BAND_VARIANT = {
  risk: { low: "success", medium: "warning", high: "error" },
  // A big opportunity is good news, not a warning.
  opportunity: { low: "secondary", medium: "info", high: "success" },
} as const;

/** The score and its band in words: "High · 20", "Opportunity · High · 20". */
export function RiskBandChip({
  band,
  score,
  kind = "risk",
}: {
  band: RiskBand;
  score: number;
  kind?: RiskKind;
}) {
  const labels = useRiskLabels();
  return (
    <Badge variant={BAND_VARIANT[kind][band]} className="tabular-nums">
      {kind === "opportunity" && `${labels.type.opportunity} · `}
      {labels.band[band]} · {score}
    </Badge>
  );
}

/** The second score's name and words: severity, or an opportunity's benefit. */
export function useImpactScale(kind: RiskKind) {
  const { t } = useTranslation();
  const labels = useRiskLabels();
  return kind === "opportunity"
    ? { label: t("quality:risks.fields.benefit"), words: labels.benefit }
    : { label: t("quality:risks.fields.severity"), words: labels.severity };
}

/** A score from 1 up to the number of `words`, e.g. "4 · Likely". */
export function ScoreSelect({
  id,
  value,
  words,
  disabled,
  onChange,
  size = "default",
}: {
  id?: string;
  value: number;
  words: readonly string[];
  disabled?: boolean;
  onChange: (value: number) => void;
  size?: "sm" | "default";
}) {
  const text = (score: number) => `${score} · ${words[score - 1] ?? ""}`;
  return (
    <Select
      value={String(value)}
      disabled={disabled}
      onValueChange={(next) => next && onChange(Number(next))}
    >
      <SelectTrigger
        id={id}
        size={size}
        className={size === "sm" ? "h-8 w-full min-w-0 text-sm sm:h-7" : ""}
      >
        <SelectValue>{text(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {words.map((word, index) => (
          <SelectItem key={word} value={String(index + 1)}>
            {text(index + 1)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
