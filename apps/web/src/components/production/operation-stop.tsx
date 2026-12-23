import { Pencil, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { FloorOperation } from "@/fetchers/production/floor";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { BIG_BUTTON, type FloorPosting } from "./floor-ui";

export type OperationStop = NonNullable<FloorOperation["stop"]>;

/** "No material: the truck is late", or null when nobody said why. */
export const stopText = (stop: Pick<OperationStop, "reason" | "note">) =>
  [stop.reason, stop.note].filter(Boolean).join(": ") || null;

/** The stop of this operation that still lacks its reason, if it is asked. */
export function unexplainedStop(
  operation: Pick<FloorOperation, "stop" | "reasons" | "stopReasonRequired">,
): OperationStop | null {
  const { stop } = operation;
  if (!stop?.canExplain || stopText(stop)) return null;
  return operation.stopReasonRequired || operation.reasons.stop.length > 0
    ? stop
    : null;
}

/**
 * Why work stopped, asked after it stopped: one tap on a reason, or a few
 * words. `onClose` is left out while a reason has to be given.
 */
export function StopReasonPanel({
  operation,
  stop,
  actions,
  posting,
  onDone,
  onClose,
}: {
  operation: FloorOperation;
  stop: OperationStop;
  actions: OperationActions;
  posting: FloorPosting;
  onDone: () => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reasonId, setReasonId] = useState(stop.reasonId);
  const [note, setNote] = useState(stop.note ?? "");
  const reasons = operation.reasons.stop;
  const ready = Boolean(reasonId || note.trim());

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            className="break-words font-semibold text-lg leading-tight"
          >
            {t("production:floor.stop.title")}
          </h2>
          <p className="text-base text-muted-foreground">
            {t("production:floor.stop.hint")}
          </p>
        </div>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xl"
            aria-label={t("production:floor.close")}
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        )}
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          const reason = reasons.find((one) => one.id === reasonId);
          void posting.run(
            "stop-reason",
            () =>
              actions.explainStop(stop, {
                reason: reason ?? null,
                note: note.trim() || null,
              }),
            () => {
              onDone();
              return t("production:floor.stop.saved");
            },
          );
        }}
      >
        {reasons.length > 0 && (
          <fieldset
            aria-labelledby={`${id}-title`}
            className="grid grid-cols-2 gap-2 sm:grid-cols-3"
          >
            {reasons.map((reason) => {
              const on = reason.id === reasonId;
              return (
                <Button
                  key={reason.id}
                  type="button"
                  variant="outline"
                  aria-pressed={on}
                  className={cn(
                    "h-auto min-h-14 whitespace-normal py-2 text-base sm:h-auto sm:text-base",
                    on && "border-primary bg-accent ring-1 ring-primary/40",
                  )}
                  onClick={() => setReasonId(on ? null : reason.id)}
                >
                  {reason.name}
                </Button>
              );
            })}
          </fieldset>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-note`} className="text-base sm:text-base">
            {reasons.length > 0
              ? t("production:floor.report.note")
              : t("production:floor.report.why")}
          </Label>
          <Textarea
            id={`${id}-note`}
            value={note}
            rows={2}
            maxLength={500}
            className="text-base sm:text-base"
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          className={BIG_BUTTON}
          disabled={!ready}
          loading={posting.doing === "stop-reason"}
        >
          {t("production:floor.stop.save")}
        </Button>
      </form>
    </section>
  );
}

/** "Stopped since 12:04 · No material", while nobody works here. */
export function StoppedSince({
  stop,
  onEdit,
}: {
  stop: OperationStop;
  onEdit: (() => void) | null;
}) {
  const { t, i18n } = useTranslation();
  const text = stopText(stop);
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-2"
    >
      <p className="min-w-0 break-words text-base">
        {text && <span className="font-medium">{text}</span>}
        <span className="block text-muted-foreground text-sm">
          {[
            t("production:floor.stop.since", {
              time: formatDateTime(stop.stoppedAt, i18n.language),
            }),
            stop.stoppedBy?.name,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </p>
      {onEdit && (
        <Button
          variant="ghost"
          size="icon-xl"
          className="shrink-0"
          aria-label={t("production:floor.stop.change")}
          title={t("production:floor.stop.change")}
          onClick={onEdit}
        >
          <Pencil aria-hidden />
        </Button>
      )}
    </div>
  );
}
