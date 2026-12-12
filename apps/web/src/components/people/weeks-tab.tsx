import { CalendarCheck, CircleCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  errorText,
  ListToolbar,
  LoadError,
  MetaLine,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { WaitingWeek } from "@/fetchers/people/time-weeks";
import { useTimeWeekMutations } from "@/hooks/mutations/people/use-time-week-mutations";
import {
  useTimeWeeks,
  useWaitingWeeks,
} from "@/hooks/queries/people/use-time-weeks";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { mondayIn } from "@/lib/hours";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import {
  DepartmentFilter,
  PersonName,
  useHours,
  WeekNav,
  weekText,
} from "./hours-ui";
import { WeekSheet } from "./week-sheet";
import { WeekStatusBadge } from "./week-status";

const VIEWS = ["mine", "waiting", "everyone"] as const;
type View = (typeof VIEWS)[number];

/** One's own week, and for those who sign off: what waits and everyone's. */
export function WeeksTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { canApproveTimeWeeks } = useWorkspacePermission();
  const weekStart = mondayIn(search.from);
  const list = useTimeWeeks(workspaceId, {
    weekStart,
    ...(search.departmentId ? { departmentId: search.departmentId } : {}),
  });
  const waiting = useWaitingWeeks(workspaceId);
  const signOff = list.data?.signOff ?? false;
  const others =
    canApproveTimeWeeks() ||
    (list.data?.people ?? []).some(({ person }) => person.id !== user?.id);
  const views: readonly View[] = !others
    ? ["mine"]
    : VIEWS.filter((one) => signOff || one !== "waiting");
  const view = views.find((known) => known === search.view) ?? "mine";
  const count = waiting.data?.weeks.length ?? 0;
  const labels: Record<View, string> = {
    mine: t("people:weeks.views.mine"),
    waiting: t("people:weeks.views.waiting"),
    everyone: t("people:weeks.views.everyone"),
  };
  const open = (userId: string, from: string) =>
    onSearchChange({ userId, from });

  // A week somebody linked to, such as from a notification.
  if (search.userId && search.userId !== user?.id) {
    return (
      <WeekSheet
        key={search.userId}
        workspaceId={workspaceId}
        userId={search.userId}
        weekStart={weekStart}
        onWeek={(from) => onSearchChange({ from })}
        onBack={() => onSearchChange({ userId: "" })}
      />
    );
  }

  const toggle = views.length > 1 && (
    <ToggleGroup
      size="sm"
      variant="outline"
      aria-label={t("people:weeks.views.label")}
      value={[view]}
      onValueChange={([next]) => {
        if (next) onSearchChange({ view: String(next), userId: "" });
      }}
    >
      {views.map((option) => (
        <Toggle key={option} value={option} className="gap-1.5 px-2 text-xs">
          {labels[option]}
          {option === "waiting" && count > 0 && (
            <Badge variant="info" size="sm">
              {count}
            </Badge>
          )}
        </Toggle>
      ))}
    </ToggleGroup>
  );

  if (view === "mine") {
    return (
      <>
        {toggle && <ListToolbar>{toggle}</ListToolbar>}
        {user?.id ? (
          <WeekSheet
            workspaceId={workspaceId}
            userId={user.id}
            weekStart={weekStart}
            onWeek={(from) => onSearchChange({ from })}
          />
        ) : (
          <RowsSkeleton />
        )}
      </>
    );
  }
  if (view === "waiting") {
    return (
      <>
        <ListToolbar>{toggle}</ListToolbar>
        <WaitingList workspaceId={workspaceId} query={waiting} onOpen={open} />
      </>
    );
  }
  return (
    <>
      <ListToolbar
        trailing={
          <WeekNav
            weekStart={weekStart}
            onChange={(from) => onSearchChange({ from })}
          />
        }
      >
        {toggle}
        <DepartmentFilter
          workspaceId={workspaceId}
          value={search.departmentId}
          onChange={(departmentId) => onSearchChange({ departmentId })}
        />
      </ListToolbar>
      <EveryoneList
        query={list}
        onOpen={(id) =>
          id === user?.id
            ? onSearchChange({ view: "mine" })
            : open(id, weekStart)
        }
      />
    </>
  );
}

const ROW =
  "flex min-h-14 w-full min-w-0 flex-col gap-1.5 py-2 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:flex-row sm:items-center sm:gap-3";

type Hours = {
  attendanceSeconds: number;
  plannedSeconds: number;
  overtimeSeconds: number;
  openQuestions: number;
};

function WeekFigures({ row, seconds }: { row: Hours; seconds: number }) {
  const { t } = useTranslation();
  const hours = useHours();
  return (
    <MetaLine
      parts={[
        <span key="logged" className="text-foreground tabular-nums">
          {t("people:weeks.loggedOf", {
            // "0h of 40h", not a dash in a sentence.
            logged:
              seconds === 0
                ? t("tasks:timeTracking.hours", { hours: 0 })
                : hours(seconds),
            planned: hours(row.plannedSeconds),
          })}
        </span>,
        row.attendanceSeconds > 0 &&
          t("people:weeks.atWorkFor", { hours: hours(row.attendanceSeconds) }),
        row.overtimeSeconds >= 60 &&
          t("people:attendance.over", { hours: hours(row.overtimeSeconds) }),
        row.openQuestions > 0 && (
          <Badge key="questions" variant="warning">
            {t("people:hours.openQuestions", { count: row.openQuestions })}
          </Badge>
        ),
      ]}
    />
  );
}

/** Weeks that wait, of any date, to open one by one or approve together. */
function WaitingList({
  workspaceId,
  query,
  onOpen,
}: {
  workspaceId: string;
  query: ReturnType<typeof useWaitingWeeks>;
  onOpen: (userId: string, weekStart: string) => void;
}) {
  const { t } = useTranslation();
  const { approveAll } = useTimeWeekMutations(workspaceId);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<{ name: string; why: string }[]>([]);

  if (query.isError && !query.data) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <RowsSkeleton />;
  const { weeks } = query.data;
  const selected = weeks.filter(({ week }) => chosen.has(week.id));
  const all = selected.length === weeks.length && weeks.length > 0;
  const toggle = ({ week }: WaitingWeek) =>
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(week.id)) next.add(week.id);
      return next;
    });
  const approve = async () => {
    setRefused([]);
    try {
      const { results } = await approveAll.mutateAsync(
        selected.map(({ week }) => week.id),
      );
      const done = results.filter((result) => result.approved).length;
      if (done > 0) {
        toast.success(t("people:weeks.approvedMany", { count: done }));
      }
      setRefused(
        results
          .filter((result) => !result.approved)
          .map((result) => ({
            name:
              weeks.find(({ week }) => week.id === result.weekId)?.person
                .name ?? "",
            why: result.message ?? t("people:hours.failed"),
          })),
      );
      setChosen(new Set());
    } catch (caught) {
      toast.error(errorText(caught, t("people:hours.failed")));
    }
  };

  const problems = refused.length > 0 && (
    <ul
      role="alert"
      className="border-border/80 border-b bg-warning/8 px-3 py-2 text-sm sm:px-4"
    >
      {refused.map(({ name, why }) => (
        <li key={`${name}-${why}`}>
          {name}: {why}
        </li>
      ))}
    </ul>
  );

  if (weeks.length === 0) {
    return (
      <>
        {problems}
        <EmptyState
          icon={<CircleCheck aria-hidden />}
          title={t("people:weeks.nothingWaiting.title")}
          description={t("people:weeks.nothingWaiting.description")}
        />
      </>
    );
  }
  return (
    <>
      <div className="flex min-h-11 flex-wrap items-center gap-3 border-border/80 border-b px-3 py-1.5 sm:px-4">
        <Checkbox
          aria-label={t("people:weeks.selectAll")}
          checked={all}
          indeterminate={selected.length > 0 && !all}
          onCheckedChange={() =>
            setChosen(
              all ? new Set() : new Set(weeks.map(({ week }) => week.id)),
            )
          }
        />
        <span className="text-muted-foreground text-sm">
          {selected.length > 0
            ? t("people:weeks.selected", { count: selected.length })
            : t("people:weeks.waitingCount", { count: weeks.length })}
        </span>
        <Button
          size="xs"
          className="ms-auto"
          disabled={selected.length === 0}
          loading={approveAll.isPending}
          onClick={() => void approve()}
        >
          {t("people:weeks.actions.approveSelected")}
        </Button>
      </div>
      {problems}
      <ul
        aria-label={t("people:weeks.views.waiting")}
        className="divide-y divide-border/50 border-border/50 border-b"
      >
        {weeks.map((row) => (
          <li
            key={row.week.id}
            className="flex min-w-0 items-center gap-3 px-3 sm:px-4"
          >
            <Checkbox
              aria-label={t("people:weeks.select", {
                name: row.person.name,
                week: weekText(row.weekStart),
              })}
              checked={chosen.has(row.week.id)}
              onCheckedChange={() => toggle(row)}
            />
            <button
              type="button"
              className={ROW}
              onClick={() => onOpen(row.person.id, row.weekStart)}
            >
              <PersonName person={row.person} className="sm:flex-1" />
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 ps-8 sm:ps-0">
                <span className="whitespace-nowrap font-medium text-xs tabular-nums">
                  {weekText(row.weekStart)}
                </span>
                <WeekFigures row={row} seconds={row.week.minutes * 60} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function EveryoneList({
  query,
  onOpen,
}: {
  query: ReturnType<typeof useTimeWeeks>;
  onOpen: (userId: string) => void;
}) {
  const { t } = useTranslation();
  if (query.isError && !query.data) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <RowsSkeleton />;
  const { people, signOff } = query.data;
  if (people.length === 0) {
    return (
      <EmptyState
        icon={<CalendarCheck aria-hidden />}
        title={t("people:attendance.nobody.title")}
        description={t("people:attendance.nobody.description")}
      />
    );
  }
  return (
    <ul
      aria-label={t("people:weeks.views.everyone")}
      className="divide-y divide-border/50 border-border/50 border-b"
    >
      {people.map((row) => (
        <li key={row.person.id}>
          <button
            type="button"
            className={`${ROW} px-3 sm:px-4`}
            onClick={() => onOpen(row.person.id)}
          >
            <PersonName person={row.person} className="sm:flex-1" />
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 ps-8 sm:ps-0">
              <WeekFigures row={row} seconds={row.seconds} />
              {signOff && <WeekStatusBadge status={row.week?.status ?? null} />}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
