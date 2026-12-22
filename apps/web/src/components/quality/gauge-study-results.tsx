import { useTranslation } from "react-i18next";
import type { GaugeStudyResults } from "@/fetchers/quality/gauge-studies";
import { formatNumber } from "@/lib/format";
import { percentText, VerdictBadge } from "./gauge-studies-section";

// The worked-out results of a gauge R&R study: the verdict line, the
// variation table, the operators' averages and, for ANOVA, its table.

type Component = keyof GaugeStudyResults["sd"];

const COMPONENT_KEYS: Record<Component, string> = {
  repeatability: "quality:msa.component.repeatability",
  reproducibility: "quality:msa.component.reproducibility",
  interaction: "quality:msa.component.interaction",
  grr: "quality:msa.component.grr",
  partVariation: "quality:msa.component.partVariation",
  totalVariation: "quality:msa.component.totalVariation",
};

const SOURCE_KEYS = {
  parts: "quality:msa.anovaSource.parts",
  operators: "quality:msa.anovaSource.operators",
  interaction: "quality:msa.anovaSource.interaction",
  repeatability: "quality:msa.anovaSource.repeatability",
  total: "quality:msa.anovaSource.total",
} as const;

const TH = "px-2 py-1.5 font-medium";
const TD = "px-2 py-1.5 tabular-nums";

const sig = (value: number) =>
  formatNumber(value, { maximumSignificantDigits: 5 });
const pct = (value: number | null | undefined) =>
  value === null || value === undefined ? "–" : percentText(value);

export function GaugeStudyResultsView({
  results,
  operators,
  unit,
}: {
  results: GaugeStudyResults;
  operators: string[];
  unit: string | null;
}) {
  const { t } = useTranslation();
  const rows: Component[] = [
    "repeatability",
    "reproducibility",
    ...(results.sd.interaction !== null && results.sd.interaction > 0
      ? (["interaction"] as const)
      : []),
    "grr",
    "partVariation",
    "totalVariation",
  ];
  const share = (
    table: GaugeStudyResults["percentOfStudy"] | null,
    key: Component,
  ) =>
    key === "totalVariation" ? (table ? 100 : null) : (table?.[key] ?? null);
  const tolerance = results.percentOfTolerance;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5">
        {results.grrPercent !== null && results.verdict ? (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-medium text-sm">
                {results.basis === "tolerance"
                  ? t("quality:msa.grrOfTolerance", {
                      percent: formatNumber(results.grrPercent, {
                        maximumFractionDigits: 1,
                        minimumFractionDigits: 1,
                      }),
                    })
                  : t("quality:msa.grrOfStudy", {
                      percent: formatNumber(results.grrPercent, {
                        maximumFractionDigits: 1,
                        minimumFractionDigits: 1,
                      }),
                    })}
              </span>
              <VerdictBadge verdict={results.verdict} />
            </div>
            {results.ndc !== null && (
              <p className="text-sm">
                {t("quality:msa.ndcLong", { count: results.ndc })}
                <span className="text-muted-foreground">
                  {" "}
                  · {t("quality:msa.ndcHint")}
                </span>
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              {t("quality:msa.verdictHint")}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t("quality:msa.noVerdict")}
          </p>
        )}
      </div>

      <div className="overflow-x-auto rounded-md border border-border/80">
        <table className="w-full min-w-[30rem] text-xs">
          <caption className="sr-only">{t("quality:msa.results")}</caption>
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th scope="col" className={`${TH} text-start`}>
                {t("quality:msa.source")}
              </th>
              <th scope="col" className={`${TH} text-end`}>
                {unit
                  ? `${t("quality:msa.sd")} (${unit})`
                  : t("quality:msa.sd")}
              </th>
              <th scope="col" className={`${TH} text-end`}>
                {t("quality:msa.percentStudy")}
              </th>
              {tolerance && (
                <th scope="col" className={`${TH} text-end`}>
                  {t("quality:msa.percentTolerance")}
                </th>
              )}
              <th scope="col" className={`${TH} text-end`}>
                {t("quality:msa.contribution")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.map((key) => (
              <tr
                key={key}
                className={
                  key === "grr" ? "bg-muted/30 font-medium" : undefined
                }
              >
                <th scope="row" className={`${TH} text-start`}>
                  {t(COMPONENT_KEYS[key])}
                </th>
                <td className={`${TD} text-end`}>
                  {sig(results.sd[key] ?? 0)}
                </td>
                <td className={`${TD} text-end`}>
                  {pct(share(results.percentOfStudy, key))}
                </td>
                {tolerance && (
                  <td className={`${TD} text-end`}>
                    {key === "totalVariation"
                      ? "–"
                      : pct(share(tolerance, key))}
                  </td>
                )}
                <td className={`${TD} text-end`}>
                  {pct(share(results.contribution, key))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="font-medium text-muted-foreground text-xs">
          {t("quality:msa.byOperator")}
        </h3>
        <div className="overflow-x-auto rounded-md border border-border/80">
          <table className="w-full min-w-[18rem] text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th scope="col" className={`${TH} text-start`}>
                  {t("quality:msa.operator")}
                </th>
                <th scope="col" className={`${TH} text-end`}>
                  {t("quality:msa.average")}
                </th>
                <th scope="col" className={`${TH} text-end`}>
                  {t("quality:msa.averageRange")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {results.operators.map((operator, index) => (
                <tr key={operators[index] ?? index}>
                  <th scope="row" className={`${TH} text-start`}>
                    {operators[index] ?? index + 1}
                  </th>
                  <td className={`${TD} text-end`}>{sig(operator.average)}</td>
                  <td className={`${TD} text-end`}>
                    {sig(operator.averageRange)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {results.anova && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <h3 className="font-medium text-muted-foreground text-xs">
            {t("quality:msa.anova")}
          </h3>
          <div className="overflow-x-auto rounded-md border border-border/80">
            <table className="w-full min-w-[28rem] text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th scope="col" className={`${TH} text-start`}>
                    {t("quality:msa.source")}
                  </th>
                  <th scope="col" className={`${TH} text-end`}>
                    {t("quality:msa.df")}
                  </th>
                  <th scope="col" className={`${TH} text-end`}>
                    {t("quality:msa.ss")}
                  </th>
                  <th scope="col" className={`${TH} text-end`}>
                    {t("quality:msa.ms")}
                  </th>
                  <th scope="col" className={`${TH} text-end`}>
                    {t("quality:msa.f")}
                  </th>
                  <th scope="col" className={`${TH} text-end`}>
                    {t("quality:msa.p")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {results.anova.rows.map((row) => (
                  <tr key={row.source}>
                    <th scope="row" className={`${TH} text-start`}>
                      {t(SOURCE_KEYS[row.source])}
                    </th>
                    <td className={`${TD} text-end`}>{row.df}</td>
                    <td className={`${TD} text-end`}>{sig(row.ss)}</td>
                    <td className={`${TD} text-end`}>
                      {row.ms === null ? "" : sig(row.ms)}
                    </td>
                    <td className={`${TD} text-end`}>
                      {row.f === null ? "" : sig(row.f)}
                    </td>
                    <td className={`${TD} text-end`}>
                      {row.p === null
                        ? ""
                        : row.p < 0.001
                          ? `< ${formatNumber(0.001, { maximumFractionDigits: 3 })}`
                          : formatNumber(row.p, { maximumFractionDigits: 3 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground text-xs">
            {results.anova.interactionPooled
              ? t("quality:msa.pooled")
              : t("quality:msa.notPooled")}
          </p>
        </div>
      )}
    </div>
  );
}
