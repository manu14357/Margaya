import { Pencil } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import ElapsedTime from "@/components/time-entry/elapsed-time";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { OrderStops } from "@/fetchers/production/floor";
import { useExplainStop } from "@/hooks/mutations/production/use-floor-mutations";
import { useOrderStops } from "@/hooks/queries/production/use-floor";
import { useProductionReasons } from "@/hooks/queries/production/use-work-orders";
import { formatDateTime } from "@/lib/format";
import { formatElapsed } from "@/lib/time-entry/duration";
import { stopText } from "./operation-stop";
import { orNull, useOrderError } from "./order-ui";

type Stop = OrderStops["stops"][number];
const SHOWN = 5;

/** Why work stood still: each stop with its reason and how long it took. */
export function OrderStopsSection({
  workspaceId,
  orderId,
}: {
  workspaceId: string;
  orderId: string;
}) {
  const { t, i18n } = useTranslation();
  const query = useOrderStops(workspaceId, orderId);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<Stop | null>(null);
  const stops = query.data?.stops ?? [];
  // An order that never stopped has nothing to say about it.
  if (!query.isError && stops.length === 0) return null;
  return (
    <RecordSection
      id="order-stops-heading"
      title={t("production:orders.stops.title")}
    >
      {query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {(all ? stops : stops.slice(0, SHOWN)).map((stop) => {
            const text = stopText(stop);
            return (
              <li
                key={stop.id}
                className="flex min-w-0 items-start justify-between gap-3 px-3 py-2"
              >
                <div className="min-w-0 text-sm">
                  <p className="break-words">
                    {text ?? (
                      <span className="text-muted-foreground">
                        {t("production:orders.stops.noReason")}
                      </span>
                    )}
                  </p>
                  <p className="break-words text-muted-foreground text-xs">
                    {[
                      stop.operation.name,
                      stop.stoppedBy?.name,
                      formatDateTime(stop.stoppedAt, i18n.language),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {stop.resumedAt ? (
                    <span className="text-sm tabular-nums">
                      {formatElapsed(
                        (Date.parse(stop.resumedAt) -
                          Date.parse(stop.stoppedAt)) /
                          1000,
                      )}
                    </span>
                  ) : (
                    <Badge variant="warning">
                      {t("production:orders.stops.now")}{" "}
                      <ElapsedTime startTime={stop.stoppedAt} />
                    </Badge>
                  )}
                  {stop.canExplain && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("production:orders.stops.edit", {
                        operation: stop.operation.name,
                      })}
                      title={t("production:orders.stops.edit", {
                        operation: stop.operation.name,
                      })}
                      onClick={() => setEditing(stop)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {stops.length > SHOWN && !all && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => setAll(true)}
        >
          {t("production:orders.stops.showAll", { count: stops.length })}
        </Button>
      )}
      {query.data?.more && all && (
        <p className="text-muted-foreground text-xs">
          {t("production:orders.stops.more", { count: stops.length })}
        </p>
      )}
      <StopDialog
        workspaceId={workspaceId}
        stop={editing}
        onClose={() => setEditing(null)}
      />
    </RecordSection>
  );
}

/** The reason and a few words, for the order page's forms. */
export function StopReasonFields({
  workspaceId,
  enabled,
  reasonId,
  onReason,
  note,
  onNote,
}: {
  workspaceId: string;
  enabled: boolean;
  reasonId: string | null;
  onReason: (reasonId: string | null) => void;
  note: string;
  onNote: (note: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const reasons = useProductionReasons(workspaceId, "stop", enabled);
  const options = (reasons.data ?? [])
    .filter((reason) => reason.active)
    .map((reason) => ({ value: reason.id, label: reason.name }));
  return (
    <>
      {options.length > 0 && (
        <FormField
          id={`${id}-reason`}
          label={t("production:orders.stops.reason")}
        >
          <OptionSelect
            id={`${id}-reason`}
            className="w-full"
            value={
              options.some(({ value }) => value === reasonId) ? reasonId : null
            }
            noneLabel={t("production:orders.stops.none")}
            options={options}
            onChange={onReason}
          />
        </FormField>
      )}
      <FormField id={`${id}-note`} label={t("production:orders.stops.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={500}
          value={note}
          onChange={(event) => onNote(event.target.value)}
        />
      </FormField>
    </>
  );
}

function StopDialog({
  workspaceId,
  stop,
  onClose,
}: {
  workspaceId: string;
  stop: Stop | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const explain = useExplainStop(workspaceId);
  const errorText = useOrderError();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!stop) return;
    setReasonId(stop.reasonId);
    setNote(stop.note ?? "");
    setError(null);
  }, [stop]);
  return (
    <FormDialog
      open={stop !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("production:orders.stops.dialogTitle")}
      description={stop?.operation.name ?? ""}
      submitLabel={t("production:orders.stops.save")}
      submitDisabled={!reasonId && !note.trim()}
      pending={explain.isPending}
      error={error}
      onSubmit={() => {
        if (!stop) return;
        explain.mutate(
          {
            operationId: stop.operation.id,
            input: { stopId: stop.id, reasonId, note: orNull(note) },
          },
          {
            onSuccess: onClose,
            onError: (caught) => setError(errorText(caught)),
          },
        );
      }}
    >
      <StopReasonFields
        workspaceId={workspaceId}
        enabled={stop !== null}
        reasonId={reasonId}
        onReason={setReasonId}
        note={note}
        onNote={setNote}
      />
    </FormDialog>
  );
}
