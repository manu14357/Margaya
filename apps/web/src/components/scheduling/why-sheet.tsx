import { Link } from "@tanstack/react-router";
import { Check, CircleAlert, Clock, Info, Pin } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  errorText,
  LoadError,
  OptionSelect,
  useFormatMinutes,
} from "@/components/maintenance/maintenance-common";
import { orderLink } from "@/components/production/order-ui";
import { OperationStatusBadge } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetPanel } from "@/components/ui/sheet";
import { SheetHeaderBar } from "@/components/ui/sheet-header-bar";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  OperationWhy,
  PlanOrder,
  UpdatePlanOperation,
} from "@/fetchers/scheduling/schedule";
import { usePlanMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import { useOperationWhy } from "@/hooks/queries/scheduling/use-schedule";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { shiftSpanText } from "@/lib/hours";
import { fromZonedInput, toZonedInput } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import {
  DEADLINES,
  type ScheduleFormat,
  useDeadlineLabels,
  useDescribeDelay,
  useHoursSourceLabels,
  useStaleReasonLabels,
} from "./schedule-words";
import { WhatIfSection } from "./what-if";

const LINK =
  "h-auto px-0 text-muted-foreground underline decoration-muted-foreground/50 hover:text-foreground";

/** A label and its value; like a property row, in the width of a sheet. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-x-3 py-1 text-sm sm:grid-cols-[8.5rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="font-semibold text-sm">{title}</h3>
      {children}
    </section>
  );
}

/** A moment people can set by hand, and give back to the plan. */
function MomentField({
  label,
  hint,
  value,
  set,
  empty,
  format,
  timeZone,
  onSave,
  clearLabel,
  setLabel,
}: {
  label: string;
  hint: string;
  value: string | null;
  /** Whether a person chose it. */
  set: boolean;
  empty: string;
  format: ScheduleFormat;
  timeZone: string;
  /** Left out for people who may not plan. */
  onSave?: (value: string | null, done: () => void) => void;
  clearLabel: string;
  setLabel: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const close = () => setDraft(null);
  const instant = draft ? fromZonedInput(draft, timeZone) : null;
  return (
    <Fact label={label}>
      {draft === null ? (
        <div className="flex flex-wrap items-baseline gap-x-2">
          {(value || empty) && (
            <span className="tabular-nums">
              {value ? format.when(value) : empty}
            </span>
          )}
          {onSave && (
            <span className="flex items-baseline gap-3 pointer-coarse:gap-5">
              <Button
                variant="link"
                size="xs"
                className={LINK}
                onClick={() => setDraft(toZonedInput(value, timeZone))}
              >
                {set || value ? t("scheduling:why.change") : setLabel}
              </Button>
              {set && (
                <Button
                  variant="link"
                  size="xs"
                  className={LINK}
                  onClick={() => onSave(null, close)}
                >
                  {clearLabel}
                </Button>
              )}
            </span>
          )}
          <span className="w-full text-muted-foreground text-xs">{hint}</span>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (instant) onSave?.(instant, close);
          }}
        >
          <Input
            type="datetime-local"
            aria-label={label}
            value={draft}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            className="w-full min-w-0 sm:w-56"
          />
          <Button type="submit" size="sm" disabled={!instant}>
            {t("scheduling:why.save")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={close}>
            {t("scheduling:why.cancel")}
          </Button>
        </form>
      )}
    </Fact>
  );
}

function Why({
  workspaceId,
  why,
  format,
  timeZone,
}: {
  workspaceId: string;
  why: OperationWhy;
  format: ScheduleFormat;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const minutes = useFormatMinutes();
  const quantity = useFormatQuantity();
  const describe = useDescribeDelay(format);
  const sources = useHoursSourceLabels();
  const stale = useStaleReasonLabels();
  const deadlines = useDeadlineLabels();
  const { canUpdateSchedule } = useWorkspacePermission();
  const { operation, deadline } = usePlanMutations(workspaceId);
  const { order } = why;
  const mayPlan = canUpdateSchedule();

  const failed = (error: unknown) =>
    toast.error(errorText(error, t("scheduling:why.saveFailed")));
  const save =
    (field: keyof UpdatePlanOperation) =>
    (value: string | null, done: () => void) =>
      operation.mutate(
        { operationId: why.id, [field]: value },
        {
          onSuccess: () => {
            done();
            toast.success(t("scheduling:why.saved"));
          },
          onError: failed,
        },
      );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <OperationStatusBadge status={why.status} />
        {why.assignee && (
          <span className="text-muted-foreground text-xs">
            {why.assignee.name}
          </span>
        )}
      </div>

      <section
        aria-label={t("scheduling:why.reason")}
        className="space-y-1.5 rounded-lg border border-border bg-card p-3 text-sm"
      >
        <p className="font-medium tabular-nums">
          {why.start && why.end
            ? `${format.when(why.start)} – ${format.when(why.end)}`
            : t("scheduling:why.noTime")}
        </p>
        <p className="flex gap-2">
          {why.delay?.code === "pinned" ? (
            <Pin aria-hidden className="mt-0.5 size-4 shrink-0" />
          ) : (
            <Info
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
          )}
          <span className="min-w-0 break-words">
            {why.delay
              ? describe(why.delay, why.orderId)
              : t("scheduling:why.freeStart")}
          </span>
        </p>
        {why.behindTarget && (
          <p className="flex gap-2 text-warning-foreground">
            <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t("scheduling:timeline.behind")}
          </p>
        )}
        {order.stale && (
          <p className="text-muted-foreground text-xs">
            {t("scheduling:why.stale", {
              reason: order.staleReason
                ? stale[order.staleReason]
                : t("scheduling:reasons.stale.order"),
            })}
          </p>
        )}
        <AiWords
          workspaceId={workspaceId}
          app="scheduling"
          projectId={order.project.id}
          topic={{ kind: "operation", operationId: why.id }}
          label={t("ai:commercial.explain")}
        />
      </section>

      {/* The operation's own target, beside the order's dates: they are not
          the same thing, and only the order has a due date. */}
      <dl>
        <MomentField
          key={`need-${why.needBy}`}
          label={t("scheduling:why.needBy")}
          hint={
            why.needByPinned
              ? t("scheduling:why.needBySet")
              : why.needBy
                ? t("scheduling:why.needByAuto")
                : t("scheduling:why.needByHint")
          }
          value={why.needBy}
          set={why.needByPinned}
          empty="—"
          format={format}
          timeZone={timeZone}
          onSave={mayPlan ? save("needBy") : undefined}
          clearLabel={t("scheduling:why.reset")}
          setLabel={t("scheduling:why.change")}
        />
        {(mayPlan || why.pinnedStart) && (
          <MomentField
            key={`pin-${why.pinnedStart}`}
            label={t("scheduling:why.pinned")}
            hint={t("scheduling:why.pinnedHint")}
            value={why.pinnedStart}
            set={why.pinnedStart !== null}
            empty=""
            format={format}
            timeZone={timeZone}
            onSave={mayPlan ? save("pinnedStart") : undefined}
            clearLabel={t("scheduling:why.unpin")}
            setLabel={t("scheduling:why.pin")}
          />
        )}
        <Fact label={t("scheduling:why.orderFinish")}>
          {order.projectedEnd ? (
            <span className={cn(order.late && "text-destructive-foreground")}>
              {order.late && (
                <CircleAlert
                  aria-hidden
                  className="me-1 inline size-3.5 align-[-2px]"
                />
              )}
              {format.when(order.projectedEnd)}
              {order.late && ` · ${t("scheduling:parts.late")}`}
            </span>
          ) : (
            t("scheduling:why.noTime")
          )}
        </Fact>
        <Fact label={t("scheduling:why.orderDue")}>
          {order.dueDate ? format.day(order.dueDate) : "—"}
        </Fact>
        <Fact label={t("scheduling:why.deadline")}>
          {mayPlan ? (
            <OptionSelect
              size="sm"
              label={t("scheduling:why.deadline")}
              value={order.deadline}
              onChange={(value) => {
                const next = DEADLINES.find((one) => one === (value ?? "none"));
                if (next && next !== order.deadline) {
                  deadline.mutate(
                    { orderId: order.id, deadline: next },
                    {
                      onSuccess: () => toast.success(t("scheduling:why.saved")),
                      onError: failed,
                    },
                  );
                }
              }}
              options={DEADLINES.map((value) => ({
                value,
                label: deadlines[value],
              }))}
            />
          ) : (
            deadlines[order.deadline]
          )}
        </Fact>
      </dl>

      {mayPlan && (
        <WhatIfSection
          key={order.id}
          workspaceId={workspaceId}
          order={order}
          format={format}
        />
      )}

      {why.before.length > 0 && (
        <Block title={t("scheduling:why.before")}>
          <ul className="divide-y divide-border/60 rounded-md border border-border text-sm">
            {why.before.map((earlier) => (
              <li
                key={earlier.id}
                className="flex flex-wrap items-baseline gap-x-2 px-3 py-2"
              >
                <span className="min-w-0 break-words">
                  {earlier.order && `${earlier.order.number} · `}
                  {earlier.name}
                </span>
                <span className="ms-auto inline-flex items-center gap-1 text-muted-foreground text-xs tabular-nums">
                  {earlier.done ? (
                    <>
                      <Check aria-hidden className="size-3.5" />
                      {t("scheduling:why.done")}
                    </>
                  ) : earlier.end ? (
                    t("scheduling:why.until", {
                      date: format.when(earlier.end),
                    })
                  ) : (
                    t("scheduling:why.noEnd")
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {why.material.length > 0 && (
        <Block title={t("scheduling:why.material")}>
          <ul className="divide-y divide-border/60 rounded-md border border-border text-sm">
            {why.material.map(({ item, short, unit, expectedOn }) => (
              <li
                key={item.id}
                className="flex flex-wrap items-baseline gap-x-2 px-3 py-2"
              >
                <span className="min-w-0 break-words">
                  {item.name}{" "}
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {item.number}
                  </span>
                </span>
                <span className="ms-auto text-end text-muted-foreground text-xs">
                  {t("scheduling:why.short", {
                    quantity: quantity(short, unit),
                  })}
                  {" · "}
                  {expectedOn
                    ? t("scheduling:why.expected", {
                        date: format.day(expectedOn),
                      })
                    : t("scheduling:why.noArrival")}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      <Block title={t("scheduling:why.work")}>
        <dl>
          <Fact label={t("scheduling:why.work")}>
            {minutes(why.workMinutes)}
            {why.setupMinutes > 0 && (
              <span className="text-muted-foreground text-xs">
                {" · "}
                {t("scheduling:why.workSplit", {
                  setup: minutes(why.setupMinutes),
                  run: minutes(why.runMinutes),
                })}
              </span>
            )}
          </Fact>
          {why.remainingMinutes !== why.workMinutes && (
            <Fact label={t("scheduling:why.remaining")}>
              {minutes(why.remainingMinutes)}
            </Fact>
          )}
          {why.workCenter && (
            <>
              <Fact label={t("scheduling:why.workCenter")}>
                {why.workCenter.name}
              </Fact>
              <Fact label={t("scheduling:why.hours")}>
                {sources[why.workCenter.hoursFrom]}
                {why.workCenter.hours.map((shift) => (
                  <span
                    key={`${shift.name}-${shift.start}-${shift.days.join()}`}
                    className="block text-muted-foreground text-xs tabular-nums"
                  >
                    {[
                      shift.name,
                      shiftSpanText(shift.start, shift.end),
                      format.weekdays(shift.days),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ))}
              </Fact>
            </>
          )}
          {why.qualified && (
            <Fact label={t("scheduling:why.qualified")}>
              {why.qualified.length > 0
                ? why.qualified.map(({ name }) => name).join(", ")
                : t("scheduling:why.nobody")}
            </Fact>
          )}
        </dl>
      </Block>
    </div>
  );
}

/** Why an operation is planned when it is, and what a planner can change. */
export function WhySheet({
  workspaceId,
  operationId,
  order,
  format,
  timeZone,
  onClose,
}: {
  workspaceId: string;
  operationId: string | null;
  /** Known before the reasons are. */
  order: PlanOrder | null;
  format: ScheduleFormat;
  timeZone: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const why = useOperationWhy(workspaceId, operationId);
  const shown = why.data?.order ?? order;
  return (
    <Sheet
      open={operationId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right">
        <SheetHeaderBar
          title={why.data?.name ?? t("scheduling:why.title")}
          description={[shown?.number, shown?.item.name, shown?.customerName]
            .filter(Boolean)
            .join(" · ")}
        />
        <SheetPanel className="pb-6">
          {why.isError ? (
            <LoadError onRetry={() => void why.refetch()} />
          ) : !why.data ? (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-28 w-full" />
            </div>
          ) : (
            <>
              <Why
                key={why.data.id}
                workspaceId={workspaceId}
                why={why.data}
                format={format}
                timeZone={timeZone}
              />
              <div className="mt-5 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  render={
                    <Link
                      to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
                      params={{ workspaceId, operationId: why.data.id }}
                    />
                  }
                >
                  {t("scheduling:why.openOperation")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  render={orderLink(workspaceId, why.data.orderId)}
                >
                  {t("scheduling:why.openOrder", {
                    number: why.data.order.number,
                  })}
                </Button>
              </div>
            </>
          )}
        </SheetPanel>
      </SheetContent>
    </Sheet>
  );
}
