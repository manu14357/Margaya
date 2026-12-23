import { compareDecimal } from "@margaya/apps";
import { Ban, TriangleAlert, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { showWhole } from "@/components/inventory/quantity-pad";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  FinishedOperation,
  FinishInput,
  FloorOperation,
} from "@/fetchers/production/floor";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { PostingProblem } from "@/lib/posting/preflight";
import {
  BIG_BUTTON,
  type FloorPosting,
  useDescribeFloorProblem,
} from "./floor-ui";

/** The list of what is in the way, each line with its icon. */
export function ProblemList({
  problems,
  unit,
}: {
  problems: readonly PostingProblem[];
  unit: string;
}) {
  const describe = useDescribeFloorProblem(unit);
  return (
    <ul className="flex flex-col gap-2 text-base">
      {problems.map((problem) => {
        const blocks = problem.severity === "block";
        const Icon = blocks ? Ban : TriangleAlert;
        return (
          <li key={problem.code} className="flex items-start gap-3">
            <Icon
              aria-hidden
              className={
                blocks
                  ? "mt-0.5 size-5 shrink-0 text-destructive"
                  : "mt-0.5 size-5 shrink-0 text-warning"
              }
            />
            <span className="min-w-0 break-words">{describe(problem)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Finishes the operation, and says what comes next. */
export function useFinish(
  actions: OperationActions,
  posting: FloorPosting,
  onDone: () => void,
  /** The operations that can go on now, to open the next one from here. */
  onNext: (next: FinishedOperation["next"]) => void,
) {
  const { t } = useTranslation();
  const told = (finished: FinishedOperation | null) => {
    const next = finished?.next.filter(
      ({ status }) => status !== "done" && status !== "cancelled",
    );
    if (finished?.orderStatus === "completed") {
      return t("production:floor.finish.orderDone");
    }
    return next && next.length > 0
      ? t("production:floor.finish.doneNext", {
          next: next
            .map((operation) =>
              operation.workCenter
                ? `${operation.name} (${operation.workCenter.name})`
                : operation.name,
            )
            .join(", "),
        })
      : t("production:floor.finish.done");
  };
  return (input: FinishInput = {}) =>
    void posting.run(
      "finish",
      (extra) => actions.finish({ ...input, ...extra }),
      (finished) => {
        onDone();
        onNext(finished?.next.filter(({ status }) => status === "ready") ?? []);
        return told(finished);
      },
    );
}

/** Asked only when something is missing: pieces, steps, an inspection. */
export function FinishPanel({
  operation,
  posting,
  finish,
  onReport,
  onClose,
}: {
  operation: FloorOperation;
  posting: FloorPosting;
  finish: (input: FinishInput) => void;
  /** Goes to the good pieces, where units have to be named. */
  onReport: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const { canSuperviseWorkOrders } = useWorkspacePermission();
  const [reason, setReason] = useState("");
  const said = reason.trim();
  const problems = operation.finishProblems.filter(
    ({ code }) => code !== "short_reason_required",
  );
  const has = (...codes: string[]) =>
    problems.some(({ code }) => codes.includes(code));
  const short = compareDecimal(operation.shortQuantity, "0") > 0;
  const pieces = format(operation.shortQuantity, operation.item.unit);
  const byUnit =
    operation.itemTracking === "serial" && operation.units.length > 0;
  // Reporting the rest can finish it only when pieces are all that lacks.
  const onlyPieces = problems.every(({ code }) =>
    ["finish_short", "nothing_reported", "operation_waiting"].includes(code),
  );
  const shortAllowed = problems.every(
    ({ code, severity }) => severity === "warn" || code === "finish_short",
  );
  const blocked = problems.some(({ severity }) => severity === "block");
  // An override never passes the order's own state or what comes before;
  // passing a work instruction's required steps needs work_order:supervise.
  const overridable =
    operation.canOverride &&
    blocked &&
    (canSuperviseWorkOrders() ||
      !has("instruction_not_started", "instruction_not_finished")) &&
    !problems.some(
      ({ code, severity }) =>
        severity === "block" &&
        (code.startsWith("order_") || code.startsWith("operation_")),
    );
  const canShort = !blocked && has("finish_short") && shortAllowed;

  return (
    <section
      aria-label={t("production:floor.finish.title")}
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 break-words font-semibold text-lg">
          {t("production:floor.finish.missing")}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-xl"
          aria-label={t("production:floor.close")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      <ProblemList problems={problems} unit={operation.item.unit} />
      {short &&
        onlyPieces &&
        (byUnit ? (
          <Button className={BIG_BUTTON} onClick={onReport}>
            {t("production:floor.finish.reportFirst")}
          </Button>
        ) : (
          <Button
            className="h-auto min-h-14 w-full whitespace-normal py-2 text-base sm:h-auto sm:text-base"
            loading={posting.doing === "finish" && !said}
            onClick={() => finish({ good: operation.shortQuantity })}
          >
            {t("production:floor.finish.reportRest", { quantity: pieces })}
          </Button>
        ))}
      {(canShort || overridable) && (
        <div
          ref={showWhole}
          className="flex flex-col gap-3 border-border border-t pt-4"
        >
          <Label htmlFor={`${id}-reason`} className="text-base sm:text-base">
            {canShort
              ? t("production:floor.finish.shortReason")
              : t("production:floor.finish.overrideReason")}
          </Label>
          <Textarea
            id={`${id}-reason`}
            rows={2}
            maxLength={500}
            value={reason}
            className="text-base sm:text-base"
            onChange={(event) => setReason(event.target.value)}
          />
          <Button
            variant="outline"
            className={BIG_BUTTON}
            disabled={!said}
            loading={posting.doing === "finish" && Boolean(said)}
            onClick={() =>
              finish(
                canShort ? { shortReason: said } : { overrideReason: said },
              )
            }
          >
            {canShort
              ? t("production:floor.finish.short")
              : t("production:floor.finish.anyway")}
          </Button>
        </div>
      )}
    </section>
  );
}
