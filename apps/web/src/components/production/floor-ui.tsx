import { Link } from "@tanstack/react-router";
import { CircleAlert, Clock, Cog, User, Wrench } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import { useFormatQuantity } from "@/components/inventory/quantity";
import type { Notice } from "@/components/inventory/scan-floor";
import { ItemThumb } from "@/components/items/item-thumb";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import { useDescribeSkillProblem } from "@/components/people/operation-skills";
import ElapsedTime from "@/components/time-entry/elapsed-time";
import { Badge } from "@/components/ui/badge";
import type { FloorCard, TimerKind } from "@/fetchers/production/floor";
import type { Sent } from "@/hooks/mutations/production/use-floor-mutations";
import { cn } from "@/lib/cn";
import { formatDateShort } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { useOfflineTasks } from "@/lib/offline-tasks/runtime";
import {
  type PostingProblem,
  PREFLIGHT_WARNINGS_CODE,
  readPreflight,
} from "@/lib/posting/preflight";
import { myTimer } from "@/lib/production-floor";
import { useDescribeMaterialProblem } from "./material-ui";
import { OperationStatusBadge, QuantityProgress } from "./status";

// What the floor screens share: the words of a refusal, sending an action
// with its questions and its message, and the card of an operation.

export const BIG_BUTTON = "h-14 w-full text-base sm:h-14 sm:text-base";

export function useTimerLabels(): Record<TimerKind, string> {
  const { t } = useTranslation();
  return {
    setup: t("production:floor.timers.setup"),
    labour: t("production:floor.timers.labour"),
    machine: t("production:floor.timers.machine"),
  };
}

export const TIMER_ICONS = {
  setup: Wrench,
  labour: User,
  machine: Cog,
} satisfies Record<TimerKind, unknown>;

/** The floor's sentence for a problem code; the stock screens' for the rest. */
export function useDescribeFloorProblem(unit?: string) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const describeMaterial = useDescribeMaterialProblem();
  const describeSkill = useDescribeSkillProblem();
  return useCallback(
    (problem: PostingProblem): string => {
      const values = problem.values ?? {};
      const text = (key: string) => String(values[key] ?? "");
      const pieces = (key: string) => format(text(key) || "0", unit);
      switch (problem.code) {
        case "order_not_released":
          return t("production:floor.problems.notReleased", {
            number: text("number"),
          });
        case "order_paused":
          return t("production:floor.problems.orderPaused", {
            number: text("number"),
          });
        case "order_finished":
          return t("production:floor.problems.orderFinished", {
            number: text("number"),
          });
        case "operation_finished":
          return t("production:floor.problems.finished");
        case "operation_cancelled":
          return t("production:floor.problems.cancelled");
        case "operation_waiting":
          return t("production:floor.problems.waiting", {
            operations: text("before"),
          });
        case "work_center_down":
          return t("production:floor.problems.down", {
            workCenter: text("workCenter"),
          });
        case "work_center_in_maintenance":
          return t("production:floor.problems.maintained", {
            workCenter: text("workCenter"),
          });
        case "work_center_missing":
          return t("production:floor.problems.noWorkCenter");
        case "operation_outside":
          return t("production:floor.problems.outside", {
            supplier: text("supplier"),
          });
        case "machine_busy":
          return values.number
            ? t("production:floor.problems.machineBusy", {
                number: text("number"),
                operation: text("operation"),
              })
            : t("production:floor.problems.machineBusyElsewhere");
        case "lot_on_hold":
          return t("production:floor.problems.onHold", {
            numbers: text("numbers"),
          });
        case "unit_unknown":
          return t("production:floor.problems.unitUnknown");
        case "unit_required":
          return t("production:floor.problems.unitRequired");
        case "unit_quantity":
          return t("production:floor.problems.unitQuantity");
        case "unit_scrapped":
          return t("production:floor.problems.unitScrapped", {
            number: text("number"),
          });
        case "unit_reported":
          return t("production:floor.problems.unitReported", {
            number: text("number"),
          });
        case "reason_required":
          return t("production:floor.problems.reasonRequired");
        case "over_completion":
          return t("production:floor.problems.tooMany", {
            good: pieces("good"),
            target: pieces("target"),
          });
        case "scrap_above_planned":
          return t("production:floor.problems.tooMuchScrap", {
            scrapped: pieces("scrapped"),
            target: pieces("target"),
          });
        case "more_than_passed_on":
          return t("production:floor.problems.moreThanPassedOn", {
            used: pieces("used"),
            arrived: pieces("arrived"),
          });
        case "already_received":
          return t("production:floor.problems.alreadyReceived", {
            received: pieces("received"),
          });
        case "nothing_reported":
          return t("production:floor.problems.nothingReported");
        case "finish_short":
          return t("production:floor.problems.short", {
            short: pieces("short"),
            target: pieces("target"),
          });
        case "short_reason_required":
          return t("production:floor.problems.shortReason");
        case "steps_open":
          return t("production:floor.problems.stepsOpen", {
            steps: text("steps"),
          });
        case "steps_failed":
          return t("production:floor.problems.stepsFailed", {
            steps: text("steps"),
          });
        case "inspection_open":
          return t("production:floor.problems.inspectionOpen", {
            name: text("name"),
          });
        case "inspection_failed":
          return t("production:floor.problems.inspectionFailed", {
            name: text("name"),
          });
        case "inspection_lot_open":
          return t("production:floor.problems.inspectionLotOpen", {
            number: text("number"),
          });
        case "inspection_lot_rejected":
          return t("production:floor.problems.inspectionLotRejected", {
            number: text("number"),
          });
        case "instruction_not_started":
        case "instruction_not_finished":
          return t("production:floor.problems.instructionOpen");
        case "timers_running":
          return t("production:floor.problems.timersRunning");
        case "earlier_work_counted":
          return t("production:orders.earlier.counted", {
            items: text("items"),
          });
        case "inspection_lot_missing":
          return t("production:floor.problems.inspectionLotMissing");
        case "earlier_timer_running":
          return t("production:orders.earlier.timerRunning");
        case "earlier_time_overlaps":
          return t("production:orders.earlier.overlaps");
        case "earlier_machine_overlaps":
          return t("production:orders.earlier.machineOverlaps");
        case "process_elsewhere":
          return t("production:floor.problems.processElsewhere", {
            workCenter: text("workCenter"),
          });
        case "assignee_no_access":
          return t("production:floor.problems.assigneeNoAccess");
        default:
          return describeSkill(problem) ?? describeMaterial(problem);
      }
    },
    [describeMaterial, describeSkill, format, t, unit],
  );
}

/**
 * Sends floor actions, one at a time. Warnings open the dialog (render
 * `dialog` once); what happened, or why not, is the `notice`.
 */
export function useFloorPosting(unit?: string) {
  const { t } = useTranslation();
  const describe = useDescribeFloorProblem(unit);
  const preflight = usePreflight<true>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [doing, setDoing] = useState<string | null>(null);
  const busy = useRef(false);
  const { enabled, online } = useOfflineTasks();

  const run = async <T,>(
    /** Which button is busy. */
    name: string,
    send: (extra: { acknowledgedWarnings?: string[] }) => Promise<Sent<T>>,
    done?: (data: T | null) => string | null | undefined,
    /**
     * Warnings the page knows of already. Without a connection they are
     * asked here: the server would send the change back hours later, and
     * everything after it would wait for an answer.
     */
    known: readonly PostingProblem[] = [],
  ): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setDoing(name);
    setNotice(null);
    await preflight
      .run(async (codes) => {
        try {
          const ask = known.filter(({ severity }) => severity === "warn");
          if (enabled && !online && codes.length === 0 && ask.length > 0) {
            throw new HttpError(
              409,
              JSON.stringify({ code: PREFLIGHT_WARNINGS_CODE, problems: ask }),
            );
          }
          const { queued, data } = await send(
            codes.length > 0 ? { acknowledgedWarnings: codes } : {},
          );
          navigator.vibrate?.(60);
          const text = done?.(data);
          // What waits on this device is told by WaitingChanges, until it's sent.
          if (text && !queued) setNotice({ tone: "success", text });
          return true;
        } catch (caught) {
          if (!readPreflight(caught)) {
            setNotice({
              tone: "error",
              text:
                caught instanceof HttpError
                  ? inventoryErrorText(caught, t("production:floor.failed"))
                  : t("production:floor.unreachable"),
            });
          }
          throw caught;
        }
      })
      // Already shown, by the dialog or the notice.
      .catch(() => undefined);
    busy.current = false;
    setDoing(null);
  };

  return {
    run,
    notice,
    setNotice,
    /** The name of the action being sent, or null. */
    doing: doing ?? (preflight.pending ? "acknowledged" : null),
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}

export type FloorPosting = ReturnType<typeof useFloorPosting>;

/** Actions of an operation, or of a run, that still wait on this device. */
export function WaitingChanges(about: {
  operationId?: string;
  runId?: string;
}) {
  const { t } = useTranslation();
  const { items } = useOfflineTasks();
  const mine = items.filter(
    (item) =>
      (about.runId
        ? item.payload.runId === about.runId
        : item.payload.operationId === about.operationId) &&
      item.state !== "synced",
  );
  if (mine.length === 0) return null;
  const refused = mine.filter((item) => item.state === "attention");
  return (
    <p
      role="status"
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3 text-base",
        refused.length > 0
          ? "border-warning/40 bg-warning/8 text-warning-foreground"
          : "border-border bg-muted/40",
      )}
    >
      <Clock aria-hidden className="mt-0.5 size-5 shrink-0" />
      <span className="min-w-0 break-words">
        {refused.length > 0
          ? t("production:floor.refusedHere", { count: refused.length })
          : t("production:floor.waitingHere", { count: mine.length })}
      </span>
    </p>
  );
}

export const usePriorityLabels = () => {
  const { t } = useTranslation();
  return {
    low: t("production:orders.priority.low"),
    normal: t("production:orders.priority.normal"),
    high: t("production:orders.priority.high"),
    urgent: t("production:orders.priority.urgent"),
  } satisfies Record<FloorCard["order"]["priority"], string>;
};

/** High and urgent in words; the rest is not worth a chip. */
export function PriorityChip({
  priority,
}: {
  priority: FloorCard["order"]["priority"];
}) {
  const labels = usePriorityLabels();
  if (priority !== "high" && priority !== "urgent") return null;
  return (
    <Badge variant={priority === "urgent" ? "error" : "warning"}>
      {labels[priority]}
    </Badge>
  );
}

/** "Due 12 Dec", red with an icon once it is late. */
export function DueText({ order }: { order: FloorCard["order"] }) {
  const { t, i18n } = useTranslation();
  if (!order.dueDate) return null;
  const date = formatDateShort(`${order.dueDate}T00:00:00`, i18n.language);
  return order.late ? (
    <span className="inline-flex items-center gap-1 font-medium text-destructive-foreground">
      <CircleAlert aria-hidden className="size-3.5" />
      {t("production:floor.late", { date })}
    </span>
  ) : (
    <span>{t("production:floor.due", { date })}</span>
  );
}

/** The kinds of work that run at a card now, and whose. */
export function RunningNow({ card }: { card: Pick<FloorCard, "running"> }) {
  const { t } = useTranslation();
  const labels = useTimerLabels();
  if (card.running.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5 text-sm">
      {card.running.map((timer) => {
        const Icon = TIMER_ICONS[timer.kind];
        return (
          <li key={timer.id} className="flex min-w-0 items-center gap-1.5">
            <Icon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 truncate">
              {timer.kind === "machine"
                ? labels.machine
                : [
                    timer.mine
                      ? t("production:floor.you")
                      : (timer.user?.name ?? t("production:floor.someone")),
                    timer.kind === "setup" && labels.setup,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
            <ElapsedTime
              startTime={timer.startedAt}
              className="ms-auto shrink-0 ps-2 font-medium tabular-nums"
            />
          </li>
        );
      })}
    </ul>
  );
}

/** One operation as a large card that opens it. */
export function FloorCardLink({
  workspaceId,
  card,
  place = true,
}: {
  workspaceId: string;
  card: FloorCard;
  /** Names the work center; a station's own list leaves it out. */
  place?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
      params={{ workspaceId, operationId: card.id }}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-4 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring",
        myTimer(card) && "border-primary/50 ring-1 ring-primary/30",
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <ItemThumb
          workspaceId={workspaceId}
          picture={card.item.picture}
          className="size-11"
        />
        <span className="min-w-0 flex-1">
          <span className="block break-words font-semibold text-base leading-snug">
            {card.name}
          </span>
          <span className="block break-words text-muted-foreground text-sm">
            {card.item.name}
          </span>
        </span>
        <OperationStatusBadge
          status={card.status}
          className="shrink-0 text-sm sm:text-sm"
        />
      </span>
      <QuantityProgress
        good={card.goodQuantity}
        scrapped={card.scrappedQuantity}
        target={card.targetQuantity}
        unit={card.item.unit}
      />
      <RunningNow card={card} />
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <PriorityChip priority={card.order.priority} />
        {card.rework && (
          <Badge variant="info">{t("production:floor.reworkOperation")}</Badge>
        )}
        <MetaLine
          className="text-sm"
          parts={[
            card.order.number,
            place && (card.workCenter?.name ?? card.workCenterText),
            card.order.dueDate && <DueText key="due" order={card.order} />,
            card.order.customerName,
          ].filter((part) => part !== false)}
        />
      </span>
    </Link>
  );
}

/** A heading with the cards under it; nothing when there are none. */
export function FloorCards({
  title,
  cards,
  workspaceId,
  place,
  empty,
}: {
  title: ReactNode;
  cards: readonly FloorCard[];
  workspaceId: string;
  place?: boolean;
  /** Said when there is none; left out, the whole part is. */
  empty?: string;
}) {
  if (cards.length === 0 && !empty) return null;
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="flex items-baseline gap-2 font-semibold text-lg">
        {title}
        {cards.length > 0 && (
          <span className="font-normal text-base text-muted-foreground tabular-nums">
            {cards.length}
          </span>
        )}
      </h2>
      {cards.length === 0 ? (
        <p className="rounded-lg border border-border border-dashed px-4 py-6 text-center text-base text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {cards.map((card) => (
            <li key={card.id} className="min-w-0">
              <FloorCardLink
                workspaceId={workspaceId}
                card={card}
                place={place}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
