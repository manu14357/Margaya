import { CalendarClock } from "lucide-react";
import { useCallback, useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { useCustomerProblem } from "@/components/customers/customer-ui";
import {
  inventoryErrorText,
  useSubmissionKey,
} from "@/components/inventory/count-errors";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import {
  type FieldProps,
  SearchSelect,
  stateOf,
  stockItemCode,
} from "@/components/inventory/pickers";
import {
  ListRowLink,
  MetaLine,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import type {
  ServiceBilling,
  ServiceCoverage,
  ServiceFloorPart,
  ServiceJob,
  ServiceJobLine,
  ServiceJobStatus,
  ServiceJobSummary,
  ServiceWorkSite,
} from "@/fetchers/service/jobs";
import { useFloorParts } from "@/hooks/queries/service/use-jobs";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { ServiceJobStatusBadge, useServiceJobStatusLabels } from "./status";
import { unitLabel } from "./unit-picker";
import { jobLink } from "./unit-ui";

// Shared by the service job screens: words, dates, problems and part fields.

export const JOB_RECORD = "service_job";
export const JOB_STATUSES: readonly ServiceJobStatus[] = [
  "open",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
];
export const COVERAGES: readonly ServiceCoverage[] = [
  "billable",
  "warranty",
  "contract",
];
export const WORK_SITES: readonly ServiceWorkSite[] = [
  "customer_site",
  "depot",
];
export const BILLINGS: readonly ServiceBilling[] = ["time_materials", "fixed"];
export const PRIORITIES = [
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
] as const;

export function useJobLabels() {
  const { t } = useTranslation();
  return {
    coverage: {
      billable: t("service:jobs.coverage.billable"),
      warranty: t("service:jobs.coverage.warranty"),
      contract: t("service:jobs.coverage.contract"),
    } satisfies Record<ServiceCoverage, string>,
    workSite: {
      depot: t("service:jobs.workSite.depot"),
      customer_site: t("service:jobs.workSite.customerSite"),
    } satisfies Record<ServiceWorkSite, string>,
    billing: {
      time_materials: t("service:jobs.billing.timeMaterials"),
      fixed: t("service:jobs.billing.fixed"),
    } satisfies Record<ServiceBilling, string>,
    priority: {
      "no-priority": t("maintenance:priority.none"),
      low: t("maintenance:priority.low"),
      medium: t("maintenance:priority.medium"),
      high: t("maintenance:priority.high"),
      urgent: t("maintenance:priority.urgent"),
    } as Record<string, string>,
    lineKind: {
      labour: t("service:jobs.lines.kinds.labour"),
      part: t("service:jobs.lines.kinds.part"),
      charge: t("service:jobs.lines.kinds.charge"),
    } satisfies Record<ServiceJobLine["kind"], string>,
  };
}

/** Choices for a select, in the order of `values`. */
export const choices = <Value extends string>(
  values: readonly Value[],
  labels: Record<string, string>,
) => values.map((value) => ({ value, label: labels[value] ?? value }));

export const allows = (
  job: Pick<ServiceJob, "allowedActions">,
  action: string,
) => job.allowedActions.includes(action);

export const isOpen = (job: Pick<ServiceJobSummary, "status">) =>
  job.status !== "completed" && job.status !== "cancelled";

/** "Due Dec 20", red with an icon once it is late. */
export function JobDue({
  job,
}: {
  job: Pick<ServiceJobSummary, "dueDate" | "overdue">;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!job.dueDate) return null;
  const date = day(job.dueDate);
  if (!job.overdue) return <span>{t("service:jobs.due", { date })}</span>;
  return (
    <span className="inline-flex items-center gap-1 text-destructive-foreground">
      <CalendarClock aria-hidden className="size-3.5" />
      {t("service:jobs.late", { date })}
    </span>
  );
}

/** "Ana Diaz +2"; nothing while nobody is on it. */
export function peopleText(people: readonly { name: string }[]): string {
  const [first, ...others] = people;
  if (!first) return "";
  return others.length > 0 ? `${first.name} +${others.length}` : first.name;
}

/** One job in a list; a unit's and a customer's page can use it too. */
export function JobRow({
  workspaceId,
  job,
}: {
  workspaceId: string;
  job: ServiceJobSummary;
}) {
  const { t } = useTranslation();
  const people =
    job.assignees.length === 0 && job.nextVisit
      ? [job.nextVisit.user]
      : job.assignees;
  return (
    <ListRowLink
      link={jobLink(workspaceId, job.id)}
      number={job.number}
      title={job.title}
      muted={!isOpen(job)}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              <span key="customer" className="max-w-48 truncate">
                {job.customer.name}
              </span>,
              job.unit && (
                <span
                  key="unit"
                  className="max-w-32 truncate sm:max-w-44"
                  title={unitLabel(job.unit)}
                >
                  {unitLabel(job.unit)}
                </span>
              ),
              // Who the task is on, else who has the next visit.
              isOpen(job) &&
                (people.length > 0 ? (
                  <span key="people" className="max-w-36 truncate">
                    {peopleText(people)}
                  </span>
                ) : (
                  t("service:jobs.nobody")
                )),
              isOpen(job) && job.dueDate && <JobDue key="due" job={job} />,
            ]}
          />
          <ServiceJobStatusBadge
            status={job.status}
            className="sm:min-w-24 sm:justify-start"
          />
        </>
      }
    />
  );
}

/** The app's sentence for a problem code; the customer's and stock's else. */
export function useJobProblem() {
  const { t } = useTranslation();
  const customer = useCustomerProblem();
  const stock = useDescribeStockProblem();
  return useCallback(
    (problem: PostingProblem): string => {
      switch (problem.code) {
        case "no_resolution":
          return t("service:jobs.problems.noResolution");
        case "timer_running":
          return t("service:jobs.problems.timerRunning", {
            count: Number(problem.values?.count ?? 1),
          });
        case "estimate_open":
          return t("service:jobs.problems.estimateOpen");
        case "parts_on_job":
          return t("service:jobs.problems.partsOnJob");
        case "time_logged":
          return t("service:jobs.problems.timeLogged");
        case "recently_sent":
          return t("service:jobs.problems.recentlySent");
        case "email_off":
          return t("service:jobs.problems.emailOff");
        case "past_contract":
          return problem.values?.kind === "hours"
            ? t("service:jobs.problems.pastContractHours", {
                contract: String(problem.values?.contract ?? ""),
                hours: String(problem.values?.hours ?? ""),
                included: String(problem.values?.includedHours ?? ""),
              })
            : t("service:jobs.problems.pastContractVisits", {
                contract: String(problem.values?.contract ?? ""),
                visit: String(problem.values?.visits ?? ""),
                included: String(problem.values?.includedVisits ?? ""),
              });
        default:
          return customer(problem) ?? stock(problem);
      }
    },
    [customer, stock, t],
  );
}

/** A failed call in words: a status someone else changed, or what it said. */
export function useJobError() {
  const { t } = useTranslation();
  const statuses = useServiceJobStatusLabels();
  const describe = useJobProblem();
  return useCallback(
    (caught: unknown): string => {
      const preflight = readPreflight(caught);
      if (preflight) {
        return preflight.problems.map((problem) => describe(problem)).join(" ");
      }
      const conflict = readStatusConflict(caught);
      const said = inventoryErrorText(caught, "");
      if (conflict && !said) {
        return t("service:jobs.moved", {
          status:
            statuses[conflict.status as ServiceJobStatus] ?? conflict.status,
        });
      }
      return said || t("service:jobs.failed");
    },
    [describe, statuses, t],
  );
}

/**
 * Sends something that may be asked about first: warnings are shown and can
 * be accepted, a retry after a lost answer does nothing twice. Render
 * `dialog` once.
 */
export function useJobCall() {
  const explain = useJobError();
  const describe = useJobProblem();
  const preflight = usePreflight<true>();
  const submission = useSubmissionKey();

  const run = async (
    content: unknown,
    send: (extra: {
      acknowledgedWarnings: string[];
      idempotencyKey: string;
    }) => Promise<unknown>,
    onError: (message: string) => void,
  ): Promise<void> => {
    const idempotencyKey = submission.keyFor(JSON.stringify(content));
    await preflight
      .run(async (acknowledgedWarnings) => {
        try {
          await send({ acknowledgedWarnings, idempotencyKey });
          submission.settle();
          return true;
        } catch (caught) {
          submission.settle(caught);
          if (!readPreflight(caught)) onError(explain(caught));
          throw caught;
        }
      })
      // Already shown, by the dialog or by onError.
      .catch(() => undefined);
  };

  return {
    run,
    pending: preflight.pending,
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}

/** What a job needs to know of an item. */
export type PartItem = Omit<ServiceFloorPart, "fromStock"> & {
  fromStock?: boolean;
};

/**
 * One item for a line, found as you type or scan. It asks the job's own
 * search, so it also works for people without the Items app and on a shared
 * device.
 */
export function PartPicker({
  workspaceId,
  value,
  onChange,
  noneLabel,
  ...field
}: FieldProps & {
  workspaceId: string;
  value: PartItem | null;
  onChange: (item: PartItem | null) => void;
  noneLabel?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useFloorParts(workspaceId, q, open);
  return (
    <SearchSelect<PartItem>
      {...field}
      value={value?.id ?? null}
      chosen={value}
      options={list.data?.items ?? []}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={onChange}
      text={(item) => `${stockItemCode(item)} · ${item.name}`}
      placeholder={t("inventory:pickers.item.placeholder")}
      searchLabel={t("inventory:pickers.item.search")}
      emptyText={t("inventory:pickers.item.noMatch")}
      noneLabel={noneLabel}
      row={(item) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{item.name}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {stockItemCode(item)}
            </span>
          </span>
          <span className="shrink-0 text-muted-foreground text-xs">
            {item.unit}
          </span>
        </span>
      )}
    />
  );
}

/** Seconds as decimal hours, for "2.5 h" and for billing. */
export const hoursOf = (seconds: number) =>
  String(Math.round((seconds / 3600) * 100) / 100);
