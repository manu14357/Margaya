import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Ban,
  Check,
  Circle,
  CircleDot,
  Factory,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { FloorEmpty } from "@/components/inventory/scan-floor";
import { LotStatusBadge } from "@/components/lots/lot-status";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { UnitTraveler } from "@/fetchers/production/floor";
import { useUnitTraveler } from "@/hooks/queries/production/use-floor";
import { cn } from "@/lib/cn";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { FloorScan } from "./floor-page";
import { BIG_BUTTON } from "./floor-ui";
import {
  FACTS,
  Fact,
  OperationLink,
  useReportLabels,
} from "./operation-details";

type UnitPageProps = {
  workspaceId: string;
  lotId: string;
  search: ModuleSearch;
};

/** What a traveler label opens: one unit, where it is and what it went through. */
export function UnitPage(props: UnitPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="production">
      <UnitFrame {...props} />
    </AppGate>
  );
}

function UnitFrame({ workspaceId, lotId }: UnitPageProps) {
  const { t } = useTranslation();
  const query = useUnitTraveler(workspaceId, lotId);
  const title = query.data?.lot.number ?? t("production:floor.unit.title");
  const gone = query.error instanceof HttpError && query.error.status === 404;
  return (
    <WorkspaceLayout
      title={title}
      back={
        <TopBarBack
          label={t("production:pages.floor")}
          link={
            <Link
              to="/dashboard/workspace/$workspaceId/production/floor"
              params={{ workspaceId }}
            />
          }
        />
      }
    >
      <PageTitle title={title} />
      {query.data && !gone ? (
        <Traveler workspaceId={workspaceId} traveler={query.data} />
      ) : query.isError ? (
        gone ? (
          <EmptyState
            icon={<Factory aria-hidden />}
            title={t("production:floor.unit.goneTitle")}
            description={t("production:floor.unit.goneDescription")}
          />
        ) : (
          <LoadError onRetry={() => void query.refetch()} />
        )
      ) : (
        <RecordSkeleton />
      )}
    </WorkspaceLayout>
  );
}

const STEP_ICONS = {
  waiting: Circle,
  ready: Circle,
  in_progress: CircleDot,
  paused: CircleDot,
  done: Check,
  cancelled: Ban,
} satisfies Record<UnitTraveler["operations"][number]["status"], unknown>;

function Traveler({
  workspaceId,
  traveler,
}: {
  workspaceId: string;
  traveler: UnitTraveler;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const onDevice = useSharedDeviceMode();
  const { lot, order, item, operations, history, parts } = traveler;
  const next = operations.find(({ id }) => id === traveler.nextOperationId);
  const scrapped = traveler.unitStatus === "scrapped";

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-4 pb-12">
      <FloorScan workspaceId={workspaceId} />
      <header className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* A unit still being made isn't available to anyone. */}
          {(lot.status !== "available" ||
            traveler.unitStatus === "completed") && (
            <LotStatusBadge status={lot.status} />
          )}
          {scrapped && (
            <Badge variant="error">{t("production:floor.unit.scrapped")}</Badge>
          )}
          {traveler.unitCount > 1 && (
            <span className="text-muted-foreground text-sm">
              {t("production:floor.unit.position", {
                position: traveler.position,
                count: traveler.unitCount,
              })}
            </span>
          )}
        </div>
        <h1 className="break-words font-semibold text-2xl tracking-tight">
          {lot.number}
        </h1>
        <p className="break-words text-base text-muted-foreground">
          {[item.name, [item.number, item.revision].filter(Boolean).join(" ")]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      {next && !scrapped && (
        <Button
          className="h-auto min-h-16 w-full justify-between gap-3 whitespace-normal px-4 py-3 text-start text-base sm:h-auto sm:text-base"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
              params={{ workspaceId, operationId: next.id }}
              search={{ unit: lot.id }}
            />
          }
        >
          <span className="min-w-0 break-words">
            {t("production:floor.unit.next", {
              operation: next.workCenter
                ? `${next.name} (${next.workCenter.name})`
                : next.name,
            })}
          </span>
          <ArrowRight aria-hidden className="shrink-0 rtl:rotate-180" />
        </Button>
      )}
      <dl className={FACTS}>
        <Fact label={t("production:floor.details.order")}>
          {onDevice ? (
            order.number
          ) : (
            <Link
              to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
              params={{ workspaceId, orderId: order.id }}
              className="underline-offset-4 hover:underline"
            >
              {order.number}
            </Link>
          )}
        </Fact>
        {order.customerName && (
          <Fact label={t("production:floor.details.customer")}>
            {order.customerName}
          </Fact>
        )}
        {order.dueDate && (
          <Fact label={t("production:floor.details.due")}>
            {formatDateMedium(`${order.dueDate}T00:00:00`, i18n.language)}
          </Fact>
        )}
        {lot.kind === "batch" && (
          <Fact label={t("production:floor.unit.pieces")}>
            {format(lot.quantity, item.unit)}
          </Fact>
        )}
      </dl>
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="font-semibold text-lg">
          {t("production:floor.unit.route")}
        </h2>
        <ol className="flex flex-col gap-2">
          {operations.map((operation) => {
            const Icon = STEP_ICONS[operation.status];
            return (
              <li key={operation.id} className="flex items-center gap-3">
                <Icon
                  aria-hidden
                  className={cn(
                    "size-5 shrink-0",
                    operation.status === "done"
                      ? "text-success-foreground"
                      : "text-muted-foreground",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <OperationLink
                    workspaceId={workspaceId}
                    operation={operation}
                    unit={lot.id}
                    detail={[
                      operation.doneBy?.name,
                      operation.doneAt &&
                        formatDateTime(operation.doneAt, i18n.language),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </section>
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="font-semibold text-lg">
          {t("production:floor.unit.history")}
        </h2>
        {history.length === 0 ? (
          <FloorEmpty>{t("production:floor.unit.noHistory")}</FloorEmpty>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
            {history.map((entry) => (
              <HistoryRow key={entry.id} entry={entry} unit={item.unit} />
            ))}
          </ul>
        )}
      </section>
      {parts.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3">
          <h2 className="font-semibold text-lg">
            {t("production:floor.unit.parts")}
          </h2>
          <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
            {parts.map((part) => (
              <li
                key={`${part.lotId}:${part.item.number}`}
                className="flex min-w-0 items-baseline justify-between gap-4 px-4 py-3 text-base"
              >
                <span className="min-w-0 break-words">
                  {part.item.name}
                  <span className="block text-muted-foreground text-sm">
                    {[part.number, part.item.number]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {format(part.quantity)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Button
        variant="outline"
        className={BIG_BUTTON}
        render={
          <Link
            to="/dashboard/workspace/$workspaceId/production/floor"
            params={{ workspaceId }}
          />
        }
      >
        {t("production:floor.unit.back")}
      </Button>
    </div>
  );
}

function HistoryRow({
  entry,
  unit,
}: {
  entry: UnitTraveler["history"][number];
  unit: string;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const labels = useReportLabels();
  const answer =
    typeof entry.value === "boolean"
      ? entry.value
        ? t("production:floor.steps.pass")
        : t("production:floor.steps.fail")
      : entry.value;
  const what =
    entry.type === "report" && entry.kind
      ? [
          entry.quantity && format(entry.quantity, unit),
          labels[entry.kind],
          entry.reason && `(${entry.reason})`,
        ]
          .filter(Boolean)
          .join(" ")
      : [entry.step, answer].filter((part) => part !== null).join(": ");
  return (
    <li className="px-4 py-3">
      <p className="break-words text-base">
        <span className="text-muted-foreground">{entry.operation} · </span>
        {what}
        {entry.passed === false && (
          <Badge variant="error" className="ms-2">
            {t("production:floor.steps.failed")}
          </Badge>
        )}
      </p>
      <p className="break-words text-muted-foreground text-sm">
        {[entry.by?.name, formatDateTime(entry.at, i18n.language), entry.note]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </li>
  );
}
