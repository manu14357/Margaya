import { Link } from "@tanstack/react-router";
import { ArrowLeft, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Explain } from "@/components/ai-plant/explanation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { explainChart } from "@/fetchers/ai/plant";
import type {
  SpcAnalysis,
  SpcChart,
  SpcPoint,
} from "@/fetchers/quality/analysis";
import { useSpcChart } from "@/hooks/queries/quality/use-analysis";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { FilterSelect, ListToolbar } from "../quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import { MetaLine, QualitySection, SectionList } from "../quality-ui";
import {
  ControlChart,
  type ControlChartPoint,
  ControlMarker,
} from "./control-chart";
import { capabilityLevel, readingDecimals } from "./control-layout";

const LOT_CHOICES = ["25", "50", "100", "200"] as const;
type LotChoice = (typeof LOT_CHOICES)[number];
const TWO_DECIMALS = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
} as const;

/** One characteristic's control charts, its capability and its numbers. */
export function SpcView({
  workspaceId,
  familyId,
  characteristicKey,
  onBack,
}: {
  workspaceId: string;
  familyId: string;
  characteristicKey: string;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [lots, setLots] = useState<LotChoice>("50");
  const chart = useSpcChart(workspaceId, {
    familyId,
    key: characteristicKey,
    lots: Number(lots),
  });
  const gone = chart.error instanceof HttpError && chart.error.status === 404;
  const data = chart.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Button variant="ghost" size="xs" className="gap-1" onClick={onBack}>
          <ArrowLeft aria-hidden className="size-3 rtl:rotate-180" />
          {t("quality:spc.back")}
        </Button>
        <div className="ms-auto">
          <FilterSelect<LotChoice>
            label={t("quality:spc.lots")}
            value={lots}
            onChange={setLots}
            options={LOT_CHOICES.map((value) => ({
              value,
              label: t("quality:spc.newestLots", { count: Number(value) }),
            }))}
          />
        </div>
      </ListToolbar>
      {gone ? (
        <QualityEmpty
          icon={<Info aria-hidden />}
          title={t("quality:spc.goneTitle")}
          description={t("quality:spc.goneDescription")}
        />
      ) : chart.isPending ? (
        <QualityRowsSkeleton />
      ) : !data ? (
        <QualityLoadError onRetry={() => void chart.refetch()} />
      ) : (
        <div
          className={cn(
            "mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-4 transition-opacity md:px-6 md:py-6",
            chart.isPlaceholderData && "opacity-60",
          )}
        >
          <CharacteristicHeader
            workspaceId={workspaceId}
            characteristic={data.characteristic}
          />
          {data.analysis && (
            <Explain
              key={`${familyId}-${characteristicKey}-${lots}`}
              workspaceId={workspaceId}
              app="quality"
              label={t("ai:plant.spc.button")}
              empty={t("ai:plant.spc.empty")}
              run={(locale, signal) =>
                explainChart(
                  workspaceId,
                  {
                    familyId,
                    key: characteristicKey,
                    lots: Number(lots),
                    locale,
                  },
                  signal,
                )
              }
            />
          )}
          {data.analysis ? (
            <Analysis
              workspaceId={workspaceId}
              analysis={data.analysis}
              characteristic={data.characteristic}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("quality:spc.tooFew")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function CharacteristicHeader({
  workspaceId,
  characteristic,
}: {
  workspaceId: string;
  characteristic: SpcChart["characteristic"];
}) {
  return (
    <header className="min-w-0 space-y-1">
      <h2 className="break-words font-semibold text-foreground text-lg leading-6 tracking-tight">
        {characteristic.name}
        {characteristic.unit && (
          <span className="font-normal text-muted-foreground text-sm">
            {` (${characteristic.unit})`}
          </span>
        )}
      </h2>
      <MetaLine
        parts={[
          <Link
            key="plan"
            to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
            params={{ workspaceId, planId: characteristic.planId }}
            className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {`${characteristic.planNumber} · ${characteristic.planName}`}
          </Link>,
          characteristic.itemNumber &&
            `${characteristic.itemNumber} · ${characteristic.itemName}`,
        ]}
      />
    </header>
  );
}

function Analysis({
  workspaceId,
  analysis,
  characteristic,
}: {
  workspaceId: string;
  analysis: SpcAnalysis;
  characteristic: SpcChart["characteristic"];
}) {
  const { t, i18n } = useTranslation();
  const decimals = readingDecimals(analysis.sigma);
  const number = (value: number) =>
    formatNumber(value, { maximumFractionDigits: decimals });
  const single = analysis.chart === "individuals";
  const valueLabel = single
    ? t("quality:spc.reading")
    : t("quality:spc.lotMean");
  const signalTexts = (point: SpcPoint) => ({
    value:
      point.signal === "outside"
        ? t("quality:spc.signal.outside")
        : point.signal === "run"
          ? t("quality:spc.signal.run")
          : null,
    range: point.rangeSignal ? t("quality:spc.signal.range") : null,
  });
  const reasonsOf = (point: SpcPoint) =>
    Object.values(signalTexts(point)).filter((reason) => reason !== null);
  const common = (point: SpcPoint, index: number) => ({
    key: `${point.lotId}-${index}`,
    label: point.lotNumber,
    detail: shortDate(point.at, i18n.language),
  });
  const values = analysis.points.map(
    (point, index): ControlChartPoint => ({
      ...common(point, index),
      value: point.value,
      lower: point.lower,
      upper: point.upper,
      signal: point.signal,
      signalText: signalTexts(point).value,
    }),
  );
  const ranges = analysis.points.map(
    (point, index): ControlChartPoint => ({
      ...common(point, index),
      value: point.range,
      lower: point.rangeLower,
      upper: point.rangeUpper,
      signal: point.rangeSignal ? "outside" : null,
      signalText: signalTexts(point).range,
    }),
  );
  const flagged = analysis.points.filter(
    (point) => point.signal !== null || point.rangeSignal,
  );
  const outside = flagged.some(
    (point) => point.signal === "outside" || point.rangeSignal,
  );
  const run = flagged.some((point) => point.signal === "run");
  const limit = (value: number | null) =>
    value === null
      ? t("quality:spc.noLimit")
      : formatNumber(value, { maximumFractionDigits: 6 });

  return (
    <>
      {!analysis.enough && (
        <Alert variant="info">
          <Info aria-hidden />
          <AlertTitle>{t("quality:spc.fewTitle")}</AlertTitle>
          <AlertDescription>
            {t("quality:spc.fewDescription", { count: analysis.readings })}
          </AlertDescription>
        </Alert>
      )}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Cpk" hint={t("quality:spc.cpkHint")}>
          {analysis.cpk === null
            ? "–"
            : formatNumber(analysis.cpk, TWO_DECIMALS)}
          {analysis.cpk !== null && <CapabilityChip cpk={analysis.cpk} />}
        </Figure>
        <Figure label="Cp" hint={t("quality:spc.cpHint")}>
          {analysis.cp === null ? "–" : formatNumber(analysis.cp, TWO_DECIMALS)}
        </Figure>
        <Figure label={t("quality:spc.mean")}>{number(analysis.mean)}</Figure>
        <Figure label={t("quality:spc.sigma")}>
          {formatNumber(analysis.sigma, { maximumSignificantDigits: 3 })}
        </Figure>
        <Figure label={t("quality:spc.planLimits")}>
          <span className="text-sm">
            {`${limit(characteristic.lowerLimit)} – ${limit(characteristic.upperLimit)}`}
          </span>
        </Figure>
        <Figure label={t("quality:spc.readings")}>
          {formatNumber(analysis.readings)}
        </Figure>
      </dl>

      <section className="space-y-2" aria-labelledby="spc-values-heading">
        <h3 id="spc-values-heading" className="font-semibold text-sm">
          {single
            ? t("quality:spc.individualsChart")
            : t("quality:spc.meansChart")}
        </h3>
        <ControlChart
          points={values}
          center={analysis.mean}
          valueLabel={valueLabel}
          centerLabel={t("quality:spc.mean")}
          format={number}
          ariaLabel={t("quality:spc.valuesLabel", {
            name: characteristic.name,
          })}
        />
      </section>
      <section className="space-y-2" aria-labelledby="spc-ranges-heading">
        <h3 id="spc-ranges-heading" className="font-semibold text-sm">
          {single
            ? t("quality:spc.movingRangeChart")
            : t("quality:spc.rangesChart")}
        </h3>
        <ControlChart
          points={ranges}
          center={analysis.rangeMean}
          valueLabel={t("quality:spc.range")}
          centerLabel={t("quality:spc.mean")}
          format={number}
          ariaLabel={t("quality:spc.rangesLabel", {
            name: characteristic.name,
          })}
          height={160}
        />
        {flagged.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
            {outside && (
              <MarkerKey signal="outside">
                {t("quality:spc.signal.outside")}
              </MarkerKey>
            )}
            {run && (
              <MarkerKey signal="run">{t("quality:spc.signal.run")}</MarkerKey>
            )}
          </ul>
        )}
      </section>

      <QualitySection
        id="spc-signals-heading"
        title={t("quality:spc.signalsTitle")}
        badge={
          flagged.length > 0 ? (
            <span className="text-muted-foreground text-xs tabular-nums">
              {flagged.length}
            </span>
          ) : undefined
        }
      >
        {flagged.length === 0 ? (
          <p className="inline-flex items-center gap-1.5 text-muted-foreground text-sm">
            <CircleCheck
              aria-hidden
              className="size-4 shrink-0 text-(--status-completed)"
            />
            {t("quality:spc.inControl")}
          </p>
        ) : (
          <SectionList>
            {[...flagged].reverse().map((point) => (
              <li
                key={`${point.lotId}-${point.at}-${point.value}`}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-[13px]"
              >
                <TriangleAlert
                  aria-hidden
                  className="size-3.5 shrink-0 text-warning-foreground"
                />
                <LotLink workspaceId={workspaceId} point={point} />
                <span className="min-w-0">{reasonsOf(point).join(" · ")}</span>
                <span className="text-muted-foreground text-xs tabular-nums sm:ms-auto">
                  {`${number(point.value)} · ${shortDate(point.at, i18n.language)}`}
                </span>
              </li>
            ))}
          </SectionList>
        )}
      </QualitySection>

      <details>
        <summary className="w-fit cursor-pointer rounded-sm font-semibold text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2.5">
          {t("quality:spc.numbers")}
        </summary>
        <PointsTable
          workspaceId={workspaceId}
          points={analysis.points}
          valueLabel={valueLabel}
          number={number}
          reasonsOf={reasonsOf}
        />
      </details>
    </>
  );
}

function Figure({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs" title={hint}>
        {label}
      </dt>
      <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-foreground text-lg leading-7">
        {children}
      </dd>
    </div>
  );
}

function CapabilityChip({ cpk }: { cpk: number }) {
  const { t } = useTranslation();
  const level = capabilityLevel(cpk);
  if (level === "capable") {
    return (
      <Badge variant="success">{t("quality:spc.capability.capable")}</Badge>
    );
  }
  return level === "marginal" ? (
    <Badge variant="warning">{t("quality:spc.capability.marginal")}</Badge>
  ) : (
    <Badge variant="error">{t("quality:spc.capability.poor")}</Badge>
  );
}

function MarkerKey({
  signal,
  children,
}: {
  signal: "outside" | "run";
  children: ReactNode;
}) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <svg aria-hidden="true" width={14} height={14} viewBox="0 0 14 14">
        <ControlMarker x={7} y={7} signal={signal} />
      </svg>
      {children}
    </li>
  );
}

function LotLink({
  workspaceId,
  point,
}: {
  workspaceId: string;
  point: SpcPoint;
}) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/quality/lots/$lotId"
      params={{ workspaceId, lotId: point.lotId }}
      className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {point.lotNumber}
    </Link>
  );
}

/** The same numbers as the charts, the newest first. */
function PointsTable({
  workspaceId,
  points,
  valueLabel,
  number,
  reasonsOf,
}: {
  workspaceId: string;
  points: readonly SpcPoint[];
  valueLabel: string;
  number: (value: number) => string;
  reasonsOf: (point: SpcPoint) => string[];
}) {
  const { t, i18n } = useTranslation();
  const text = "whitespace-nowrap px-3 py-1.5 text-start font-normal";
  const figure = "whitespace-nowrap px-3 py-1.5 text-end tabular-nums";
  const rows = points
    .map((point, index) => ({ point, key: `${point.lotId}-${index}` }))
    .reverse();
  return (
    <div className="mt-2 max-h-96 overflow-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <caption className="sr-only">{t("quality:spc.numbers")}</caption>
        <thead className="sticky top-0 bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className={text}>
              {t("quality:spc.lot")}
            </th>
            <th scope="col" className={text}>
              {t("quality:spc.measured")}
            </th>
            <th scope="col" className={cn(figure, "font-normal")}>
              {t("quality:spc.readings")}
            </th>
            <th scope="col" className={cn(figure, "font-normal")}>
              {valueLabel}
            </th>
            <th scope="col" className={cn(figure, "font-normal")}>
              {t("quality:spc.lowerLimit")}
            </th>
            <th scope="col" className={cn(figure, "font-normal")}>
              {t("quality:spc.upperLimit")}
            </th>
            <th scope="col" className={cn(figure, "font-normal")}>
              {t("quality:spc.range")}
            </th>
            <th scope="col" className={text}>
              {t("quality:spc.signalColumn")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {rows.map(({ point, key }) => (
            <tr key={key}>
              <th scope="row" className={text}>
                <LotLink workspaceId={workspaceId} point={point} />
              </th>
              <td className={text}>{shortDate(point.at, i18n.language)}</td>
              <td className={figure}>{point.size}</td>
              <td className={figure}>{number(point.value)}</td>
              <td className={figure}>{number(point.lower)}</td>
              <td className={figure}>{number(point.upper)}</td>
              <td className={figure}>
                {point.range === null ? "–" : number(point.range)}
              </td>
              <td className={text}>{reasonsOf(point).join(" · ") || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
