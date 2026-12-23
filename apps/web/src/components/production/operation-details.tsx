import { Link } from "@tanstack/react-router";
import { MessageSquareWarning, Undo2, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { FloorEmpty } from "@/components/inventory/scan-floor";
import { useFormatMinutes } from "@/components/maintenance/maintenance-common";
import { IssueFormDialog } from "@/components/quality/issue-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  FloorOperation,
  FloorReport,
  UnitTraveler,
} from "@/fetchers/production/floor";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { isOpen } from "@/lib/production-floor";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { BIG_BUTTON, type FloorPosting } from "./floor-ui";
import { OperationStatusBadge } from "./status";

export function useReportLabels() {
  const { t } = useTranslation();
  return {
    good: t("production:floor.report.good"),
    scrap: t("production:floor.report.scrap"),
    rework: t("production:floor.report.rework"),
  } satisfies Record<FloorReport["kind"], string>;
}

/** What was reported here, newest first; a slip is taken back, not deleted. */
export function OperationReports({
  operation,
  actions,
  posting,
}: {
  operation: FloorOperation;
  actions: OperationActions;
  posting: FloorPosting;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const labels = useReportLabels();
  if (operation.reports.length === 0) {
    return <FloorEmpty>{t("production:floor.reports.empty")}</FloorEmpty>;
  }
  return (
    <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
      {operation.reports.map((report) => (
        <li
          key={report.id}
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
        >
          <div className="min-w-0 flex-1">
            <p className="break-words text-base">
              <span className="font-medium tabular-nums">
                {format(report.quantity, operation.item.unit)}
              </span>{" "}
              {labels[report.kind]}
              {report.lotNumber && ` · ${report.lotNumber}`}
              {report.reason && ` · ${report.reason}`}
            </p>
            <p className="break-words text-muted-foreground text-sm">
              {[
                report.recordedBy?.name,
                formatDateTime(report.recordedAt, i18n.language),
                report.note,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          {report.reversed && (
            <Badge variant="outline" className="text-sm sm:text-sm">
              {t("production:floor.reports.takenBack")}
            </Badge>
          )}
          {report.reversesId && (
            <Badge variant="outline" className="text-sm sm:text-sm">
              {t("production:floor.reports.correction")}
            </Badge>
          )}
          {report.canReverse && (
            <Button
              variant="outline"
              size="xl"
              loading={posting.doing === `reverse-${report.id}`}
              onClick={() =>
                void posting.run(
                  `reverse-${report.id}`,
                  async () => ({
                    queued: false,
                    data: await actions.reverse.mutateAsync({ id: report.id }),
                  }),
                  () => t("production:floor.reports.takenBackDone"),
                )
              }
            >
              <Undo2 aria-hidden />
              {t("production:floor.reports.takeBack")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A label and its value, in two columns that stay readable. */
export function Fact({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="break-words text-base">{children}</dd>
    </div>
  );
}

export const FACTS =
  "grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-border bg-card p-4 md:grid-cols-3";

type Neighbour =
  | FloorOperation["before"][number]
  | UnitTraveler["operations"][number];

function Neighbours({
  workspaceId,
  title,
  operations,
}: {
  workspaceId: string;
  title: string;
  operations: readonly Neighbour[];
}) {
  if (operations.length === 0) return null;
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="font-medium text-base">{title}</h3>
      <ul className="flex flex-col gap-2">
        {operations.map((operation) => (
          <li key={operation.id}>
            <OperationLink workspaceId={workspaceId} operation={operation} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Another operation of the order, as a row that opens it. */
export function OperationLink({
  workspaceId,
  operation,
  detail,
  unit,
}: {
  workspaceId: string;
  operation: Pick<Neighbour, "id" | "name" | "status" | "workCenter">;
  detail?: ReactNode;
  /** The serial number in hand. */
  unit?: string;
}) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
      params={{ workspaceId, operationId: operation.id }}
      search={{ unit }}
      className="flex min-h-16 min-w-0 items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0">
        <span className="block break-words font-medium text-base">
          {operation.name}
        </span>
        {(operation.workCenter || detail) && (
          <span className="block break-words text-muted-foreground text-sm">
            {operation.workCenter?.name}
            {operation.workCenter && detail ? " · " : ""}
            {detail}
          </span>
        )}
      </span>
      <OperationStatusBadge
        status={operation.status}
        className="shrink-0 text-sm sm:text-sm"
      />
    </Link>
  );
}

/** The order around the operation, the time spent, and what it comes after. */
export function OperationDetails({
  workspaceId,
  operation,
}: {
  workspaceId: string;
  operation: FloorOperation;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const minutes = useFormatMinutes();
  const onDevice = useSharedDeviceMode();
  const { order, item } = operation;
  const spent = (seconds: number) => minutes(seconds / 60);
  return (
    <div className="flex min-w-0 flex-col gap-5">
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
        <Fact label={t("production:floor.details.item")}>
          {[item.number, item.revision].filter(Boolean).join(" ")}
        </Fact>
        <Fact label={t("production:floor.details.orderQuantity")}>
          {format(operation.orderQuantity, item.unit)}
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
        {operation.assignee && (
          <Fact label={t("production:floor.details.assignee")}>
            {operation.assignee.name}
          </Fact>
        )}
        <Fact label={t("production:floor.details.planned")}>
          {minutes(operation.plannedMinutes)}
        </Fact>
        <Fact label={t("production:floor.details.myTime")}>
          {spent(operation.mySeconds)}
        </Fact>
        <Fact label={t("production:floor.details.allTime")}>
          {spent(operation.totalSeconds)}
        </Fact>
        {operation.machineSeconds > 0 && (
          <Fact label={t("production:floor.details.machineTime")}>
            {spent(operation.machineSeconds)}
          </Fact>
        )}
      </dl>
      {operation.orderNotes && (
        <section className="flex min-w-0 flex-col gap-2">
          <h3 className="font-medium text-base">
            {t("production:floor.details.notes")}
          </h3>
          <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-4 text-base">
            {operation.orderNotes}
          </p>
        </section>
      )}
      <Neighbours
        workspaceId={workspaceId}
        title={t("production:floor.details.before")}
        operations={operation.before}
      />
      <Neighbours
        workspaceId={workspaceId}
        title={t("production:floor.details.after")}
        operations={operation.after}
      />
      <ProblemButtons workspaceId={workspaceId} operation={operation} />
    </div>
  );
}

/** Says that the machine or the pieces are not right. */
function ProblemButtons({
  workspaceId,
  operation,
}: {
  workspaceId: string;
  operation: FloorOperation;
}) {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canCreateMaintenance, canCreateQualityIssues } =
    useWorkspacePermission();
  const [open, setOpen] = useState(false);
  const machine = isEnabled("maintenance") && canCreateMaintenance();
  // A device reports machines only; quality issues are not floor work there.
  const quality = isEnabled("quality") && canCreateQualityIssues() && !onDevice;
  if ((!machine && !quality) || !isOpen(operation.status)) return null;
  return (
    <section className="flex min-w-0 flex-col gap-2 border-border border-t pt-5">
      <h3 className="font-medium text-base">
        {t("production:floor.problem.title")}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {machine && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/maintenance/request"
                params={{ workspaceId }}
                search={
                  operation.workCenter
                    ? { workCenterId: operation.workCenter.id }
                    : {}
                }
              />
            }
          >
            <Wrench aria-hidden />
            {t("production:floor.problem.machine")}
          </Button>
        )}
        {quality && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            onClick={() => setOpen(true)}
          >
            <MessageSquareWarning aria-hidden />
            {t("production:floor.problem.quality")}
          </Button>
        )}
      </div>
      {quality && (
        <IssueFormDialog
          workspaceId={workspaceId}
          open={open}
          onOpenChange={setOpen}
          defaults={{
            projectId: operation.project.id,
            title: `${operation.item.name}: `,
            description: `${operation.order.number} · ${operation.name}`,
            itemId: operation.item.id,
            itemName: operation.item.name,
          }}
        />
      )}
    </section>
  );
}
