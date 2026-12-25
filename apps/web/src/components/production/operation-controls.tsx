import { compareDecimal } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  CheckCheck,
  Pause,
  Play,
  RotateCcw,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { NoticeBar } from "@/components/inventory/scan-floor";
import ElapsedTime from "@/components/time-entry/elapsed-time";
import { Button } from "@/components/ui/button";
import type {
  FinishedOperation,
  FloorOperation,
  ReportKind,
  TimerKind,
} from "@/fetchers/production/floor";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import { cn } from "@/lib/cn";
import { isOpen, machineTimer, myTimer } from "@/lib/production-floor";
import {
  type FloorPosting,
  RunningNow,
  TIMER_ICONS,
  useTimerLabels,
  WaitingChanges,
} from "./floor-ui";
import { FinishPanel, ProblemList, useFinish } from "./operation-finish";
import { ReportPanel } from "./operation-report";
import {
  StoppedSince,
  StopReasonPanel,
  unexplainedStop,
} from "./operation-stop";

// The controls of an operation: timers, pieces, finish. A thumb's reach on
// a phone, large on a tablet at the machine.

const TALL =
  "h-14 w-full min-w-0 flex-row gap-2 text-base sm:h-14 sm:text-base md:h-24 md:flex-col md:gap-1.5 md:text-lg [&_svg]:size-5 md:[&_svg]:size-6";

/** A key typed into a field or a button belongs to it, not to the page. */
function isTaken(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        "input, textarea, select, button, a, [contenteditable], [role=dialog], [role=alertdialog], [role=menu]",
      ),
    )
  );
}

/** A pause this long after Space: a person, not a scanner's burst. */
const SCANNER_GAP_MS = 80;

/** Space starts and pauses. A scanner that types a space does not. */
function useSpaceKey(onSpace: () => void, active: boolean) {
  const latest = useRef(onSpace);
  latest.current = onSpace;
  useEffect(() => {
    if (!active) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    let lastKeyAt = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      clearTimeout(wait);
      const quiet = event.timeStamp - lastKeyAt > SCANNER_GAP_MS;
      lastKeyAt = event.timeStamp;
      if (event.code !== "Space" || event.repeat || !quiet) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented || isTaken(event.target)) return;
      if (document.querySelector("[role=dialog], [role=alertdialog]")) return;
      event.preventDefault();
      wait = setTimeout(() => latest.current(), SCANNER_GAP_MS);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(wait);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);
}

const NOT_YET = [
  "operation_waiting",
  "order_not_released",
  "order_paused",
  "order_finished",
];

export function OperationControls({
  workspaceId,
  operation,
  actions,
  posting,
  lotId,
  mayReopen,
}: {
  workspaceId: string;
  operation: FloorOperation;
  actions: OperationActions;
  posting: FloorPosting;
  /** The serial number in hand, chosen already in a report. */
  lotId?: string | null;
  mayReopen: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const labels = useTimerLabels();
  const [panel, setPanel] = useState<ReportKind | "finish" | "stop" | null>(
    null,
  );
  const [skipped, setSkipped] = useState(false);
  const [next, setNext] = useState<FinishedOperation["next"]>([]);
  const finish = useFinish(actions, posting, () => setPanel(null), setNext);
  const mine = myTimer(operation);
  const machine = machineTimer(operation);
  const open = isOpen(operation.status);
  const blocked = operation.startProblems.some(
    ({ severity }) => severity === "block",
  );
  // A stopped machine refuses a start; these refuse reports as well.
  const stuck = operation.startProblems.some(
    ({ severity, code }) => severity === "block" && NOT_YET.includes(code),
  );
  const enough = compareDecimal(operation.shortQuantity, "0") === 0;
  const usable = operation.canReport && open;
  const { stop } = operation;
  // Work has stopped already; only the reason is asked for.
  const asked = unexplainedStop(operation);
  const asking =
    usable &&
    stop !== null &&
    (panel === "stop" ||
      (panel === null &&
        asked !== null &&
        (operation.stopReasonRequired || !skipped)));
  // The next stop is asked about again.
  if (!stop && skipped) setSkipped(false);
  const closed = panel === null && !(asking && operation.stopReasonRequired);

  const toggle = (kind: TimerKind) => {
    const runs = kind === "machine" ? machine : mine?.kind === kind;
    const name = `timer-${kind}`;
    void (runs
      ? posting.run(name, () =>
          actions.pause(kind === "machine" ? "machine" : undefined),
        )
      : posting.run(
          name,
          (extra) => actions.start(kind, extra),
          undefined,
          operation.startProblems,
        ));
  };
  useSpaceKey(() => {
    if (mine) toggle(mine.kind);
    else if (!blocked) toggle("labour");
  }, usable && closed);

  const timer = (kind: TimerKind) => {
    const running = kind === "machine" ? machine : mine;
    const on = running?.kind === kind;
    const Icon = on ? Pause : kind === "labour" ? Play : TIMER_ICONS[kind];
    const texts: Record<TimerKind, string> = {
      setup: t("production:floor.start.setup"),
      labour: t("production:floor.start.labour"),
      machine: t("production:floor.start.machine"),
    };
    return (
      <Button
        key={kind}
        variant={!mine && kind === "labour" ? "default" : "outline"}
        aria-pressed={on}
        className={cn(
          TALL,
          on && "border-primary bg-accent ring-2 ring-primary/40",
          (kind === "labour" || !operation.workCenter) && "max-md:col-span-2",
        )}
        // Stopping is never refused.
        disabled={!on && blocked}
        loading={posting.doing === `timer-${kind}`}
        onClick={() => toggle(kind)}
      >
        <Icon aria-hidden />
        {on && running ? (
          <span
            className={cn(
              "flex min-w-0 items-baseline gap-x-2",
              // Half a phone's width: the time goes under the words.
              kind !== "labour" && "max-md:flex-col max-md:leading-tight",
            )}
          >
            <span className="truncate">
              {t("production:floor.start.pause", { what: labels[kind] })}
            </span>
            <ElapsedTime
              startTime={running.startedAt}
              className="font-semibold tabular-nums"
            />
          </span>
        ) : (
          <span className="min-w-0 whitespace-normal text-balance leading-tight">
            {texts[kind]}
          </span>
        )}
      </Button>
    );
  };

  const onFinish = () => {
    if (operation.finishProblems.length > 0) setPanel("finish");
    else finish();
  };
  const others = operation.running.filter(
    (entry) => !entry.mine && entry.kind !== "machine",
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <NoticeBar notice={posting.notice} />
      <WaitingChanges operationId={operation.id} />
      {open && operation.startProblems.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-4 py-3"
        >
          <ProblemList
            problems={operation.startProblems}
            unit={operation.item.unit}
          />
        </div>
      )}
      {asking && stop && (
        <StopReasonPanel
          key={stop.reasonId}
          operation={operation}
          stop={stop}
          actions={actions}
          posting={posting}
          onDone={() => setPanel(null)}
          onClose={
            operation.stopReasonRequired && asked
              ? undefined
              : () => {
                  setSkipped(true);
                  setPanel(null);
                }
          }
        />
      )}
      {open && stop && !asking && panel === null && (
        <StoppedSince
          stop={stop}
          onEdit={usable && stop.canExplain ? () => setPanel("stop") : null}
        />
      )}
      {usable && closed && (
        <>
          <div
            className={cn(
              "grid grid-cols-2 gap-3",
              operation.workCenter ? "md:grid-cols-3" : "md:grid-cols-2",
            )}
          >
            {timer("labour")}
            {timer("setup")}
            {operation.workCenter && timer("machine")}
          </div>
          {others.length > 0 && (
            <div className="rounded-lg border border-border bg-card px-4 py-3">
              <RunningNow card={{ running: others }} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Button
              variant={mine ? "default" : "outline"}
              className={cn(TALL, "max-md:col-span-2")}
              disabled={stuck}
              onClick={() => setPanel("good")}
            >
              <ThumbsUp aria-hidden />
              {t("production:floor.report.good")}
            </Button>
            <Button
              variant="destructive-outline"
              className={TALL}
              disabled={stuck}
              onClick={() => setPanel("scrap")}
            >
              <Trash2 aria-hidden />
              {t("production:floor.report.scrap")}
            </Button>
            <Button
              variant="outline"
              className={TALL}
              disabled={stuck}
              onClick={() => setPanel("rework")}
            >
              <RotateCcw aria-hidden />
              {t("production:floor.report.rework")}
            </Button>
          </div>
          <Button
            variant={
              enough && operation.finishProblems.length === 0
                ? "default"
                : "outline"
            }
            className="h-14 w-full text-base sm:h-14 sm:text-base [&_svg]:size-5"
            disabled={stuck}
            loading={posting.doing === "finish"}
            onClick={onFinish}
          >
            <CheckCheck aria-hidden />
            {t("production:floor.finish.title")}
          </Button>
        </>
      )}
      {usable && panel !== null && panel !== "finish" && panel !== "stop" && (
        <ReportPanel
          key={panel}
          operation={operation}
          kind={panel}
          lotId={lotId}
          actions={actions}
          posting={posting}
          onClose={() => setPanel(null)}
        />
      )}
      {usable && panel === "finish" && (
        <FinishPanel
          operation={operation}
          posting={posting}
          finish={finish}
          onReport={() => setPanel("good")}
          onClose={() => setPanel(null)}
        />
      )}
      {operation.status === "done" && (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 break-words text-base">
            {operation.finishedBy
              ? t("production:floor.finish.by", {
                  name: operation.finishedBy.name,
                })
              : t("production:floor.finish.over")}
            {operation.shortReason && (
              <span className="block text-muted-foreground">
                {operation.shortReason}
              </span>
            )}
          </p>
          <div className="flex min-w-0 flex-wrap gap-2">
            {mayReopen && (
              <Button
                variant="outline"
                size="xl"
                loading={actions.reopen.isPending}
                onClick={() =>
                  void posting.run("reopen", async () => ({
                    queued: false,
                    data: await actions.reopen.mutateAsync(null),
                  }))
                }
              >
                <RotateCcw aria-hidden />
                {t("production:floor.finish.reopen")}
              </Button>
            )}
            {next.map((one) => (
              <Button
                key={one.id}
                size="xl"
                className="min-w-0 max-w-full"
                render={
                  <Link
                    to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
                    params={{ workspaceId, operationId: one.id }}
                  />
                }
              >
                <span className="truncate">
                  {t("production:floor.finish.openNext", { name: one.name })}
                </span>
                <ArrowRight aria-hidden className="rtl:rotate-180" />
              </Button>
            ))}
          </div>
        </div>
      )}
      {!operation.canReport && open && (
        <p className="text-base text-muted-foreground">
          {t("production:floor.readOnly")}
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {t("production:floor.progressSpoken", {
          good: format(operation.goodQuantity),
          target: format(operation.targetQuantity, operation.item.unit),
        })}
      </p>
      {posting.dialog}
    </div>
  );
}
