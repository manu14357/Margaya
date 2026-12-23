import { Link } from "@tanstack/react-router";
import {
  CalendarCheck,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
} from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  errorText,
  ListToolbar,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import DeleteTimeEntryButton from "@/components/time-entry/delete-time-entry-button";
import EditTimeEntryForm from "@/components/time-entry/edit-time-entry-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  TimeWeek,
  WeekEntry,
  WeekRow,
} from "@/fetchers/people/time-weeks";
import { useTimeWeekMutations } from "@/hooks/mutations/people/use-time-week-mutations";
import { useTimeWeek } from "@/hooks/queries/people/use-time-weeks";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { formatTaskKey } from "@/lib/task-key";
import { toast } from "@/lib/toast";
import {
  clockText,
  dayText,
  FIGURES,
  Figure,
  HistoryList,
  PersonName,
  ReasonDialog,
  useHours,
  WeekNav,
} from "./hours-ui";
import {
  AddWeekTime,
  CorrectEntryDialog,
  type CorrectTarget,
  SubmitWeekDialog,
} from "./week-dialogs";
import { WeekStatusBadge } from "./week-status";

/**
 * The time one person logged in a week, per task and day, beside when they
 * were there. The person hands it in; whoever signs it off decides here.
 */
export function WeekSheet({
  workspaceId,
  userId,
  weekStart,
  onWeek,
  onBack,
}: {
  workspaceId: string;
  userId: string;
  weekStart: string;
  onWeek: (weekStart: string) => void;
  /** Set when it is somebody else's, opened from a list. */
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const query = useTimeWeek(workspaceId, userId, weekStart);
  const { withdraw, approve, giveBack } = useTimeWeekMutations(workspaceId);
  const [submitting, setSubmitting] = useState(false);
  const [reasonFor, setReasonFor] = useState<"return" | "reopen" | null>(null);
  const [correcting, setCorrecting] = useState<CorrectTarget | null>(null);
  const week = query.data;
  const own = !onBack;
  const run = async (action: Promise<unknown>, done: string) => {
    try {
      await action;
      toast.success(done);
    } catch (caught) {
      toast.error(errorText(caught, t("people:hours.failed")));
      void query.refetch();
    }
  };

  const buttons = week && (
    <>
      {own && !locked(week) && (
        <AddWeekTime workspaceId={workspaceId} week={week} />
      )}
      {week.may.withdraw && week.week && (
        <Button
          size="xs"
          variant="outline"
          loading={withdraw.isPending}
          onClick={() =>
            void run(
              withdraw.mutateAsync(week.week?.id ?? ""),
              t("people:weeks.withdrawn"),
            )
          }
        >
          {t("people:weeks.actions.withdraw")}
        </Button>
      )}
      {week.may.submit && (
        <Button size="xs" onClick={() => setSubmitting(true)}>
          {week.week?.status === "returned"
            ? t("people:weeks.actions.submitAgain")
            : t("people:weeks.actions.submit")}
        </Button>
      )}
      {week.may.reopen && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => setReasonFor("reopen")}
        >
          {t("people:weeks.actions.reopen")}
        </Button>
      )}
      {week.may.decide && week.week && (
        <>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setReasonFor("return")}
          >
            {t("people:weeks.actions.return")}
          </Button>
          <Button
            size="xs"
            loading={approve.isPending}
            onClick={() =>
              void run(
                approve.mutateAsync(week.week?.id ?? ""),
                t("people:weeks.approved", { name: week.person.name }),
              )
            }
          >
            {t("people:weeks.actions.approve")}
          </Button>
        </>
      )}
    </>
  );

  return (
    <>
      <ListToolbar trailing={buttons}>
        {onBack && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("people:weeks.back")}
            title={t("people:weeks.back")}
            onClick={onBack}
          >
            <ChevronLeft aria-hidden className="rtl:rotate-180" />
          </Button>
        )}
        {onBack && week && <PersonName person={week.person} />}
        <WeekNav weekStart={weekStart} onChange={onWeek} />
        {week?.signOff && (
          <WeekStatusBadge status={week.week?.status ?? null} />
        )}
      </ListToolbar>
      {query.isError && !week ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : !week ? (
        <RecordSkeleton />
      ) : (
        <div className="flex flex-col gap-4 px-3 py-4 pb-10 sm:px-4">
          <WeekNotes week={week} workspaceId={workspaceId} own={own} />
          <dl className={FIGURES}>
            <Figure
              label={t("people:weeks.logged")}
              value={hoursOr(week.seconds)}
            />
            {week.attendanceOn && (
              <Figure
                label={t("people:weeks.atWork")}
                value={hoursOr(week.attendanceSeconds)}
              />
            )}
            <Figure
              label={t("people:hours.planned")}
              value={hoursOr(week.plannedSeconds)}
            />
            {week.attendanceOn && (
              <Figure
                label={t("people:hours.overtime")}
                value={hoursOr(week.overtimeSeconds)}
                tone={week.overtimeSeconds >= 60 ? "warning" : undefined}
              />
            )}
          </dl>
          {week.rows.length === 0 ? (
            <EmptyState
              icon={<CalendarCheck aria-hidden />}
              title={t("people:weeks.empty.title")}
              description={
                own
                  ? t("people:weeks.empty.own")
                  : t("people:weeks.empty.other")
              }
            />
          ) : (
            <WeekGrid
              workspaceId={workspaceId}
              week={week}
              own={own}
              onCorrect={setCorrecting}
            />
          )}
          {week.history.length > 0 && (
            <section
              aria-labelledby="week-history"
              className="flex flex-col gap-2"
            >
              <h2 id="week-history" className="font-semibold text-sm">
                {t("people:hours.history")}
              </h2>
              <WeekHistory history={week.history} />
            </section>
          )}
        </div>
      )}
      {week && (
        <SubmitWeekDialog
          workspaceId={workspaceId}
          week={week}
          open={submitting}
          onClose={() => setSubmitting(false)}
        />
      )}
      <CorrectEntryDialog
        workspaceId={workspaceId}
        target={correcting}
        onClose={() => setCorrecting(null)}
      />
      <ReasonDialog
        open={reasonFor !== null}
        title={
          week?.week?.status === "approved"
            ? t("people:weeks.reopen.title")
            : t("people:weeks.return.title")
        }
        description={
          week?.week?.status === "approved"
            ? t("people:weeks.reopen.description")
            : t("people:weeks.return.description")
        }
        submitLabel={
          week?.week?.status === "approved"
            ? t("people:weeks.actions.reopen")
            : t("people:weeks.actions.return")
        }
        pending={giveBack.isPending}
        onClose={() => setReasonFor(null)}
        onSubmit={async (reason) => {
          if (!week?.week) return;
          await giveBack.mutateAsync({
            weekId: week.week.id,
            status: reasonFor === "reopen" ? "approved" : "submitted",
            reason,
          });
          toast.success(t("people:weeks.returned"));
        }}
      />
    </>
  );
}

const locked = (week: TimeWeek) =>
  week.signOff &&
  (week.week?.status === "submitted" || week.week?.status === "approved");

/** Zero reads as zero in the figures, not as a dash. */
const hoursOr = (seconds: number) => <Total seconds={seconds} />;
function Total({ seconds }: { seconds: number }) {
  const { t } = useTranslation();
  const hours = useHours();
  return seconds === 0
    ? t("tasks:timeTracking.hours", { hours: 0 })
    : hours(seconds);
}

/** What somebody should know before they hand it in or sign it off. */
function WeekNotes({
  week,
  workspaceId,
  own,
}: {
  week: TimeWeek;
  workspaceId: string;
  own: boolean;
}) {
  const { t } = useTranslation();
  const lines: { key: string; text: React.ReactNode; warning?: boolean }[] = [];
  const status = week.week?.status;
  if (status === "returned" && week.week?.reason) {
    lines.push({
      key: "returned",
      warning: true,
      text: t("people:weeks.notes.returned", {
        name: week.week.decidedBy?.name ?? "",
        reason: week.week.reason,
      }),
    });
  }
  if (week.week?.note) {
    lines.push({
      key: "note",
      text: t("people:weeks.notes.note", { note: week.week.note }),
    });
  }
  if (status === "approved" && week.week?.decidedAt) {
    lines.push({
      key: "approved",
      text: t("people:weeks.notes.approved", {
        name: week.week.decidedBy?.name ?? "",
        date: formatDateTime(week.week.decidedAt),
      }),
    });
  }
  if (status === "submitted" && own) {
    lines.push({ key: "submitted", text: t("people:weeks.notes.submitted") });
  }
  if (week.running) {
    lines.push({
      key: "running",
      warning: true,
      text: t("people:weeks.notes.running"),
    });
  }
  if (week.openQuestions > 0) {
    lines.push({
      key: "questions",
      warning: true,
      text: (
        <>
          {t("people:weeks.notes.questions", { count: week.openQuestions })}{" "}
          <Link
            to="/dashboard/workspace/$workspaceId/people"
            params={{ workspaceId }}
            search={{
              tab: "attendance",
              view: "days",
              from: week.weekStart,
              ...(own ? {} : { userId: week.person.id }),
            }}
            className="underline underline-offset-2"
          >
            {t("people:weeks.notes.openAttendance")}
          </Link>
        </>
      ),
    });
  }
  if (lines.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {lines.map((line) => (
        <li
          key={line.key}
          className={cn(
            "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
            line.warning
              ? "border-warning/40 bg-warning/8"
              : "border-border bg-card",
          )}
        >
          {line.warning && (
            <CircleAlert
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-warning-foreground"
            />
          )}
          <span className="min-w-0 break-words">{line.text}</span>
        </li>
      ))}
    </ul>
  );
}

function WeekHistory({ history }: { history: TimeWeek["history"] }) {
  const { t } = useTranslation();
  const titles: Record<string, string> = {
    submitted: t("people:weeks.history.submitted"),
    withdrawn: t("people:weeks.history.withdrawn"),
    approved: t("people:weeks.history.approved"),
    returned: t("people:weeks.history.returned"),
    reopened: t("people:weeks.history.reopened"),
    corrected: t("people:weeks.history.corrected"),
  };
  return (
    <HistoryList
      query={{ data: history, isError: false, refetch: () => undefined }}
      describe={(event) => ({ title: titles[event.action] ?? event.action })}
    />
  );
}

function TaskName({ row }: { row: WeekRow }) {
  const { t } = useTranslation();
  if (!row.task) {
    return (
      <span className="text-muted-foreground">
        {t("people:weeks.hiddenProjects")}
      </span>
    );
  }
  const { task } = row;
  return (
    <span className="block min-w-0">
      <span className="line-clamp-2 break-words font-medium text-[13px] leading-[18px]">
        {task.title}
      </span>
      <span className="block truncate text-muted-foreground text-xs">
        {formatTaskKey(task.projectSlug, task.number ?? undefined)} ·{" "}
        {task.projectName}
        {task.inTrash ? ` · ${t("people:weeks.inTrash")}` : ""}
      </span>
    </span>
  );
}

const COLUMNS =
  "@3xl:grid-cols-[minmax(0,1fr)_repeat(7,minmax(3.25rem,4rem))_4.5rem]";

/**
 * Tasks down, days across; a task opens to its entries. Too narrow for the
 * days, each task shows its total, and the days are in the entries.
 */
function WeekGrid({
  workspaceId,
  week,
  own,
  onCorrect,
}: {
  workspaceId: string;
  week: TimeWeek;
  own: boolean;
  onCorrect: (target: CorrectTarget) => void;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const sums = [
    {
      key: "logged",
      label: t("people:weeks.logged"),
      of: (day: TimeWeek["days"][number]) => day.seconds,
      total: week.seconds,
      strong: true,
      shown: true,
    },
    {
      key: "atWork",
      label: t("people:weeks.atWork"),
      of: (day: TimeWeek["days"][number]) => day.attendanceSeconds,
      total: week.attendanceSeconds,
      shown: week.attendanceOn,
    },
    {
      key: "planned",
      label: t("people:hours.planned"),
      of: (day: TimeWeek["days"][number]) => day.plannedSeconds,
      total: week.plannedSeconds,
      shown: true,
    },
  ].filter((line) => line.shown);

  return (
    <div className="@container">
      <section
        aria-label={t("people:weeks.grid")}
        className="overflow-hidden rounded-lg border border-border bg-card"
      >
        <div
          aria-hidden
          className={cn(
            "hidden items-end gap-2 border-border border-b bg-muted/40 px-3 py-1.5 font-medium text-muted-foreground text-xs @3xl:grid",
            COLUMNS,
          )}
        >
          <span>{t("people:weeks.task")}</span>
          {week.days.map(({ day, closed, away }) => (
            <span
              key={day}
              className={cn(
                "text-end",
                day === week.today && "text-foreground",
                (closed || away) && "italic",
              )}
            >
              {dayText(day, { weekday: "short", day: "numeric" })}
            </span>
          ))}
          <span className="text-end">{t("people:weeks.total")}</span>
        </div>
        <ul className="divide-y divide-border/60">
          {week.rows.map((row) => {
            const key = row.task?.id ?? "hidden";
            const shown = open.has(key);
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-expanded={row.task ? shown : undefined}
                  disabled={!row.task}
                  onClick={() => toggle(key)}
                  className={cn(
                    "grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-start text-sm outline-none enabled:hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    COLUMNS,
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground transition-transform",
                        !shown && "-rotate-90 rtl:rotate-90",
                        !row.task && "invisible",
                      )}
                    />
                    <TaskName row={row} />
                  </span>
                  {row.days.map((seconds, index) => (
                    <span
                      key={week.days[index]?.day}
                      className={cn(
                        "hidden text-end text-[13px] tabular-nums @3xl:block",
                        seconds === 0 && "text-muted-foreground/60",
                      )}
                    >
                      {hours(seconds)}
                    </span>
                  ))}
                  <span className="text-end font-semibold text-[13px] tabular-nums">
                    {hours(row.seconds)}
                  </span>
                </button>
                {shown && row.task && (
                  <EntryList
                    workspaceId={workspaceId}
                    week={week}
                    row={row}
                    taskId={row.task.id}
                    own={own}
                    onCorrect={onCorrect}
                  />
                )}
              </li>
            );
          })}
        </ul>
        <div className="hidden border-border border-t bg-muted/40 py-1 @3xl:block">
          {sums.map((line) => (
            <div
              key={line.key}
              className={cn(
                "grid items-center gap-2 px-3 py-1 text-[13px]",
                COLUMNS,
                line.strong ? "font-semibold" : "text-muted-foreground",
              )}
            >
              <span className="ps-5.5">{line.label}</span>
              {week.days.map((day) => (
                <span key={day.day} className="text-end tabular-nums">
                  {line.key === "planned" && day.away?.hours === null
                    ? t("people:attendance.state.away")
                    : hours(line.of(day))}
                </span>
              ))}
              <span className="text-end tabular-nums">{hours(line.total)}</span>
            </div>
          ))}
        </div>
      </section>
      <section
        aria-label={t("people:weeks.perDay")}
        className="mt-4 overflow-hidden rounded-lg border border-border bg-card @3xl:hidden"
      >
        <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,auto)] gap-x-4 gap-y-1.5 px-3 py-2.5 text-[13px] tabular-nums">
          <span />
          {["logged", "atWork", "planned"].map((key) => {
            const line = sums.find((sum) => sum.key === key);
            return (
              <span
                key={key}
                className="text-end text-muted-foreground text-xs"
              >
                {line?.label ?? ""}
              </span>
            );
          })}
          {week.days.map((day) => (
            <Fragment key={day.day}>
              <span className={cn(day.day === week.today && "font-medium")}>
                {dayText(day.day)}
              </span>
              {["logged", "atWork", "planned"].map((key) => {
                const line = sums.find((sum) => sum.key === key);
                return (
                  <span
                    key={key}
                    className={cn(
                      "text-end",
                      key !== "logged" && "text-muted-foreground",
                    )}
                  >
                    {!line
                      ? ""
                      : key === "planned" && day.away?.hours === null
                        ? t("people:attendance.state.away")
                        : hours(line.of(day))}
                  </span>
                );
              })}
            </Fragment>
          ))}
        </div>
      </section>
    </div>
  );
}

function EntryList({
  workspaceId,
  week,
  row,
  taskId,
  own,
  onCorrect,
}: {
  workspaceId: string;
  week: TimeWeek;
  row: WeekRow;
  taskId: string;
  own: boolean;
  onCorrect: (target: CorrectTarget) => void;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const [editing, setEditing] = useState<string | null>(null);
  const entries = row.entries.filter((entry) => !entry.correctsId);
  const correctionsOf = (entry: WeekEntry) =>
    row.entries.filter((other) => other.correctsId === entry.id);
  const inTrash = row.task?.inTrash ?? false;
  const mayEdit = own && !locked(week) && !inTrash;
  return (
    <ul className="flex flex-col gap-1.5 border-border/60 border-t bg-muted/20 px-3 py-2 ps-8.5">
      {entries.map((entry) => {
        const corrections = correctionsOf(entry);
        const total =
          (entry.seconds ?? 0) +
          corrections.reduce((sum, one) => sum + (one.seconds ?? 0), 0);
        const label = dayText(entry.day);
        if (editing === entry.id) {
          return (
            <li key={entry.id} className="max-w-sm text-sm">
              <EditTimeEntryForm
                taskId={taskId}
                workspaceId={workspaceId}
                entry={entry}
                onDone={() => setEditing(null)}
              />
            </li>
          );
        }
        return (
          <li key={entry.id} className="flex flex-col gap-0.5 text-[13px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="w-24 shrink-0">{label}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {clockText(entry.startTime, week.timeZone)} –{" "}
                {entry.endTime
                  ? clockText(entry.endTime, week.timeZone)
                  : t("tasks:timeTracking.running")}
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                {entry.seconds === null ? "" : hours(total)}
              </span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {[entry.operationName, entry.description]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {week.may.correct && entry.seconds !== null && !inTrash && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    onCorrect({
                      id: entry.id,
                      taskId,
                      title: row.task?.title ?? "",
                      day: label,
                      seconds: total,
                    })
                  }
                >
                  {t("people:weeks.actions.correct")}
                </Button>
              )}
              {mayEdit && entry.seconds !== null && (
                <span className="flex shrink-0 items-center gap-1 text-xs">
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={t("tasks:timeTracking.editEntry", {
                      date: label,
                    })}
                    onClick={() => setEditing(entry.id)}
                  >
                    {t("people:weeks.actions.edit")}
                  </Button>
                  <DeleteTimeEntryButton
                    taskId={taskId}
                    entryId={entry.id}
                    dateLabel={label}
                  />
                </span>
              )}
            </div>
            {corrections.map((one) => (
              <p
                key={one.id}
                className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs"
              >
                <Badge variant="warning">{t("people:weeks.correction")}</Badge>
                <span className="tabular-nums">
                  {(one.seconds ?? 0) > 0 ? "+" : ""}
                  {hours(one.seconds ?? 0)}
                </span>
                <span className="min-w-0 break-words">{one.description}</span>
              </p>
            ))}
          </li>
        );
      })}
      {own && !locked(week) && row.task && !inTrash && (
        <li>
          <AddWeekTime
            workspaceId={workspaceId}
            week={week}
            task={{ id: taskId, title: row.task.title }}
          />
        </li>
      )}
    </ul>
  );
}
