import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Ban,
  Check,
  Circle,
  CircleDot,
  Factory,
  Shuffle,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { FloorEmpty } from "@/components/inventory/scan-floor";
import { AdjustStockDialog } from "@/components/inventory/stock-dialogs";
import { ConvertUnitDialog } from "@/components/lots/convert-unit-dialog";
import { LotStatusBadge } from "@/components/lots/lot-status";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { PrintLabelButton } from "@/components/printing/print-label-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { UnitTraveler } from "@/fetchers/production/floor";
import {
  floorKeys,
  useUnitTraveler,
} from "@/hooks/queries/production/use-floor";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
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
  // A unit still being made isn't available to anyone, nor is one that went
  // into another unit or left stock.
  const available =
    traveler.unitStatus === "completed" &&
    traveler.inStock !== false &&
    traveler.builtInto.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-4 pb-12">
      <FloorScan workspaceId={workspaceId} />
      <header className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {(lot.status !== "available" || available) && (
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
          {!onDevice && (
            <PrintLabelButton
              workspaceId={workspaceId}
              kind={lot.kind === "serial" ? "serial" : "lot"}
              recordId={lot.id}
              fileName={lot.number}
              // The station it is at: the next step's, else the last one done.
              workCenterId={
                (
                  next ??
                  [...operations]
                    .reverse()
                    .find((step) => step.status === "done")
                )?.workCenter?.id
              }
              className="ms-auto"
            />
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
      {traveler.builtInto.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3">
          <h2 className="font-semibold text-lg">
            {t("production:floor.unit.builtInto")}
          </h2>
          <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
            {traveler.builtInto.map((into) => (
              <li key={into.lotId}>
                <Link
                  to="/dashboard/workspace/$workspaceId/production/floor/units/$lotId"
                  params={{ workspaceId, lotId: into.lotId }}
                  className="flex min-h-14 min-w-0 items-center justify-between gap-4 px-4 py-3 text-base hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0 break-words">
                    {into.number}
                    <span className="block text-muted-foreground text-sm">
                      {[into.item.name, into.item.number]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <ArrowRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!onDevice && traveler.inStock && (
        <UnitStockActions workspaceId={workspaceId} traveler={traveler} />
      )}
      {/* Scrapped, converted or shipped since: say so, next to no buttons. */}
      {traveler.inStock === false &&
        traveler.unitStatus === "completed" &&
        traveler.builtInto.length === 0 && (
          <section className="flex min-w-0 flex-col gap-3">
            <h2 className="font-semibold text-lg">
              {t("production:floor.unit.stock")}
            </h2>
            <FloorEmpty>{t("lots:page.stock.none")}</FloorEmpty>
          </section>
        )}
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

/**
 * A finished unit in stock, from its label: scrap it, or turn a serial unit
 * into another item. At a person's own computer with stock:adjust only; the
 * server checks both again.
 */
function UnitStockActions({
  workspaceId,
  traveler,
}: {
  workspaceId: string;
  traveler: UnitTraveler;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { canAdjustStock, canUpdateWorkOrders } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  const [open, setOpen] = useState<"scrap" | "convert" | null>(null);
  const { lot, item } = traveler;
  if (!apps.isEnabled("inventory") || !canAdjustStock()) return null;
  const mayConvert = lot.kind === "serial" && canUpdateWorkOrders();
  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: floorKeys.unit(workspaceId, lot.id),
    });
  const dialog = (name: "scrap" | "convert") => ({
    open: open === name,
    onOpenChange: (next: boolean) => {
      setOpen(next ? name : null);
      if (!next) refresh();
    },
  });
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="font-semibold text-lg">
        {t("production:floor.unit.stock")}
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button
          variant="outline"
          className={BIG_BUTTON}
          onClick={() => setOpen("scrap")}
        >
          <Trash2 aria-hidden />
          {t("production:floor.unit.scrap")}
        </Button>
        {mayConvert && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            onClick={() => setOpen("convert")}
          >
            <Shuffle aria-hidden />
            {t("production:floor.unit.convert")}
          </Button>
        )}
      </div>
      {/* Taking the unit out: the dialog starts with this lot to remove. */}
      <AdjustStockDialog
        workspaceId={workspaceId}
        defaults={{
          itemId: item.id,
          lotId: lot.id,
          ...traveler.stockPlace,
          quantity: lot.kind === "serial" ? "1" : undefined,
        }}
        {...dialog("scrap")}
      />
      {mayConvert && (
        <ConvertUnitDialog
          workspaceId={workspaceId}
          lot={{ id: lot.id, number: lot.number, item: { id: item.id } }}
          onDone={refresh}
          {...dialog("convert")}
        />
      )}
    </section>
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
