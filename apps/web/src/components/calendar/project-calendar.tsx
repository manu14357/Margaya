import { addMonths, addWeeks, isSameDay, startOfMonth } from "date-fns";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CalendarTask } from "@/components/calendar/calendar-task-bar";
import CalendarToolbar from "@/components/calendar/calendar-toolbar";
import CompactMonthGrid from "@/components/calendar/compact-month-grid";
import {
  effectiveSelectedDay,
  groupTasksByDay,
  parseDayKey,
  toDayKey,
} from "@/components/calendar/compact-month-model";
import DayAgenda from "@/components/calendar/day-agenda";
import DayCapturePopover, {
  type DayCaptureTarget,
} from "@/components/calendar/day-capture-popover";
import MonthGrid from "@/components/calendar/month-grid";
import {
  buildMonthWeeks,
  buildWeekDays,
  visibleDayIndexes,
} from "@/components/calendar/month-grid-model";
import MoveToDateDialog from "@/components/calendar/move-to-date-dialog";
import {
  ScheduleFieldPicker,
  useScheduleField,
} from "@/components/calendar/schedule-field";
import {
  buildStatusTones,
  isClosedTone,
  toneOf,
} from "@/components/calendar/status-tone";
import CreateTaskModal, {
  type CreateTaskPrefill,
} from "@/components/shared/modals/create-task-modal";
import { Button } from "@/components/ui/button";
import { useUpdateTaskDates } from "@/hooks/mutations/task/use-update-task-dates";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { getEntryColumn, withoutTriage } from "@/lib/column-groups";
import { formatDate } from "@/lib/format";
import { rescheduleTaskDates } from "@/lib/schedule-dates";
import { toScheduledTasks } from "@/lib/task-schedule";
import { toast } from "@/lib/toast";
import { useScheduleViewPreferences } from "@/store/schedule-view-preferences";
import { useUserPreferencesStore } from "@/store/user-preferences";
import type { ProjectWithTasks } from "@/types/project";

// Lanes are capped so a busy week cannot push a row taller than the viewport;
// anything past the cap surfaces as a per-day overflow hint.
const MAX_LANES_DESKTOP = 3;
const MAX_LANES_MOBILE = 2;
// The week view has one row, so each day has room for many more lanes.
const WEEK_LANES_DESKTOP = 10;
const WEEK_LANES_MOBILE = 6;

// Touch screens, and phones whatever the pointer, get the month (or the week,
// as a strip of seven days) as a compact overview plus a day agenda: bars a
// finger can hit would not fit in a day.
const COMPACT_QUERY = "(pointer: coarse), (max-width: 639px)";
// Below `lg` the toolbar takes a row of its own instead of crowding the
// filter bar.
const OWN_ROW_QUERY = "(max-width: 1023px)";

type ProjectCalendarProps = {
  workspaceId: string;
  projectId: string;
  /** The project as loaded, for colours and the entry column. */
  loadedProject: ProjectWithTasks | undefined;
  /** The project narrowed by the page's filters. */
  project: ProjectWithTasks | null;
  isLoading: boolean;
  isError: boolean;
  /** Offered beside the message when the tasks did not load. */
  onRetry?: () => void;
  /** Places the calendar's own toolbar (period, mode) in the page's bar. */
  renderToolbar: (calendarToolbar: ReactNode) => ReactNode;
  onOpenTask: (taskId: string) => void;
  /**
   * The compact month or week's selected day (`yyyy-MM-dd`), when the page
   * keeps it in its URL. Without `onSelectedDayChange` the calendar keeps it
   * itself.
   */
  selectedDay?: string;
  onSelectedDayChange?: (day: string | undefined) => void;
};

/**
 * A project's dated tasks on a month or week grid, with drag to reschedule
 * and a quick add on each day. The project page and project-scoped saved
 * views both draw it; each owns its data, filters and task sheet.
 */
export default function ProjectCalendar({
  workspaceId,
  projectId,
  loadedProject,
  project,
  isLoading,
  isError,
  onRetry,
  renderToolbar,
  onOpenTask,
  selectedDay: selectedDayProp,
  onSelectedDayChange,
}: ProjectCalendarProps) {
  const { t } = useTranslation();
  const weekStartsOn = useUserPreferencesStore((state) => state.weekStartsOn);
  const isMobile = useIsMobile();
  const isCompact = useMediaQuery(COMPACT_QUERY);
  const ownRow = useMediaQuery(OWN_ROW_QUERY);
  const mode = useScheduleViewPreferences((state) => state.calendarMode);
  const setMode = useScheduleViewPreferences((state) => state.setCalendarMode);
  const showWeekends = useScheduleViewPreferences(
    (state) => state.calendarShowWeekends,
  );
  const setShowWeekends = useScheduleViewPreferences(
    (state) => state.setCalendarShowWeekends,
  );
  const scheduleField = useScheduleField(projectId);
  const { canUpdateTasks, canCreateTasks } = useWorkspacePermission();
  const canEditDates = Boolean(canUpdateTasks());
  const canCreate = Boolean(canCreateTasks());
  const { mutate: updateTaskDates } = useUpdateTaskDates();
  // Any day of the visible period: the month or week that contains it shows.
  const [anchorDate, setAnchorDate] = useState(
    () => parseDayKey(selectedDayProp) ?? new Date(),
  );
  const [localSelectedDay, setLocalSelectedDay] = useState<string>();
  const selectedDayKey = onSelectedDayChange
    ? selectedDayProp
    : localSelectedDay;
  const setSelectedDayKey = onSelectedDayChange ?? setLocalSelectedDay;
  const [moveTarget, setMoveTarget] = useState<CalendarTask | null>(null);
  const [captureTarget, setCaptureTarget] = useState<DayCaptureTarget | null>(
    null,
  );
  const [composer, setComposer] = useState<{
    status?: string;
    prefill: CreateTaskPrefill;
  } | null>(null);
  // New tasks land in the project's entry column, as on the board.
  const entryColumn =
    getEntryColumn(loadedProject?.columns ?? []) ??
    withoutTriage(loadedProject?.columns ?? [])[0];
  const handleCreateTask = useCallback(
    (day: Date, anchor: HTMLElement) => {
      if (entryColumn) setCaptureTarget({ day, anchor });
      else setComposer({ prefill: { dueDate: day } });
    },
    [entryColumn],
  );
  const isWeek = mode === "week";
  const visibleMonth = startOfMonth(anchorDate);

  const scheduledTasks = useMemo(() => toScheduledTasks(project), [project]);
  // The board payload carries no column colours; the (shared, cached) column
  // list does.
  const { data: columnRecords } = useGetColumns(projectId);
  const tones = useMemo(() => {
    const colors = new Map(
      columnRecords?.map((record) => [record.slug, record.color]),
    );
    return buildStatusTones(
      loadedProject?.columns.map((column) => ({
        ...column,
        color: colors.get(column.slug),
      })),
    );
  }, [loadedProject?.columns, columnRecords]);

  const weeks = useMemo(
    () =>
      isWeek
        ? [buildWeekDays(anchorDate, weekStartsOn)]
        : buildMonthWeeks(anchorDate, weekStartsOn),
    [anchorDate, isWeek, weekStartsOn],
  );

  // A new period starts with the default day (today, or the 1st) selected.
  const clearSelectedDay = useCallback(() => {
    if (selectedDayKey) setSelectedDayKey(undefined);
  }, [selectedDayKey, setSelectedDayKey]);

  const handlePrevious = useCallback(() => {
    clearSelectedDay();
    setAnchorDate((current) =>
      isWeek ? addWeeks(current, -1) : startOfMonth(addMonths(current, -1)),
    );
  }, [isWeek, clearSelectedDay]);

  const handleNext = useCallback(() => {
    clearSelectedDay();
    setAnchorDate((current) =>
      isWeek ? addWeeks(current, 1) : startOfMonth(addMonths(current, 1)),
    );
  }, [isWeek, clearSelectedDay]);

  const handleToday = useCallback(() => {
    clearSelectedDay();
    setAnchorDate(new Date());
  }, [clearSelectedDay]);

  const visibleDays = useMemo(() => {
    const indexes = visibleDayIndexes(weeks[0] ?? [], showWeekends);
    return weeks.flatMap((week) => indexes.map((index) => week[index]));
  }, [weeks, showWeekends]);
  const tasksByDay = useMemo(
    () =>
      isCompact
        ? groupTasksByDay(visibleDays, scheduledTasks, (task) =>
            isClosedTone(toneOf(task.status, tones).tone),
          )
        : new Map<string, typeof scheduledTasks>(),
    [isCompact, visibleDays, scheduledTasks, tones],
  );
  const selectedDay = effectiveSelectedDay(
    parseDayKey(selectedDayKey),
    visibleDays,
    isWeek ? undefined : visibleMonth,
  );

  // Switching between month and week keeps the selected day in view.
  const handleModeChange = useCallback(
    (nextMode: typeof mode) => {
      if (isCompact) setAnchorDate(selectedDay);
      setMode(nextMode);
    },
    [isCompact, selectedDay, setMode],
  );
  const statusNames = useMemo(
    () =>
      new Map(
        loadedProject?.columns.map((column) => [column.slug, column.name]),
      ),
    [loadedProject?.columns],
  );

  const handleReschedule = useCallback(
    (movedTaskId: string, grabbedDay: Date, dropDay: Date) => {
      const task = [
        ...(project?.columns.flatMap((column) => column.tasks) ?? []),
        ...(project?.plannedTasks ?? []),
      ].find((candidate) => candidate.id === movedTaskId);
      if (!task) return;
      updateTaskDates(
        { task, ...rescheduleTaskDates(task, grabbedDay, dropDay) },
        {
          onError: (error) =>
            toast.error(error.message || t("tasks:calendar.rescheduleError")),
        },
      );
    },
    [project, updateTaskDates, t],
  );

  const handleMoveTask = useCallback(
    (moved: CalendarTask, day: Date) => {
      setMoveTarget(null);
      if (isSameDay(moved.scheduleEnd, day)) return;
      const task = [
        ...(project?.columns.flatMap((column) => column.tasks) ?? []),
        ...(project?.plannedTasks ?? []),
      ].find((candidate) => candidate.id === moved.id);
      if (!task) return;
      // The picked day becomes the last day; a start date keeps the span.
      updateTaskDates(
        { task, ...rescheduleTaskDates(task, moved.scheduleEnd, day) },
        {
          onSuccess: () =>
            toast.success(
              t("tasks:calendar.touch.moved", {
                date: formatDate(day, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                }),
              }),
            ),
          onError: (error) =>
            toast.error(error.message || t("tasks:calendar.rescheduleError")),
        },
      );
    },
    [project, updateTaskDates, t],
  );

  const calendarToolbar = (
    <CalendarToolbar
      visibleDate={isWeek ? (weeks[0]?.[0] ?? anchorDate) : visibleMonth}
      visibleEnd={isWeek ? weeks[0]?.[6] : undefined}
      mode={mode}
      onModeChange={handleModeChange}
      showWeekends={showWeekends}
      onShowWeekendsChange={setShowWeekends}
      onPrevious={handlePrevious}
      onNext={handleNext}
      onToday={handleToday}
      fieldPicker={
        <ScheduleFieldPicker
          fields={scheduleField.fields}
          value={scheduleField.fieldId}
          onChange={scheduleField.setFieldId}
        />
      }
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {renderToolbar(ownRow ? null : calendarToolbar)}
      {ownRow ? (
        <div className="shrink-0 border-border/80 border-b px-2 py-1.5 pointer-coarse:py-2">
          {calendarToolbar}
        </div>
      ) : null}

      {isLoading ? (
        <div className="border-border/80 border-b px-4 py-2 text-center">
          <p className="text-muted-foreground text-xs">
            {t("common:empty.loading")}
          </p>
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-center gap-3 border-b border-border/80 px-4 py-3"
        >
          <p className="text-sm font-semibold text-destructive">
            {t("tasks:calendar.loadError")}
          </p>
          {onRetry ? (
            <Button size="sm" variant="outline" onClick={onRetry}>
              {t("common:states.error.tryAgain")}
            </Button>
          ) : null}
        </div>
      ) : scheduledTasks.length === 0 ? (
        <div className="border-b border-border/80 px-4 py-3 text-center">
          <p className="text-sm font-semibold text-foreground">
            {t("tasks:calendar.noTasks")}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {t("tasks:calendar.noTasksSubtitle")}
          </p>
        </div>
      ) : null}

      {isCompact ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain lg:flex-row lg:overflow-hidden">
          <div className="shrink-0 lg:min-h-0 lg:flex-1 lg:overflow-auto">
            <CompactMonthGrid
              weeks={weeks}
              visibleMonth={isWeek ? undefined : visibleMonth}
              tasksByDay={tasksByDay}
              selectedDay={selectedDay}
              onSelectDay={(day) => setSelectedDayKey(toDayKey(day))}
              showWeekends={showWeekends}
              tones={tones}
            />
          </div>
          <DayAgenda
            day={selectedDay}
            tasks={tasksByDay.get(toDayKey(selectedDay)) ?? []}
            projectSlug={project?.slug}
            tones={tones}
            statusNames={statusNames}
            isLoading={isLoading}
            onOpenTask={onOpenTask}
            onCreateTask={canCreate ? handleCreateTask : undefined}
            onMoveTask={canEditDates ? setMoveTarget : undefined}
            className="border-border/80 border-t lg:w-80 lg:shrink-0 lg:overflow-auto lg:border-t-0 lg:border-l xl:w-96"
          />
        </div>
      ) : (
        <MonthGrid
          weeks={weeks}
          tasks={scheduledTasks}
          visibleMonth={isWeek ? undefined : visibleMonth}
          maxLanes={
            isWeek
              ? isMobile
                ? WEEK_LANES_MOBILE
                : WEEK_LANES_DESKTOP
              : isMobile
                ? MAX_LANES_MOBILE
                : MAX_LANES_DESKTOP
          }
          projectSlug={project?.slug}
          onOpenTask={onOpenTask}
          showWeekends={showWeekends}
          canEditDates={canEditDates}
          onReschedule={handleReschedule}
          onCreateTask={canCreate ? handleCreateTask : undefined}
          tones={tones}
          field={scheduleField.display}
        />
      )}

      <MoveToDateDialog
        task={moveTarget}
        onClose={() => setMoveTarget(null)}
        onMove={handleMoveTask}
      />

      {entryColumn ? (
        <DayCapturePopover
          projectId={projectId}
          workspaceId={workspaceId}
          target={captureTarget}
          column={entryColumn}
          onClose={() => setCaptureTarget(null)}
          onOpenComposer={setComposer}
        />
      ) : null}

      <CreateTaskModal
        open={composer !== null}
        onClose={() => setComposer(null)}
        projectId={projectId}
        status={composer?.status}
        prefill={composer?.prefill}
      />
    </div>
  );
}
