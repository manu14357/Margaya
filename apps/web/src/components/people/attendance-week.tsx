import { CalendarClock } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  LoadError,
  MetaLine,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PersonWeek } from "@/fetchers/people/attendance";
import { useAttendanceWeek } from "@/hooks/queries/people/use-attendance";
import { cn } from "@/lib/cn";
import { daysOfWeek } from "@/lib/hours";
import { dayText, PersonName, useHours } from "./hours-ui";

/** Hours per person and day, what was planned, and the overtime. */
export function AttendanceWeekView({
  workspaceId,
  weekStart,
  departmentId,
  onOpen,
}: {
  workspaceId: string;
  weekStart: string;
  departmentId: string | undefined;
  /** Shows the entries of one person. */
  onOpen: (userId: string) => void;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const query = useAttendanceWeek(workspaceId, {
    weekStart,
    ...(departmentId ? { departmentId } : {}),
  });
  if (query.isError && !query.data) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <RowsSkeleton />;
  const { people } = query.data;
  if (people.length === 0) {
    return (
      <EmptyState
        icon={<CalendarClock aria-hidden />}
        title={t("people:attendance.nobody.title")}
        description={t("people:attendance.nobody.description")}
      />
    );
  }
  const questions = (row: PersonWeek) =>
    row.openQuestions > 0 && (
      <Badge variant="warning">
        {t("people:hours.openQuestions", { count: row.openQuestions })}
      </Badge>
    );
  const dayNote = (day: PersonWeek["days"][number]) =>
    day.away
      ? t("people:attendance.state.away")
      : day.closed
        ? t("people:attendance.closed")
        : undefined;

  return (
    <div className="@container">
      <ul className="divide-y divide-border/50 border-border/50 border-b @3xl:hidden">
        {people.map((row) => (
          <li key={row.person.id}>
            <button
              type="button"
              onClick={() => onOpen(row.person.id)}
              className="flex min-h-14 w-full flex-col gap-1 px-3 py-2 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-4"
            >
              <span className="flex w-full items-center justify-between gap-3">
                <PersonName person={row.person} />
                <span className="shrink-0 font-semibold text-sm tabular-nums">
                  {hours(row.seconds)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2 ps-8">
                <MetaLine
                  parts={[
                    t("people:attendance.ofPlanned", {
                      hours: hours(row.plannedSeconds),
                    }),
                    row.overtimeSeconds >= 60 &&
                      t("people:attendance.over", {
                        hours: hours(row.overtimeSeconds),
                      }),
                    row.shiftName,
                  ]}
                />
                {questions(row)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden @3xl:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="ps-4">{t("people:hours.person")}</TableHead>
              {daysOfWeek(weekStart).map((day) => (
                <TableHead key={day} className="text-end">
                  {dayText(day, { weekday: "short", day: "numeric" })}
                </TableHead>
              ))}
              <TableHead className="text-end">
                {t("people:attendance.worked")}
              </TableHead>
              <TableHead className="text-end">
                {t("people:hours.planned")}
              </TableHead>
              <TableHead className="pe-4 text-end">
                {t("people:hours.overtime")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((row) => (
              <TableRow key={row.person.id}>
                <TableCell className="ps-4">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpen(row.person.id)}
                      className="min-w-0 max-w-52 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <PersonName person={row.person} />
                    </button>
                    {questions(row)}
                  </div>
                </TableCell>
                {row.days.map((day) => (
                  <TableCell
                    key={day.day}
                    title={dayNote(day)}
                    className={cn(
                      "text-end tabular-nums",
                      day.seconds === 0 && "text-muted-foreground",
                    )}
                  >
                    {day.seconds === 0 && day.away
                      ? t("people:attendance.state.away")
                      : hours(day.seconds)}
                  </TableCell>
                ))}
                <TableCell className="text-end font-semibold tabular-nums">
                  {hours(row.seconds)}
                </TableCell>
                <TableCell className="text-end text-muted-foreground tabular-nums">
                  {hours(row.plannedSeconds)}
                </TableCell>
                <TableCell
                  className={cn(
                    "pe-4 text-end tabular-nums",
                    row.overtimeSeconds >= 60
                      ? "font-medium text-warning-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {hours(row.overtimeSeconds)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
