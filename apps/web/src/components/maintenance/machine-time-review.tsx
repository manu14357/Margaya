import { Link } from "@tanstack/react-router";
import { Ban, ClipboardCheck, Timer, Undo2 } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PickRow } from "@/components/inventory/scan-choices";
import { useDescribeFloorProblem } from "@/components/production/floor-ui";
import { OperationStatusBadge } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { MachineTime } from "@/fetchers/maintenance/machines";
import {
  useAssignMachineTime,
  useDismissMachineTime,
  useReopenMachineTime,
} from "@/hooks/mutations/maintenance/use-machine-mutations";
import {
  useMachineTime,
  useMachineTimeOperations,
} from "@/hooks/queries/maintenance/use-machines";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDate } from "@/lib/format";
import { formatWhen } from "@/lib/maintenance/datetime";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import {
  EmptyState,
  errorText,
  ListRowStatic,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  useFormatMinutes,
} from "./maintenance-common";

const minutesBetween = (from: string, to: string) =>
  (new Date(to).getTime() - new Date(from).getTime()) / 60_000;

/** "Dec 9, 10:05 AM – 10:35 AM", and both days when it ran past midnight. */
function useSpanText() {
  const { i18n } = useTranslation();
  return ({ startedAt, endedAt }: MachineTime) => {
    const sameDay =
      new Date(startedAt).toDateString() === new Date(endedAt).toDateString();
    const end = sameDay
      ? formatDate(
          endedAt,
          { hour: "numeric", minute: "2-digit" },
          i18n.language,
        )
      : formatWhen(endedAt, i18n.language);
    return `${formatWhen(startedAt, i18n.language)} – ${end}`;
  };
}

/** The sentence of a refusal: the floor's words for its problems. */
function useRefusalText() {
  const { t } = useTranslation();
  const describe = useDescribeFloorProblem();
  return (caught: unknown) => {
    const refusal = readPreflight(caught);
    if (!refusal) {
      return errorText(caught, t("maintenance:machines.time.saveError"));
    }
    return refusal.problems
      .map((problem) =>
        problem.code === "machine_time_overlaps"
          ? t("maintenance:machines.time.overlaps")
          : describe(problem),
      )
      .join(" ");
  };
}

/** Running time no operation could take, and what people decided about it. */
export function MachineTimeReview({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const minutes = useFormatMinutes();
  const spanText = useSpanText();
  const refusalText = useRefusalText();
  const { canReportWorkOrders } = useWorkspacePermission();
  const mayBook = canReportWorkOrders();
  const [status, setStatus] = useState<"open" | "decided">("open");
  const list = useMachineTime(workspaceId, status);
  const reopen = useReopenMachineTime(workspaceId);
  const [assigning, setAssigning] = useState<MachineTime | null>(null);
  const [dismissing, setDismissing] = useState<MachineTime | null>(null);
  const items = list.data?.items ?? [];

  const takeBack = async (time: MachineTime) => {
    try {
      await reopen.mutateAsync(time.id);
    } catch (caught) {
      toast.error(refusalText(caught));
    }
  };
  const outcome = (time: MachineTime) => {
    if (time.status === "dismissed") {
      return t("maintenance:machines.time.dismissed", { reason: time.note });
    }
    if (time.status === "expired") {
      return t("maintenance:machines.time.expired");
    }
    if (!time.operation) return t("maintenance:machines.time.assigned");
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
        params={{ workspaceId, orderId: time.operation.order.id }}
        className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {`${time.operation.order.number} · ${time.operation.name}`}
      </Link>
    );
  };

  let content: React.ReactNode;
  if (list.isPending) {
    content = <RowsSkeleton />;
  } else if (list.isError) {
    content = <LoadError onRetry={() => void list.refetch()} />;
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<Timer aria-hidden />}
        title={
          status === "open"
            ? t("maintenance:machines.time.emptyTitle")
            : t("maintenance:machines.time.emptyDecidedTitle")
        }
        description={t("maintenance:machines.time.emptyDescription")}
      />
    );
  } else {
    content = (
      <>
        <ListRows label={t("maintenance:machines.time.title")}>
          {items.map((time) => (
            <li key={time.id}>
              <ListRowStatic
                title={time.workCenter.name}
                meta={
                  <MetaLine
                    parts={[
                      <span
                        key="length"
                        className="font-medium text-foreground tabular-nums"
                      >
                        {minutes(minutesBetween(time.startedAt, time.endedAt))}
                      </span>,
                      spanText(time),
                      status === "decided" && outcome(time),
                      time.decidedBy?.name,
                    ]}
                  />
                }
                actions={
                  <div className="flex flex-col items-stretch gap-1 py-1.5 sm:flex-row sm:items-center sm:py-0">
                    {status === "open" && (
                      <>
                        {mayBook && (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => setAssigning(time)}
                          >
                            <ClipboardCheck aria-hidden />
                            {t("maintenance:machines.time.assign")}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setDismissing(time)}
                        >
                          <Ban aria-hidden />
                          {t("maintenance:machines.time.dismiss")}
                        </Button>
                      </>
                    )}
                    {(time.status === "assigned" ||
                      time.status === "dismissed") &&
                      mayBook && (
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={reopen.isPending}
                          onClick={() => void takeBack(time)}
                        >
                          <Undo2 aria-hidden />
                          {t("maintenance:machines.time.reopen")}
                        </Button>
                      )}
                  </div>
                }
              />
            </li>
          ))}
        </ListRows>
        {(list.data?.total ?? 0) > items.length && (
          <p className="px-3 py-3 text-muted-foreground text-xs sm:px-4">
            {t("maintenance:machines.time.cut", {
              shown: items.length,
              total: list.data?.total,
            })}
          </p>
        )}
      </>
    );
  }

  return (
    <>
      <ListToolbar>
        <OptionSelect
          size="sm"
          label={t("maintenance:machines.time.filter")}
          value={status}
          onChange={(value) => setStatus(value === "decided" ? value : "open")}
          options={[
            { value: "open", label: t("maintenance:machines.time.open") },
            { value: "decided", label: t("maintenance:machines.time.decided") },
          ]}
        />
        <p className="min-w-0 flex-1 basis-60 py-1 text-muted-foreground text-xs">
          {t("maintenance:machines.time.hint")}
        </p>
      </ListToolbar>
      {content}
      <AssignDialog
        key={`assign-${assigning?.id}`}
        workspaceId={workspaceId}
        time={assigning}
        onClose={() => setAssigning(null)}
      />
      <DismissDialog
        key={`dismiss-${dismissing?.id}`}
        workspaceId={workspaceId}
        time={dismissing}
        onClose={() => setDismissing(null)}
      />
    </>
  );
}

/** Picks the operation the machine ran for: the likely ones first. */
function AssignDialog({
  workspaceId,
  time,
  onClose,
}: {
  workspaceId: string;
  time: MachineTime | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const minutes = useFormatMinutes();
  const spanText = useSpanText();
  const refusalText = useRefusalText();
  const assign = useAssignMachineTime(workspaceId);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const found = useMachineTimeOperations(
    workspaceId,
    time?.id ?? null,
    useDeferredValue(q.trim()),
  );
  const operations = found.data?.operations ?? [];

  const pick = async (operationId: string) => {
    if (!time) return;
    setError(null);
    try {
      await assign.mutateAsync({ id: time.id, operationId });
      toast.success(t("maintenance:machines.time.assignDone"));
      onClose();
    } catch (caught) {
      setError(refusalText(caught));
    }
  };

  return (
    <Dialog
      open={time !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t("maintenance:machines.time.assignTitle")}
          </DialogTitle>
          <DialogDescription>
            {time &&
              `${time.workCenter.name} · ${spanText(time)} · ${minutes(minutesBetween(time.startedAt, time.endedAt))}`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <Input
            type="search"
            value={q}
            maxLength={200}
            onChange={(event) => setQ(event.target.value)}
            placeholder={t("maintenance:machines.time.search")}
            aria-label={t("maintenance:machines.time.search")}
          />
          {error && (
            <p role="alert" className="text-destructive-foreground text-sm">
              {error}
            </p>
          )}
          {found.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : found.isError ? (
            <LoadError onRetry={() => void found.refetch()} />
          ) : operations.length === 0 ? (
            <p className="py-4 text-center text-muted-foreground text-sm">
              {q.trim()
                ? t("maintenance:machines.time.noMatch")
                : t("maintenance:machines.time.noOperation")}
            </p>
          ) : (
            <ul className="space-y-2">
              {operations.map((operation) => (
                <li key={operation.id}>
                  <PickRow
                    disabled={assign.isPending}
                    title={`${operation.order.number} · ${operation.name}`}
                    detail={[
                      `${operation.item.number} ${operation.item.name}`,
                      operation.workCenterName !== time?.workCenter.name &&
                        operation.workCenterName,
                      operation.workedThen &&
                        t("maintenance:machines.time.workedThen"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    value={<OperationStatusBadge status={operation.status} />}
                    onClick={() => void pick(operation.id)}
                  />
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("maintenance:common.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DismissDialog({
  workspaceId,
  time,
  onClose,
}: {
  workspaceId: string;
  time: MachineTime | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const spanText = useSpanText();
  const dismiss = useDismissMachineTime(workspaceId);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!time) return;
    setError(null);
    try {
      await dismiss.mutateAsync({ id: time.id, reason: reason.trim() });
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("maintenance:machines.time.saveError")));
    }
  };

  return (
    <Dialog
      open={time !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("maintenance:machines.time.dismissTitle")}
            </DialogTitle>
            <DialogDescription>
              {time && `${time.workCenter.name} · ${spanText(time)}`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-1.5">
            <Label htmlFor={reasonId}>
              {t("maintenance:machines.time.reason")}
            </Label>
            <Input
              id={reasonId}
              required
              maxLength={500}
              value={reason}
              placeholder={t("maintenance:machines.time.reasonPlaceholder")}
              onChange={(event) => setReason(event.target.value)}
            />
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("maintenance:common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!reason.trim()}
              loading={dismiss.isPending}
            >
              {t("maintenance:machines.time.dismiss")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
