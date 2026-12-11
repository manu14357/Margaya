import { ArrowRight, CircleAlert, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { RecordHistoryEvent } from "@/fetchers/app-record/app-record";
import { useRecordHistory } from "@/hooks/queries/app-record/use-app-record";
import {
  acknowledgedWarnings,
  displayValue,
  fieldChanges,
  fieldUpdates,
  humanizeField,
  isIsoDate,
} from "@/lib/app-record/history";
import {
  formatDateMedium,
  formatDateTime,
  formatRelativeTime,
} from "@/lib/format";
import { getInitials } from "@/lib/get-initials";

type RecordHistoryProps = {
  workspaceId: string;
  /** The app record type, for example quality_issue. */
  recordType: string;
  recordId: string;
  /**
   * The app's own sentence for an action the shared history does not know,
   * such as an NCR's "closed"; return null to fall back. `changes` is what
   * the entry saved, to name the thing it was about.
   */
  describeAction?: (
    action: string,
    changes: Record<string, unknown>,
  ) => string | null;
  /** The app's own sentence for an acknowledged warning code. */
  describeWarning?: (
    code: string,
    values: Record<string, unknown>,
  ) => string | null;
  /**
   * The app's own name for a changed field (severity → "Severity"); null
   * falls back to the field name in words.
   */
  describeField?: (field: string) => string | null;
  /** The app's own text for a saved value, such as an enum's label. */
  describeValue?: (field: string, value: string) => string | null;
};

function useDescribe(
  describeAction: RecordHistoryProps["describeAction"],
  describeWarning: RecordHistoryProps["describeWarning"],
  describeValue: RecordHistoryProps["describeValue"],
) {
  const { t } = useTranslation();
  return (event: RecordHistoryEvent): string => {
    const changes = event.changes as Record<string, unknown>;
    switch (event.action) {
      case "created":
        return t("records:history.actions.created");
      case "updated":
        return t("records:history.actions.updated");
      case "status_changed": {
        const status = fieldChanges(changes).find(
          (change) => change.field === "status",
        );
        const name = (value: string | undefined) =>
          value
            ? (describeValue?.("status", value) ?? value)
            : t("records:history.none");
        return t("records:history.actions.statusChanged", {
          from: name(status?.from),
          to: name(status?.to),
        });
      }
      case "task_linked":
        return t("records:history.actions.taskLinked", {
          task: displayValue(changes.task),
        });
      case "task_unlinked":
        return t("records:history.actions.taskUnlinked", {
          task: displayValue(changes.task),
        });
      case "warnings_acknowledged":
        return t("records:history.actions.warningsAcknowledged", {
          codes: acknowledgedWarnings(changes)
            .map(({ code, values }) => describeWarning?.(code, values) ?? code)
            .join(" "),
        });
      case "deleted":
        return t("records:history.actions.deleted");
      // Files work the same way on every record that has them. The API
      // leaves out the name of a file this reader can't open.
      case "file_added":
      case "thumbnail_added":
        if (!changes.fileName) return t("records:history.actions.fileHidden");
        return t("records:history.actions.fileAdded", {
          file: displayValue(changes.fileName),
        });
      case "file_updated":
        if (!changes.fileName) return t("records:history.actions.fileHidden");
        return t("records:history.actions.fileUpdated", {
          file: displayValue(changes.fileName),
        });
      case "file_removed":
        if (!changes.fileName) return t("records:history.actions.fileHidden");
        return t("records:history.actions.fileRemoved", {
          file: displayValue(changes.fileName),
        });
      default:
        return (
          describeAction?.(event.action, changes ?? {}) ??
          t("records:history.actions.other", { action: event.action })
        );
    }
  };
}

/** A date-only value has no time zone; keep it on its calendar day. */
function formatSavedDate(value: string, locale: string) {
  return value.length === 10
    ? formatDateMedium(`${value}T00:00:00`, locale)
    : formatDateTime(value, locale);
}

/**
 * A record's append-only history, newest first, with "Show older". Field
 * changes show the values as they were when the change was made.
 */
export default function RecordHistory({
  workspaceId,
  recordType,
  recordId,
  describeAction,
  describeWarning,
  describeField,
  describeValue,
}: RecordHistoryProps) {
  const { t, i18n } = useTranslation();
  const describe = useDescribe(describeAction, describeWarning, describeValue);
  const history = useRecordHistory({ workspaceId, recordType, recordId });
  const events = history.data?.pages.flatMap((page) => page.events) ?? [];
  const none = t("records:history.none");
  const fieldLabel = (field: string) =>
    describeField?.(field) ?? humanizeField(field);
  const valueText = (field: string, value: string) => {
    if (!value) return none;
    const own = describeValue?.(field, value);
    if (own) return own;
    return isIsoDate(value) ? formatSavedDate(value, i18n.language) : value;
  };

  return (
    <section
      aria-labelledby={`record-history-${recordId}`}
      className="flex flex-col gap-2"
    >
      <h3
        id={`record-history-${recordId}`}
        className="flex items-center gap-1.5 font-semibold text-sm"
      >
        <History aria-hidden className="size-3.5 text-muted-foreground" />
        {t("records:history.title")}
      </h3>
      {history.isLoading ? (
        <div className="flex flex-col gap-3 py-1" aria-busy="true">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-2.5">
              <Skeleton className="size-6 shrink-0 rounded-full" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      ) : history.isError ? (
        <Alert variant="error">
          <CircleAlert aria-hidden />
          <AlertDescription className="text-foreground">
            {t("records:history.loadError")}
          </AlertDescription>
          <AlertAction>
            <Button
              variant="outline"
              size="sm"
              onClick={() => history.refetch()}
            >
              {t("records:tasks.retry")}
            </Button>
          </AlertAction>
        </Alert>
      ) : events.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("records:history.empty")}
        </p>
      ) : (
        <ol className="flex flex-col">
          {events.map((event) => {
            const created = event.action === "created";
            const updates =
              event.action === "updated" || created
                ? fieldUpdates(event.changes as Record<string, unknown>).filter(
                    // A new record's empty fields and ids say nothing.
                    (update) =>
                      !created ||
                      (update.kind !== "reference" && update.to !== ""),
                  )
                : [];
            const actor = event.actor?.name ?? t("records:history.someone");
            return (
              <li key={event.id} className="flex gap-2.5 py-1.5">
                <Avatar className="mt-px size-6 shrink-0">
                  {event.actor?.image ? (
                    <AvatarImage src={event.actor.image} alt="" />
                  ) : null}
                  <AvatarFallback className="bg-muted font-medium text-[11px]">
                    {getInitials(event.actor?.name, "?")}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 text-sm leading-6">
                  <p className="break-words">
                    <span className="font-medium text-foreground">{actor}</span>{" "}
                    <span className="text-muted-foreground">
                      {describe(event)}
                    </span>{" "}
                    <time
                      dateTime={String(event.createdAt)}
                      title={formatDateTime(event.createdAt, i18n.language)}
                      className="whitespace-nowrap text-muted-foreground/70 text-xs"
                    >
                      {formatRelativeTime(event.createdAt, i18n.language)}
                    </time>
                  </p>
                  {updates.length > 0 && (
                    <ul className="flex flex-col gap-0.5 pb-0.5 text-xs leading-5">
                      {updates.map((update) => {
                        const label = fieldLabel(update.field);
                        if (update.kind === "reference") {
                          return (
                            <li
                              key={update.field}
                              className="text-muted-foreground"
                            >
                              {t("records:history.fieldChanged", {
                                field: label,
                              })}
                            </li>
                          );
                        }
                        const to = valueText(update.field, update.to);
                        const from =
                          update.kind === "change"
                            ? valueText(update.field, update.from)
                            : null;
                        return (
                          <li key={update.field} className="break-words">
                            <span className="sr-only">
                              {from === null
                                ? t("records:history.fieldSet", {
                                    field: label,
                                    to,
                                  })
                                : t("records:history.field", {
                                    field: label,
                                    from,
                                    to,
                                  })}
                            </span>
                            <span aria-hidden className="text-muted-foreground">
                              {label}
                              {": "}
                              {from !== null && (
                                <>
                                  <span className="line-through decoration-muted-foreground/60">
                                    {from}
                                  </span>
                                  <ArrowRight className="mx-1 inline size-3 align-[-2px]" />
                                </>
                              )}
                              <span className="font-medium text-foreground">
                                {to}
                              </span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {history.hasNextPage && (
        <Button
          variant="ghost"
          size="xs"
          className="self-start"
          loading={history.isFetchingNextPage}
          onClick={() => history.fetchNextPage()}
        >
          {t("records:history.loadMore")}
        </Button>
      )}
    </section>
  );
}
