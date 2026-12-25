import { ArrowRight, CircleAlert, Download, History } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { RecordHistoryEvent } from "@/fetchers/app-record/app-record";
import { useRecordHistory } from "@/hooks/queries/app-record/use-app-record";
import { csvCell } from "@/lib/analytics/csv";
import { downloadCsv } from "@/lib/analytics/export";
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
import { toast } from "@/lib/toast";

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
      // Four eyes with two eyes (approval-policy/self-approval.ts).
      case "self_approved":
        return t("records:history.actions.selfApproved");
      case "self_voided":
        return t("records:history.actions.selfVoided");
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
      // A customer document sent from the record's page (pdf/email.ts).
      case "document_emailed":
        return t("records:history.actions.documentEmailed", {
          file: displayValue(changes.file),
          to: [changes.to, changes.cc].filter(Boolean).map(String).join(", "),
        });
      default:
        return (
          describeAction?.(event.action, changes ?? {}) ??
          sharedAction(event.action, changes ?? {}) ??
          t("records:history.actions.other", { action: event.action })
        );
    }
  };

  // Written by shared services on any record type (share-link, record-field).
  // Apps with their own sentence for these say it first.
  function sharedAction(action: string, changes: Record<string, unknown>) {
    switch (action) {
      case "link_created":
        return changes.recipient
          ? t("records:history.actions.linkCreatedFor", {
              recipient: displayValue(changes.recipient),
            })
          : t("records:history.actions.linkCreated");
      case "link_revoked":
        return t("records:history.actions.linkRevoked", {
          count: Number(changes.count) || 1,
        });
      case "fields_updated":
        return t("records:history.actions.fieldsUpdated");
      case "tags_updated": {
        const tags = (changes.tags as { to?: unknown } | undefined)?.to;
        const list = Array.isArray(tags) ? tags.map(String) : [];
        return list.length > 0
          ? t("records:history.actions.tagsUpdated", { tags: list.join(", ") })
          : t("records:history.actions.tagsCleared");
      }
      default:
        return null;
    }
  }
}

/** A date-only value has no time zone; keep it on its calendar day. */
/** Most pages a history download reads: 25 of 50 events. */
export const MAX_HISTORY_PAGES = 25;

/** Field updates worth a line: a new record's empty fields and ids say nothing. */
function updatesOf(event: RecordHistoryEvent) {
  const created = event.action === "created";
  if (
    event.action !== "updated" &&
    !created &&
    event.action !== "fields_updated"
  ) {
    return [];
  }
  return fieldUpdates(event.changes as Record<string, unknown>).filter(
    (update) => !created || (update.kind !== "reference" && update.to !== ""),
  );
}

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
  const [downloading, setDownloading] = useState(false);

  // Every event the history holds (up to MAX_HISTORY_PAGES pages), with the
  // sentences on screen: when, who, what, and each field that changed.
  const download = async () => {
    setDownloading(true);
    try {
      let result = await history.refetch();
      // A failed refresh keeps the events it had, so it is told by its error;
      // a page loaded after it would hide that.
      if (result.error) throw result.error;
      let pages = 1;
      // refetch() is typed as a plain query result, so "more pages" is read
      // from the last page's cursor, as getNextPageParam does.
      while (
        result.data?.pages.at(-1)?.nextCursor &&
        pages < MAX_HISTORY_PAGES
      ) {
        result = await history.fetchNextPage();
        if (result.error) throw result.error;
        pages += 1;
      }
      const all = result.data?.pages.flatMap((page) => page.events) ?? [];
      const rows = all.map((event) => {
        const customFields = event.action === "fields_updated";
        const details = updatesOf(event).map((update) => {
          const field = customFields ? update.field : fieldLabel(update.field);
          if (update.kind === "reference") {
            return t("records:history.fieldChanged", { field });
          }
          const to = valueText(update.field, update.to);
          return update.kind === "change"
            ? t("records:history.field", {
                field,
                from: valueText(update.field, update.from),
                to,
              })
            : t("records:history.fieldSet", { field, to });
        });
        return [
          formatDateTime(event.createdAt, i18n.language),
          event.actor?.name ?? t("records:history.someone"),
          describe(event),
          details.join("\n"),
        ];
      });
      const header = [
        t("records:history.csv.when"),
        t("records:history.csv.who"),
        t("records:history.csv.what"),
        t("records:history.csv.details"),
      ];
      const today = new Date().toISOString().slice(0, 10);
      downloadCsv(
        `${recordType.replaceAll("_", "-")}-history-${today}.csv`,
        `\uFEFF${[header, ...rows]
          .map((row) => row.map(csvCell).join(","))
          .join("\r\n")}\r\n`,
      );
    } catch {
      toast.error(t("records:history.csv.failed"));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section
      aria-labelledby={`record-history-${recordId}`}
      className="flex flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          id={`record-history-${recordId}`}
          className="flex items-center gap-1.5 font-semibold text-sm"
        >
          <History aria-hidden className="size-3.5 text-muted-foreground" />
          {t("records:history.title")}
        </h3>
        {events.length > 0 && (
          <Button
            variant="ghost"
            size="xs"
            loading={downloading}
            onClick={download}
          >
            <Download aria-hidden />
            {t("records:history.csv.download")}
          </Button>
        )}
      </div>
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
            // Custom field values are saved by the field's own name.
            const customFields = event.action === "fields_updated";
            const updates = updatesOf(event);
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
                        const label = customFields
                          ? update.field
                          : fieldLabel(update.field);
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
