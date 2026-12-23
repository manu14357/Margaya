import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  MetaLine,
  SectionList,
  useFormatMinutes,
} from "@/components/maintenance/maintenance-common";
import type { RecordChange, RecordFacts } from "@/fetchers/production/costs";
import { formatDateMedium, formatDateTime } from "@/lib/format";

// The words of a production record, for its section and its dialog. The PDF
// prints the same keys.

type Field = RecordChange["field"];

export function useRecordLabels() {
  const { t } = useTranslation();
  return {
    section: {
      order: t("production:records.sections.order"),
      operation: t("production:records.sections.operation"),
      time: t("production:records.sections.time"),
      report: t("production:records.sections.report"),
      step: t("production:records.sections.step"),
      inspection: t("production:records.sections.inspection"),
      instruction: t("production:records.sections.instruction"),
      material: t("production:records.sections.material"),
      output: t("production:records.sections.output"),
    } satisfies Record<RecordChange["section"], string>,
    field: {
      quantity: t("production:records.fields.quantity"),
      scrapAllowance: t("production:records.fields.scrapAllowance"),
      completed: t("production:records.fields.completed"),
      scrapped: t("production:records.fields.scrapped"),
      received: t("production:records.fields.received"),
      reference: t("production:records.fields.reference"),
      customer: t("production:records.fields.customer"),
      startedAt: t("production:records.fields.startedAt"),
      completedAt: t("production:records.fields.completedAt"),
      workCenter: t("production:records.fields.workCenter"),
      status: t("production:records.fields.status"),
      target: t("production:records.fields.target"),
      good: t("production:records.fields.good"),
      reworked: t("production:records.fields.reworked"),
      finishedAt: t("production:records.fields.finishedAt"),
      finishedBy: t("production:records.fields.finishedBy"),
      shortReason: t("production:records.fields.shortReason"),
      setupSeconds: t("production:records.fields.setupSeconds"),
      labourSeconds: t("production:records.fields.labourSeconds"),
      machineSeconds: t("production:records.fields.machineSeconds"),
      answer: t("production:records.fields.answer"),
      outcome: t("production:records.fields.outcome"),
      version: t("production:records.fields.version"),
      expiresOn: t("production:records.fields.expiresOn"),
      overrideReason: t("production:records.fields.overrideReason"),
    } satisfies Record<Field, string>,
    operationStatus: {
      waiting: t("production:records.operationStatus.waiting"),
      ready: t("production:records.operationStatus.ready"),
      in_progress: t("production:records.operationStatus.in_progress"),
      paused: t("production:records.operationStatus.paused"),
      done: t("production:records.operationStatus.done"),
      cancelled: t("production:records.operationStatus.cancelled"),
      // An inspection's own words.
      pending: t("production:records.values.notFinished"),
      completed: t("production:records.values.finished"),
    } as Record<string, string>,
    kind: {
      setup: t("production:records.kinds.setup"),
      labour: t("production:records.kinds.labour"),
      machine: t("production:records.kinds.machine"),
    } as Record<string, string>,
    report: {
      good: t("production:records.fields.good"),
      scrap: t("production:records.fields.scrapped"),
      rework: t("production:records.fields.reworked"),
    } satisfies Record<RecordFacts["reports"][number]["kind"], string>,
    outcome: {
      pass: t("production:records.values.passed"),
      fail: t("production:records.values.failed"),
    } as Record<string, string>,
  };
}

const QUANTITIES = new Set<Field>([
  "quantity",
  "scrapAllowance",
  "completed",
  "scrapped",
  "received",
  "target",
  "good",
  "reworked",
]);
const MOMENTS = new Set<Field>(["startedAt", "completedAt", "finishedAt"]);
const DURATIONS = new Set<Field>([
  "setupSeconds",
  "labourSeconds",
  "machineSeconds",
]);

/** A changed value as people read it; the API sends plain text. */
function useChangeValue() {
  const { t, i18n } = useTranslation();
  const labels = useRecordLabels();
  const quantity = useFormatQuantity();
  const minutes = useFormatMinutes();
  return (field: Field, value: string | null): string => {
    if (value === null) return t("production:records.nothing");
    if (QUANTITIES.has(field)) return quantity(value);
    if (MOMENTS.has(field)) return formatDateTime(value, i18n.language);
    if (DURATIONS.has(field)) return minutes(Math.max(1, Number(value) / 60));
    if (field === "expiresOn") return formatDateMedium(value, i18n.language);
    if (field === "status") return labels.operationStatus[value] ?? value;
    if (field === "outcome") return labels.outcome[value] ?? value;
    if (field === "answer" && value === "true") {
      return t("production:records.values.yes");
    }
    if (field === "answer" && value === "false") {
      return t("production:records.values.no");
    }
    return value;
  };
}

/** A long correction stays readable; the two versions hold the rest. */
const SHOWN_CHANGES = 50;

/** What differs, one line each: where, which field, before and after. */
export function RecordChanges({ changes }: { changes: RecordChange[] }) {
  const { t } = useTranslation();
  const labels = useRecordLabels();
  const read = useChangeValue();
  const more = changes.length - SHOWN_CHANGES;
  return (
    <div className="flex flex-col gap-1.5">
      <SectionList>
        {changes.slice(0, SHOWN_CHANGES).map((change) => (
          <li
            key={`${change.section}:${change.subject}:${change.field}:${change.before}:${change.after}`}
            className="flex flex-col gap-0.5 px-3 py-2 text-[13px] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <span className="min-w-0 break-words">
              <span className="text-muted-foreground text-xs">
                {labels.section[change.section]} ·{" "}
              </span>
              {change.subject}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs sm:justify-end">
              <span className="text-muted-foreground">
                {labels.field[change.field]}
              </span>
              <span className="sr-only">{t("production:records.from")}</span>
              <span className="break-words text-muted-foreground line-through decoration-muted-foreground/60">
                {read(change.field, change.before)}
              </span>
              <ArrowRight
                aria-hidden
                className="size-3 shrink-0 text-muted-foreground rtl:rotate-180"
              />
              <span className="sr-only">{t("production:records.to")}</span>
              <span className="break-words font-medium">
                {read(change.field, change.after)}
              </span>
            </span>
          </li>
        ))}
      </SectionList>
      {more > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("production:records.moreChanges", { count: more })}
        </p>
      )}
    </div>
  );
}

function FactGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h3 className="font-medium text-sm">{title}</h3>
      <SectionList>{children}</SectionList>
    </section>
  );
}

function FactRow({
  title,
  parts,
  value,
}: {
  title: ReactNode;
  parts: ReactNode[];
  value?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px]">{title}</p>
        <MetaLine parts={parts} />
      </div>
      {value !== undefined && value !== "" && (
        <p className="max-w-[45%] shrink-0 break-words text-right font-medium text-[13px] tabular-nums">
          {value}
        </p>
      )}
    </li>
  );
}

/** Everything one version of the record says. It never holds a cost. */
export function RecordFactsView({ facts }: { facts: RecordFacts }) {
  const { t, i18n } = useTranslation();
  const labels = useRecordLabels();
  const quantity = useFormatQuantity();
  const minutes = useFormatMinutes();
  const { order, names } = facts;
  const person = (id: string | null) =>
    id ? (names.people[id] ?? t("production:records.removedPerson")) : null;
  const item = (id: string) => {
    const found = names.items[id];
    return found
      ? `${[found.number, found.revision].filter(Boolean).join(" ")} · ${found.name}`
      : "";
  };
  const product = names.items[order.itemId];
  const operationName = (id: string | null) =>
    facts.operations.find((operation) => operation.id === id)?.name ?? null;
  const moment = (value: string | null) =>
    value ? formatDateTime(value, i18n.language) : null;
  const answer = (step: RecordFacts["steps"][number]) => {
    if (step.value === true) return t("production:records.values.yes");
    if (step.value === false) return t("production:records.values.no");
    if (step.value !== null) {
      return [String(step.value), step.unit].filter(Boolean).join(" ");
    }
    if (step.file) return t("production:records.values.file");
    return step.at
      ? t("production:records.values.done")
      : t("production:records.values.notAnswered");
  };
  const result = (passed: boolean | null) =>
    passed === null ? null : passed ? labels.outcome.pass : labels.outcome.fail;
  const inUnit = (value: string) => quantity(value, product?.unit);

  const summary = [
    [labels.field.quantity, inUnit(order.quantity)],
    [labels.field.completed, inUnit(order.completed)],
    [labels.field.scrapped, inUnit(order.scrapped)],
    [labels.field.received, inUnit(order.received)],
    [labels.field.customer, order.customer],
    [labels.field.reference, order.reference],
    [labels.field.startedAt, moment(order.startedAt)],
    [labels.field.completedAt, moment(order.completedAt)],
  ] as const;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="space-y-2">
        <p className="break-words font-medium text-sm">{item(order.itemId)}</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          {summary.map(
            ([label, value]) =>
              value && (
                <div key={label} className="min-w-0">
                  <dt className="text-muted-foreground text-xs">{label}</dt>
                  <dd className="break-words text-sm">{value}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
      {facts.operations.length > 0 && (
        <FactGroup title={labels.section.operation}>
          {facts.operations.map((operation) => (
            <FactRow
              key={operation.id}
              title={operation.name}
              parts={[
                operation.workCenterId &&
                  names.workCenters[operation.workCenterId],
                labels.operationStatus[operation.status],
                person(operation.finishedBy),
                moment(operation.finishedAt),
                ...operation.time.map((time) =>
                  [
                    labels.kind[time.kind] ?? time.kind,
                    minutes(Math.max(1, time.seconds / 60)),
                    person(time.userId) && `(${person(time.userId)})`,
                  ]
                    .filter(Boolean)
                    .join(" "),
                ),
                operation.shortReason,
              ]}
              value={inUnit(operation.good)}
            />
          ))}
        </FactGroup>
      )}
      {facts.reports.length > 0 && (
        <FactGroup title={labels.section.report}>
          {facts.reports.map((report) => (
            <FactRow
              key={report.id}
              title={operationName(report.operationId)}
              parts={[
                labels.report[report.kind],
                report.reason,
                report.lot,
                person(report.userId),
                moment(report.at),
                report.note,
              ]}
              value={inUnit(report.quantity)}
            />
          ))}
        </FactGroup>
      )}
      {facts.steps.length > 0 && (
        <FactGroup title={labels.section.step}>
          {facts.steps.map((step) => (
            <FactRow
              key={`${step.id}:${step.lot ?? ""}`}
              title={step.label}
              parts={[
                operationName(step.operationId),
                step.lot,
                result(step.passed),
                person(step.userId),
                moment(step.at),
                step.note,
              ]}
              value={answer(step)}
            />
          ))}
        </FactGroup>
      )}
      {facts.inspections.length > 0 && (
        <FactGroup title={labels.section.inspection}>
          {facts.inspections.map((run) => (
            <FactRow
              key={run.id}
              title={run.name}
              parts={[
                operationName(run.operationId),
                person(run.userId),
                moment(run.at),
              ]}
              value={
                (run.outcome && labels.outcome[run.outcome]) ||
                t("production:records.values.notFinished")
              }
            />
          ))}
        </FactGroup>
      )}
      {facts.instructions.length > 0 && (
        <FactGroup title={labels.section.instruction}>
          {facts.instructions.map((run) => (
            <FactRow
              key={run.id}
              title={`${run.number} · ${run.name}`}
              parts={[
                t("production:records.version", { version: run.version }),
                operationName(run.operationId),
                run.lot,
                person(run.userId),
                moment(run.finishedAt),
                run.overrideReason,
              ]}
              value={
                run.finishedAt
                  ? t("production:records.values.finished")
                  : t("production:records.values.notFinished")
              }
            />
          ))}
        </FactGroup>
      )}
      {facts.materials.length > 0 && (
        <FactGroup title={labels.section.material}>
          {facts.materials.map((line) => (
            <FactRow
              key={`${line.itemId}:${line.lot ?? ""}`}
              title={item(line.itemId)}
              parts={[line.lot]}
              value={quantity(line.quantity, names.items[line.itemId]?.unit)}
            />
          ))}
        </FactGroup>
      )}
      {facts.output.length > 0 && (
        <FactGroup title={labels.section.output}>
          {facts.output.map((line) => (
            <FactRow
              key={`${line.document}:${line.lot ?? ""}`}
              title={line.document}
              parts={[
                line.date && formatDateMedium(line.date, i18n.language),
                line.lot,
                line.expiresOn &&
                  `${labels.field.expiresOn} ${formatDateMedium(line.expiresOn, i18n.language)}`,
              ]}
              value={inUnit(line.quantity)}
            />
          ))}
        </FactGroup>
      )}
    </div>
  );
}
