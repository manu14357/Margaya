import { Link } from "@tanstack/react-router";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Plus,
  TriangleAlert,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ConfirmDelete,
  EmptyState,
  HeaderAction,
  ListRows,
  LoadError,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { DispatchBoard } from "@/fetchers/service/jobs";
import { useVisitMutations } from "@/hooks/mutations/service/use-job-mutations";
import { useDispatchBoard } from "@/hooks/queries/service/use-jobs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { getInitials } from "@/lib/get-initials";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { addDays, dayLoad, isDay, today, weekStart } from "./dispatch-days";
import { JobRow, useJobError } from "./job-ui";
import { VisitDialog } from "./visit-dialog";

type BoardVisit = DispatchBoard["visits"][number];
type Person = DispatchBoard["people"][number];
type Planning = {
  visit: BoardVisit | null;
  job: { id: string; number: string; title: string } | null;
  start?: { userId?: string; day?: string };
};

/**
 * Who goes to which job, a day or a week at a time. It says when someone
 * has more than their day or is away, and never stops the plan.
 * `view` is day or week; `from` is the day shown first.
 */
export function DispatchTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t, i18n } = useTranslation();
  const { canDispatchServiceJobs } = useWorkspacePermission();
  const plans = canDispatchServiceJobs();
  const week = search.view !== "day";
  const now = today();
  const shown = isDay(search.from) ? search.from : now;
  const from = week ? weekStart(shown) : shown;
  const days = week ? 7 : 1;
  const board = useDispatchBoard(workspaceId, from, days);
  const [planning, setPlanning] = useState<Planning | null>(null);
  const [removing, setRemoving] = useState<BoardVisit | null>(null);
  const { remove } = useVisitMutations(workspaceId);
  const explain = useJobError();

  const go = (day: string) => onSearchChange({ from: day === now ? "" : day });
  const weekday = (day: string, style: "short" | "long") =>
    new Intl.DateTimeFormat(i18n.language, {
      weekday: style,
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
  const range = week
    ? `${weekday(from, "short")} – ${weekday(addDays(from, 6), "short")}`
    : weekday(from, "long");
  const data = board.data;
  const names = new Map(data?.people.map((person) => [person.id, person.name]));

  return (
    <>
      <PageActions>
        {plans && (
          <HeaderAction
            icon={Plus}
            label={t("service:dispatch.plan")}
            onClick={() => setPlanning({ visit: null, job: null })}
          />
        )}
      </PageActions>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={
              week
                ? t("service:dispatch.lastWeek")
                : t("service:dispatch.dayBefore")
            }
            onClick={() => go(addDays(from, -days))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="sm" onClick={() => go(now)}>
            {t("service:dispatch.today")}
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={
              week
                ? t("service:dispatch.nextWeek")
                : t("service:dispatch.dayAfter")
            }
            onClick={() => go(addDays(from, days))}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <h2
          className="min-w-0 flex-1 truncate font-medium text-sm max-sm:order-last max-sm:basis-full"
          aria-live="polite"
        >
          {range}
        </h2>
        <ToggleGroup
          size="sm"
          variant="outline"
          className="ms-auto"
          aria-label={t("service:dispatch.viewLabel")}
          value={[week ? "week" : "day"]}
          onValueChange={(values) => {
            const next = values[0];
            if (next === "day" || next === "week") {
              onSearchChange({ view: next === "week" ? "" : "day" });
            }
          }}
        >
          <Toggle value="day">{t("service:dispatch.day")}</Toggle>
          <Toggle value="week">{t("service:dispatch.week")}</Toggle>
        </ToggleGroup>
      </div>

      {board.isPending ? (
        <RowsSkeleton />
      ) : board.isError || !data ? (
        <LoadError onRetry={() => void board.refetch()} />
      ) : (
        <div className="flex min-w-0 flex-col gap-8 pb-6">
          {data.people.length === 0 ? (
            <EmptyState
              icon={<Users aria-hidden />}
              title={t("service:dispatch.noPeopleTitle")}
              description={t("service:dispatch.noPeopleDescription")}
            />
          ) : (
            <Board
              workspaceId={workspaceId}
              board={data}
              plans={plans}
              weekday={(day) => weekday(day, "short")}
              onPlan={(start) => setPlanning({ visit: null, job: null, start })}
              onEdit={(visit) =>
                setPlanning({
                  visit,
                  job: visit.job && {
                    id: visit.job.id,
                    number: visit.job.number,
                    title: visit.job.title,
                  },
                })
              }
              onRemove={setRemoving}
            />
          )}
          <div className="px-3 sm:px-4">
            <RecordSection
              id="dispatch-waiting"
              title={t("service:dispatch.waiting", {
                count: data.waitingTotal,
              })}
            >
              <p className="text-muted-foreground text-sm">
                {t("service:dispatch.waitingHint")}
              </p>
              {data.waiting.length === 0 ? (
                <SectionEmpty>{t("service:dispatch.noneWaiting")}</SectionEmpty>
              ) : (
                <ListRows label={t("service:dispatch.waitingLabel")}>
                  {data.waiting.map((job) => (
                    <li key={job.id} className="flex min-w-0 items-center">
                      <div className="min-w-0 flex-1">
                        <JobRow workspaceId={workspaceId} job={job} />
                      </div>
                      {plans && (
                        <Button
                          variant="outline"
                          size="xs"
                          className="me-3 shrink-0"
                          aria-label={t("service:dispatch.planJob", {
                            number: job.number,
                          })}
                          onClick={() =>
                            setPlanning({
                              visit: null,
                              job,
                              start: { day: from < now ? now : from },
                            })
                          }
                        >
                          <CalendarClock aria-hidden />
                          <span className="max-sm:sr-only">
                            {t("service:dispatch.plan")}
                          </span>
                        </Button>
                      )}
                    </li>
                  ))}
                </ListRows>
              )}
            </RecordSection>
          </div>
        </div>
      )}

      {plans && (
        <VisitDialog
          workspaceId={workspaceId}
          job={planning?.job ?? null}
          jobs={planning?.job ? undefined : data?.waiting}
          start={planning?.start}
          visit={
            planning?.visit
              ? {
                  ...planning.visit,
                  user: {
                    id: planning.visit.userId,
                    name: names.get(planning.visit.userId) ?? "",
                  },
                }
              : null
          }
          open={planning !== null}
          onOpenChange={(open) => !open && setPlanning(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.job?.number ?? ""}
        title={t("service:dispatch.removeTitle")}
        action={t("service:dispatch.remove")}
        description={t("service:dispatch.removeDescription", {
          name: removing ? (names.get(removing.userId) ?? "") : "",
          date: removing ? weekday(removing.day, "long") : "",
        })}
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() => {
          if (!removing) return;
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          });
        }}
      />
    </>
  );
}

/** People down the side, days across; it scrolls sideways on a phone. */
function Board({
  workspaceId,
  board,
  plans,
  weekday,
  onPlan,
  onEdit,
  onRemove,
}: {
  workspaceId: string;
  board: DispatchBoard;
  plans: boolean;
  weekday: (day: string) => string;
  onPlan: (start: { userId: string; day: string }) => void;
  onEdit: (visit: BoardVisit) => void;
  onRemove: (visit: BoardVisit) => void;
}) {
  const { t } = useTranslation();
  const closed = new Set(board.closedDays);
  const single = board.days.length === 1;
  const scroller = useRef<HTMLDivElement>(null);
  const people = useRef<HTMLTableCellElement>(null);
  const todayCell = useRef<HTMLTableCellElement>(null);
  const first = board.days[0];
  // A phone shows a few days of the week: start at today, not at Monday.
  useEffect(() => {
    const box = scroller.current;
    const cell = todayCell.current;
    if (!first || !box || !cell || box.scrollWidth <= box.clientWidth) return;
    if (getComputedStyle(box).direction !== "ltr") return;
    box.scrollLeft = cell.offsetLeft - (people.current?.offsetWidth ?? 0);
  }, [first]);
  return (
    <div ref={scroller} className="overflow-x-auto border-border border-y">
      <table
        className={cn(
          // Every day as wide as the next, however long a visit's title is.
          "w-full table-fixed border-collapse text-sm",
          single ? "min-w-80" : "min-w-[72rem] lg:min-w-[56rem]",
        )}
      >
        <caption className="sr-only">{t("service:dispatch.caption")}</caption>
        <thead>
          <tr className="border-border border-b bg-muted/40">
            <th
              ref={people}
              scope="col"
              className="sticky start-0 z-10 w-40 bg-muted px-3 py-2 text-start font-medium text-muted-foreground text-xs sm:w-48"
            >
              {t("service:dispatch.person")}
            </th>
            {board.days.map((day) => (
              <th
                key={day}
                ref={day === board.today ? todayCell : undefined}
                scope="col"
                className={cn(
                  "px-2 py-2 text-start font-medium text-xs",
                  day === board.today
                    ? "text-foreground"
                    : "text-muted-foreground",
                  closed.has(day) && "bg-muted/60",
                )}
              >
                {weekday(day)}
                {day === board.today && (
                  <span className="ms-1.5 rounded bg-primary px-1 py-px text-[10px] text-primary-foreground">
                    {t("service:dispatch.today")}
                  </span>
                )}
                {closed.has(day) && (
                  <span className="block font-normal">
                    {t("service:dispatch.closed")}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {board.people.map((person) => (
            <PersonRow
              key={person.id}
              workspaceId={workspaceId}
              board={board}
              person={person}
              closed={closed}
              plans={plans}
              onPlan={onPlan}
              onEdit={onEdit}
              onRemove={onRemove}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PersonRow({
  workspaceId,
  board,
  person,
  closed,
  plans,
  onPlan,
  onEdit,
  onRemove,
}: {
  workspaceId: string;
  board: DispatchBoard;
  person: Person;
  closed: Set<string>;
  plans: boolean;
  onPlan: (start: { userId: string; day: string }) => void;
  onEdit: (visit: BoardVisit) => void;
  onRemove: (visit: BoardVisit) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const away = new Map(person.away.map((one) => [one.day, one]));
  return (
    <tr className="border-border border-b last:border-b-0">
      <th
        scope="row"
        className="sticky start-0 z-10 bg-background px-3 py-2 text-start align-top font-normal"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Avatar className="size-6 shrink-0">
            {person.image ? <AvatarImage src={person.image} alt="" /> : null}
            <AvatarFallback className="bg-muted font-medium text-[11px]">
              {getInitials(person.name, "?")}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0">
            <span className="block truncate font-medium">{person.name}</span>
            <span className="block text-muted-foreground text-xs">
              {t("service:dispatch.perDay", {
                hours: format(person.hoursPerDay),
              })}
            </span>
          </span>
        </span>
      </th>
      {board.days.map((day) => {
        const visits = board.visits.filter(
          (visit) => visit.userId === person.id && visit.day === day,
        );
        const off = away.get(day);
        const load = dayLoad(visits, person.hoursPerDay);
        const warned = load.over || (off && visits.length > 0);
        return (
          <td
            key={day}
            className={cn(
              "px-1.5 py-1.5 align-top",
              closed.has(day) && "bg-muted/40",
              off && "bg-warning/4",
            )}
          >
            <div className="flex min-w-0 flex-col gap-1">
              {off && (
                <span className="text-muted-foreground text-xs">
                  {off.hours === null
                    ? t("service:dispatch.away")
                    : t("service:dispatch.awayHours", {
                        hours: format(String(off.hours)),
                      })}
                </span>
              )}
              {visits.map((visit) => (
                <VisitChip
                  key={visit.id}
                  workspaceId={workspaceId}
                  visit={visit}
                  plans={plans}
                  onEdit={() => onEdit(visit)}
                  onRemove={() => onRemove(visit)}
                />
              ))}
              {warned && (
                <span className="flex items-center gap-1 text-warning-foreground text-xs">
                  <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
                  {load.over
                    ? t("service:dispatch.overbooked", {
                        hours: format(String(load.hours)),
                        capacity: format(person.hoursPerDay),
                      })
                    : t("service:dispatch.plannedAway")}
                </span>
              )}
              {plans && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="w-full justify-start text-muted-foreground"
                  aria-label={t("service:dispatch.planFor", {
                    name: person.name,
                    date: day,
                  })}
                  onClick={() => onPlan({ userId: person.id, day })}
                >
                  <Plus aria-hidden />
                  <span className="sr-only sm:not-sr-only">
                    {visits.length === 0 ? t("service:dispatch.add") : ""}
                  </span>
                </Button>
              )}
            </div>
          </td>
        );
      })}
    </tr>
  );
}

function VisitChip({
  workspaceId,
  visit,
  plans,
  onEdit,
  onRemove,
}: {
  workspaceId: string;
  visit: BoardVisit;
  plans: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const hours = t("service:jobs.lines.hoursShort", {
    hours: format(visit.hours),
  });
  const job = visit.job;
  const body = (
    <>
      <span className="block truncate font-medium font-mono text-xs">
        {job ? job.number : t("service:dispatch.hiddenJob")}
        <span className="ms-1.5 font-normal font-sans text-muted-foreground">
          {hours}
        </span>
      </span>
      {job && (
        <span className="block truncate text-xs" title={job.title}>
          {job.title}
        </span>
      )}
      {job && (
        <span className="block truncate text-muted-foreground text-xs">
          {job.customer.name}
        </span>
      )}
    </>
  );
  const chip =
    "block w-full min-w-0 rounded-md border border-border bg-card px-2 py-1 text-start hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if (!plans || !job) {
    return job ? (
      <Link
        to="/dashboard/workspace/$workspaceId/service/jobs/$jobId"
        params={{ workspaceId, jobId: job.id }}
        className={chip}
      >
        {body}
      </Link>
    ) : (
      <span className={cn(chip, "hover:bg-card")}>{body}</span>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        className={chip}
        aria-label={t("service:dispatch.visitMenu", { number: job.number })}
      >
        {body}
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuItem
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/service/jobs/$jobId"
              params={{ workspaceId, jobId: job.id }}
            />
          }
        >
          {t("service:dispatch.openJob")}
        </MenuItem>
        <MenuItem onClick={onEdit}>{t("service:dispatch.change")}</MenuItem>
        <MenuItem variant="destructive" onClick={onRemove}>
          {t("service:dispatch.remove")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
