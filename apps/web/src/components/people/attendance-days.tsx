import { ClipboardCheck, History, Pencil, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  errorText,
  ListRowStatic,
  ListRows,
  LoadError,
  MetaLine,
  type MoreAction,
  MoreActions,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AttendanceEntry } from "@/fetchers/people/attendance";
import { useAttendanceMutations } from "@/hooks/mutations/people/use-attendance-mutations";
import { useAttendance } from "@/hooks/queries/people/use-attendance";
import { addDays, dayOf } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { EntryHistoryDialog, HoursDialog } from "./attendance-dialogs";
import {
  clockText,
  dayAndClockText,
  dayText,
  PersonName,
  ReasonDialog,
  useHours,
} from "./hours-ui";

/** "08:02 – 16:31", with the day where it ends on another one. */
function Stretch({ entry }: { entry: AttendanceEntry }) {
  const { t } = useTranslation();
  const { clockIn, clockOut, timeZone } = entry;
  const sameDay =
    clockOut &&
    dayOf(Date.parse(clockIn), timeZone) ===
      dayOf(Date.parse(clockOut), timeZone);
  return (
    <span className="whitespace-nowrap text-foreground tabular-nums">
      {clockText(clockIn, timeZone)} –{" "}
      {clockOut
        ? (sameDay ? clockText : dayAndClockText)(clockOut, timeZone)
        : t("people:clock.stillIn")}
    </span>
  );
}

/** The entries of a week, or everything that waits for somebody to look. */
export function AttendanceDays({
  workspaceId,
  userId,
  weekStart,
  review,
  filters,
}: {
  workspaceId: string;
  /** The reader. */
  userId: string | undefined;
  weekStart: string;
  review: boolean;
  filters: { userId?: string; departmentId?: string };
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const query = useAttendance(workspaceId, {
    from: weekStart,
    to: addDays(weekStart, 6),
    ...filters,
    ...(review ? { review: "true" as const } : {}),
  });
  const { setVoided, review: markSeen } = useAttendanceMutations(workspaceId);
  const [editing, setEditing] = useState<AttendanceEntry | null>(null);
  const [history, setHistory] = useState<AttendanceEntry | null>(null);
  const [asking, setAsking] = useState<AttendanceEntry | null>(null);
  // The dialog keeps its words while it closes.
  const [asked, setAsked] = useState<AttendanceEntry | null>(null);

  if (query.isError && !query.data) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <RowsSkeleton />;
  const { entries, truncated } = query.data;
  const reviewable = entries.filter(
    (entry) => entry.needsReview && entry.mayDecide && entry.clockOut,
  );

  const seen = async (ids: string[]) => {
    try {
      const { reviewed } = await markSeen.mutateAsync(ids);
      toast.success(
        t("people:attendance.reviewed", { count: reviewed.length }),
      );
    } catch (caught) {
      toast.error(errorText(caught, t("people:hours.failed")));
    }
  };

  const actionsOf = (entry: AttendanceEntry): MoreAction[] => [
    ...(entry.mayChange && !entry.voided
      ? [
          {
            id: "correct",
            label: t("people:attendance.actions.correct"),
            icon: Pencil,
            onSelect: () => setEditing(entry),
          },
        ]
      : []),
    ...(entry.mayDecide
      ? [
          {
            id: "void",
            label: entry.voided
              ? t("people:attendance.actions.restore")
              : t("people:attendance.actions.void"),
            icon: entry.voided ? Undo2 : Trash2,
            onSelect: () => {
              setAsking(entry);
              setAsked(entry);
            },
            destructive: !entry.voided,
          },
        ]
      : []),
    {
      id: "history",
      label: t("people:hours.history"),
      icon: History,
      onSelect: () => setHistory(entry),
    },
  ];

  const days = [...new Set(entries.map((entry) => entry.day))];

  return (
    <>
      {truncated && (
        <p
          role="status"
          className="border-border/80 border-b px-3 py-2 text-muted-foreground text-sm sm:px-4"
        >
          {t("people:attendance.truncated")}
        </p>
      )}
      {review && reviewable.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 border-border/80 border-b px-3 py-2 sm:px-4">
          <span className="text-muted-foreground text-sm">
            {t("people:attendance.toReview", { count: reviewable.length })}
          </span>
          <Button
            size="xs"
            variant="outline"
            loading={markSeen.isPending}
            onClick={() => void seen(reviewable.map(({ id }) => id))}
          >
            {t("people:attendance.actions.reviewAll")}
          </Button>
        </div>
      )}
      {entries.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck aria-hidden />}
          title={
            review
              ? t("people:attendance.allReviewed.title")
              : t("people:attendance.empty.title")
          }
          description={
            review
              ? t("people:attendance.allReviewed.description")
              : t("people:attendance.empty.description")
          }
        />
      ) : (
        days.map((day) => {
          const label = dayText(day, {
            weekday: "long",
            month: "long",
            day: "numeric",
          });
          return (
            <section key={day} aria-label={label}>
              <h2 className="sticky top-0 z-10 border-border/80 border-b bg-muted/60 md:top-[47px] px-3 py-1.5 font-medium text-xs backdrop-blur sm:px-4">
                {label}
              </h2>
              <ListRows label={label}>
                {entries
                  .filter((entry) => entry.day === day)
                  .map((entry) => (
                    <li key={entry.id} data-testid="attendance-row">
                      <ListRowStatic
                        muted={entry.voided}
                        title={<PersonName person={entry.person} />}
                        meta={
                          <>
                            {entry.voided ? (
                              <Badge variant="secondary">
                                {t("people:attendance.badges.voided")}
                              </Badge>
                            ) : entry.forgotten ? (
                              <Badge variant="warning">
                                {t("people:attendance.badges.forgotten")}
                              </Badge>
                            ) : entry.needsReview ? (
                              <Badge variant="warning">
                                {t("people:attendance.badges.review")}
                              </Badge>
                            ) : entry.editedAt ? (
                              <Badge
                                variant="outline"
                                title={
                                  entry.editedBy
                                    ? t("people:attendance.editedBy", {
                                        name: entry.editedBy.name,
                                      })
                                    : undefined
                                }
                              >
                                {t("people:attendance.badges.edited")}
                              </Badge>
                            ) : null}
                            <MetaLine
                              className={entry.voided ? "line-through" : ""}
                              parts={[
                                entry.note && (
                                  <span
                                    className="max-w-52 truncate"
                                    title={entry.note}
                                  >
                                    {entry.note}
                                  </span>
                                ),
                                <Stretch key="times" entry={entry} />,
                                entry.seconds !== null && hours(entry.seconds),
                              ]}
                            />
                          </>
                        }
                        actions={
                          <>
                            {entry.needsReview &&
                              entry.mayDecide &&
                              entry.clockOut && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={markSeen.isPending}
                                  onClick={() => void seen([entry.id])}
                                >
                                  {t("people:attendance.actions.review")}
                                </Button>
                              )}
                            <MoreActions actions={actionsOf(entry)} />
                          </>
                        }
                      />
                    </li>
                  ))}
              </ListRows>
            </section>
          );
        })
      )}
      <HoursDialog
        workspaceId={workspaceId}
        userId={userId}
        target={editing}
        onClose={() => setEditing(null)}
      />
      <EntryHistoryDialog
        workspaceId={workspaceId}
        entry={history}
        onClose={() => setHistory(null)}
      />
      <ReasonDialog
        open={asking !== null}
        title={
          asked?.voided
            ? t("people:attendance.restore.title")
            : t("people:attendance.void.title")
        }
        description={
          asked?.voided
            ? t("people:attendance.restore.description")
            : t("people:attendance.void.description")
        }
        submitLabel={
          asked?.voided
            ? t("people:attendance.actions.restore")
            : t("people:attendance.actions.void")
        }
        destructive={!asked?.voided}
        pending={setVoided.isPending}
        onClose={() => setAsking(null)}
        onSubmit={async (reason) => {
          if (!asking) return;
          await setVoided.mutateAsync({
            id: asking.id,
            voided: !asking.voided,
            reason,
          });
        }}
      />
    </>
  );
}
