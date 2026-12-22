import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  useFormatMinutes,
  useMaintenanceLabels,
} from "@/components/maintenance/maintenance-common";
import { useQualityLabels } from "@/components/quality/quality-labels";
import type { PlantFact } from "@/fetchers/ai/plant";
import { formatNumber } from "@/lib/format";
import { formatDay, formatWhen } from "@/lib/maintenance/datetime";

type Values = PlantFact["values"];

/**
 * Each fact in the reader's words. The figures come from the server's own
 * calculation, so they can be read next to the AI's wording.
 */
export function useFactText() {
  const { t, i18n } = useTranslation();
  const minutes = useFormatMinutes();
  const maintenance = useMaintenanceLabels();
  const quality = useQualityLabels();
  const locale = i18n.language;

  const text = (value: Values[string] | undefined) =>
    value === null || value === undefined ? "" : String(value);
  const number = (value: Values[string] | undefined, digits = 4) =>
    value === null || value === undefined || value === ""
      ? "—"
      : formatNumber(Number(value), { maximumFractionDigits: digits }, locale);
  const amount = (value: Values[string] | undefined, unit: unknown) =>
    [number(value), unit].filter(Boolean).join(" ");
  const percent = (value: Values[string] | undefined) =>
    value === null || value === undefined ? "—" : `${number(value, 1)}%`;
  const span = (value: Values[string] | undefined) =>
    minutes(typeof value === "number" ? value : null);
  const when = (value: Values[string] | undefined) =>
    formatWhen(text(value), locale);
  const status = (value: Values[string] | undefined) =>
    maintenance.status[text(value) as keyof typeof maintenance.status] ??
    text(value);
  const oee = (values: Values) => [
    t("ai:plant.facts.oee", {
      oee: percent(values.oee),
      availability: percent(values.availability),
      performance: percent(values.performance),
      quality: percent(values.quality),
    }),
  ];
  const period = (values: Values) => [
    t("ai:plant.facts.failures", { count: Number(values.failures ?? 0) }),
    typeof values.downHours === "number" &&
      t("ai:plant.facts.downHours", { hours: number(values.downHours, 1) }),
    typeof values.mttrHours === "number" &&
      t("ai:plant.facts.mttr", { hours: number(values.mttrHours, 1) }),
    typeof values.mtbfHours === "number" &&
      t("ai:plant.facts.mtbf", { hours: number(values.mtbfHours, 1) }),
  ];
  const dates = (values: Values) => ({
    from: formatDay(text(values.from), locale),
    to: formatDay(text(values.to), locale),
  });

  const words = ({ key, values: v }: PlantFact) => {
    switch (key) {
      case "output":
        return [
          `${text(v.operation)}: ${text(v.item)}`,
          t("ai:plant.facts.good", { amount: amount(v.good, v.unit) }),
          Number(v.scrap) > 0 &&
            t("ai:plant.facts.scrap", { amount: amount(v.scrap, v.unit) }),
          Number(v.rework) > 0 &&
            t("ai:plant.facts.rework", { amount: amount(v.rework, v.unit) }),
          v.reasons,
        ];
      case "operation_finished":
        return [t("ai:plant.facts.finished", { name: text(v.operation) })];
      case "stop":
        return [
          t("ai:plant.facts.stopped", {
            place: text(v.place),
            time: span(v.minutes),
          }),
          v.reason ?? t("ai:plant.facts.noReason"),
          v.note,
          Number(v.open) === 1 && t("ai:plant.facts.stillStopped"),
        ];
      case "machine_down":
        return [
          t("ai:plant.facts.down", {
            machine: text(v.machine) || t("ai:plant.facts.machine"),
            time: when(v.since),
          }),
          v.title,
        ];
      case "request_open":
        return [
          t("ai:plant.facts.requestOpen", { number: text(v.number) }),
          text(v.item),
          amount(v.quantity, v.unit),
        ];
      case "ncr_opened":
        return [
          t("ai:plant.facts.ncrOpened", { title: text(v.title) }),
          quality.severity[text(v.severity) as keyof typeof quality.severity] ??
            v.severity,
        ];
      case "order_raised":
        return [
          t("ai:plant.facts.orderRaised", { title: text(v.title) }),
          v.machine,
          status(v.status),
        ];
      case "chart":
        return [
          text(v.name),
          t("ai:plant.facts.readings", { count: Number(v.readings ?? 0) }),
          t("ai:plant.facts.mean", { value: amount(v.mean, v.unit) }),
          v.lower !== null &&
            t("ai:plant.facts.limits", {
              lower: number(v.lower),
              upper: number(v.upper),
            }),
        ];
      case "signal_outside":
        return [
          v.side === "above"
            ? t("ai:plant.facts.above", {
                value: amount(v.value, v.unit),
                limit: number(v.limit),
              })
            : t("ai:plant.facts.below", {
                value: amount(v.value, v.unit),
                limit: number(v.limit),
              }),
          when(v.since),
        ];
      case "signal_run":
        return [
          v.side === "above"
            ? t("ai:plant.facts.runAbove", { count: Number(v.count) })
            : t("ai:plant.facts.runBelow", { count: Number(v.count) }),
          t("ai:plant.facts.since", { time: when(v.since) }),
          Number(v.goesOn) === 1 && t("ai:plant.facts.goesOn"),
        ];
      case "signal_spread":
        return [
          t("ai:plant.facts.spread", {
            value: amount(v.value, v.unit),
            limit: number(v.limit),
          }),
          when(v.since),
        ];
      case "capability":
        return [
          `Cpk ${number(v.cpk, 2)}`,
          v.cp !== null && `Cp ${number(v.cp, 2)}`,
        ];
      case "no_signal":
        return [t("ai:plant.facts.noSignal")];
      case "few_readings":
        return [t("ai:plant.facts.fewReadings", { count: Number(v.readings) })];
      case "plan_revised":
        return [
          t("ai:plant.facts.planRevised", { revision: text(v.revision) }),
          when(v.at),
        ];
      case "calibrated":
        return [
          v.result === "pass"
            ? t("ai:plant.facts.calibrated")
            : t("ai:plant.facts.calibrationFailed"),
          when(v.at),
        ];
      case "maintenance_done":
        return [
          Number(v.finished) === 1
            ? t("ai:plant.facts.maintenanceDone", {
                machine: text(v.machine),
                title: text(v.title),
              })
            : t("ai:plant.facts.maintenanceRaised", {
                machine: text(v.machine),
                title: text(v.title),
              }),
          when(v.at),
        ];
      case "method_changed":
        return [
          t("ai:plant.facts.methodChanged", { version: text(v.version) }),
          when(v.at),
        ];
      case "oee_total":
        return [t("ai:plant.facts.period", dates(v)), ...oee(v)];
      case "oee_before":
        return [t("ai:plant.facts.periodBefore", dates(v)), ...oee(v)];
      case "oee_center":
        return [
          text(v.name),
          ...oee(v),
          Number(v.downMinutes) > 0 &&
            t("ai:plant.facts.downFor", { time: span(v.downMinutes) }),
          Number(v.stopMinutes) > 0 &&
            t("ai:plant.facts.stoppedFor", { time: span(v.stopMinutes) }),
          Number(v.scrap) > 0 &&
            t("ai:plant.facts.scrap", { amount: number(v.scrap) }),
          v.previous !== null &&
            t("ai:plant.facts.oeeBefore", { oee: percent(v.previous) }),
        ];
      case "stop_reason":
        return [
          `${text(v.machine)}: ${text(v.reason)}`,
          t("ai:plant.facts.stops", { count: Number(v.stops) }),
          span(v.minutes),
        ];
      case "downtime_order":
        return [
          t("ai:plant.facts.heldDown", { machine: text(v.machine) }),
          v.title,
          status(v.status),
        ];
      case "machine":
        return [
          Number(v.down) === 1
            ? t("ai:plant.facts.isDown", { machine: text(v.name) })
            : t("ai:plant.facts.isRunning", { machine: text(v.name) }),
          t("ai:plant.facts.openOrders", { count: Number(v.open) }),
        ];
      case "machine_period":
        return [t("ai:plant.facts.period", dates(v)), ...period(v)];
      case "machine_before":
        return [t("ai:plant.facts.periodBefore", dates(v)), ...period(v)];
      case "failure_mode":
        return [
          text(v.name),
          t("ai:plant.facts.found", { count: Number(v.count) }),
        ];
      case "past_order":
        return [text(v.title), status(v.status), when(v.at), v.failure];
      case "next_planned":
        return [
          t("ai:plant.facts.nextPlanned", { name: text(v.name) }),
          formatDay(text(v.date), locale),
        ];
      default: {
        const never: never = key;
        return [String(never)];
      }
    }
  };
  return (fact: PlantFact) => words(fact).filter(Boolean).join(" · ");
}

const LINK =
  "rounded-sm font-mono text-xs underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The record a fact is about, by its own number. */
function RecordLink({
  workspaceId,
  record,
}: {
  workspaceId: string;
  record: NonNullable<PlantFact["record"]>;
}) {
  const { type, id, label } = record;
  switch (type) {
    case "work_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
          params={{ workspaceId, orderId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "maintenance_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
          params={{ workspaceId, orderId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "maintenance_plan":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance/plans/$planId"
          params={{ workspaceId, planId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "quality_issue":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
          params={{ workspaceId, issueId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "work_center":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId"
          params={{ workspaceId, workCenterId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "inspection_lot":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/quality/lots/$lotId"
          params={{ workspaceId, lotId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "inspection_plan":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/quality/plans/$planId"
          params={{ workspaceId, planId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "gauge":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId"
          params={{ workspaceId, gaugeId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
    case "item":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/items/item/$itemId"
          params={{ workspaceId, itemId: id }}
          className={LINK}
        >
          {label}
        </Link>
      );
  }
}

/** The numbered facts, as the points in the text refer to them. */
export function FactList({
  workspaceId,
  facts,
  idPrefix,
}: {
  workspaceId: string;
  facts: readonly PlantFact[];
  idPrefix: string;
}) {
  const factText = useFactText();
  return (
    <ol className="space-y-1.5">
      {facts.map((fact) => (
        <li
          key={fact.id}
          id={`${idPrefix}-${fact.id}`}
          tabIndex={-1}
          className="flex min-w-0 scroll-mt-4 items-baseline gap-2 rounded-sm text-xs outline-none focus:bg-accent"
        >
          <span
            aria-hidden
            className="w-5 shrink-0 text-end text-muted-foreground tabular-nums"
          >
            {fact.id}
          </span>
          <span className="min-w-0 break-words">
            {factText(fact)}
            {fact.record && (
              <>
                {" "}
                <RecordLink workspaceId={workspaceId} record={fact.record} />
              </>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}
