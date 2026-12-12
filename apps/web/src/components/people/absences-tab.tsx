import {
  CalendarDays,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  Pencil,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowStatic,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type {
  Absence,
  AbsenceList,
  AbsenceQuery,
} from "@/fetchers/people/people";
import { useAbsences, useDepartments } from "@/hooks/queries/people/use-people";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useIsMobile } from "@/hooks/use-mobile";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDate } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import { addDays, dayOf, isDay } from "@/lib/schedule/zoned";
import { AbsenceCalendar } from "./absence-calendar";
import { AbsenceDialog, OvertimeDialog, usePlannable } from "./absence-dialogs";
import { PersonLine, useAbsenceKindLabels } from "./people-ui";
import { DepartmentPicker } from "./person-picker";

export const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
/** The first day of the month `count` months on. */
export function addMonths(month: string, count: number) {
  const date = new Date(`${month}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 10);
}

/** Who is away and who works longer, as a month or as a list. */
export function AbsencesTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const phone = useIsMobile();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canUpdateSchedule } = useWorkspacePermission();
  const today = dayOf(
    Date.now(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const month = monthOf(isDay(search.from) ? search.from : today);
  const to = addDays(addMonths(month, 1), -1);
  const view =
    search.view === "list" || search.view === "calendar"
      ? search.view
      : phone
        ? "list"
        : "calendar";
  const query: AbsenceQuery = {
    from: month,
    to,
    ...(search.departmentId ? { departmentId: search.departmentId } : {}),
    ...(search.kind === "team" ? { team: "true" as const } : {}),
  };
  const absences = useAbsences(workspaceId, query);
  const departments = useDepartments(workspaceId);
  const hasTeam = absences.data?.hasTeam ?? false;
  const plannable = usePlannable(workspaceId, hasTeam);
  const [open, setOpen] = useState<Absence | "new" | null>(null);
  const [extra, setExtra] = useState(false);
  const overtimeOn = isEnabled("scheduling") && canUpdateSchedule();
  const data = absences.data;
  const nothing =
    data && data.absences.length === 0 && data.overtime.length === 0;
  const monthText = formatDate(`${month}T00:00:00Z`, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <>
      <PageActions>
        <HeaderAction
          icon={Plus}
          label={t("people:absences.add")}
          onClick={() => setOpen("new")}
        />
        {overtimeOn && (
          <MoreActions
            actions={[
              {
                id: "overtime",
                label: t("people:absences.overtime.add"),
                icon: Clock,
                onSelect: () => setExtra(true),
              },
            ]}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          <fieldset className="flex min-w-0 items-center gap-1">
            <legend className="sr-only">{t("people:absences.month")}</legend>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label={t("people:absences.previousMonth")}
              title={t("people:absences.previousMonth")}
              onClick={() => onSearchChange({ from: addMonths(month, -1) })}
            >
              <ChevronLeft aria-hidden className="rtl:rotate-180" />
            </Button>
            <span
              aria-live="polite"
              className="min-w-28 whitespace-nowrap px-1 text-center font-medium text-xs"
            >
              {monthText}
            </span>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label={t("people:absences.nextMonth")}
              title={t("people:absences.nextMonth")}
              onClick={() => onSearchChange({ from: addMonths(month, 1) })}
            >
              <ChevronRight aria-hidden className="rtl:rotate-180" />
            </Button>
            {month !== monthOf(today) && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => onSearchChange({ from: "" })}
              >
                {t("people:absences.thisMonth")}
              </Button>
            )}
          </fieldset>
        }
      >
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("people:absences.views.label")}
          value={[view]}
          onValueChange={([next]) => {
            if (next) onSearchChange({ view: String(next) });
          }}
        >
          <Toggle value="calendar" className="gap-1.5 px-2 text-xs">
            <CalendarDays aria-hidden className="size-3.5" />
            {t("people:absences.views.calendar")}
          </Toggle>
          <Toggle value="list" className="gap-1.5 px-2 text-xs">
            <List aria-hidden className="size-3.5" />
            {t("people:absences.views.list")}
          </Toggle>
        </ToggleGroup>
        {((departments.data?.length ?? 0) > 0 || search.departmentId) && (
          <DepartmentPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("people:people.department")}
            noneLabel={t("people:people.allDepartments")}
            value={search.departmentId ?? null}
            onChange={(id) => onSearchChange({ departmentId: id ?? "" })}
          />
        )}
        {(hasTeam || search.kind === "team") && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("people:people.who.label")}
            noneLabel={t("people:people.who.all")}
            value={search.kind === "team" ? "team" : null}
            onChange={(kind) => onSearchChange({ kind: kind ?? "" })}
            options={[{ value: "team", label: t("people:people.who.team") }]}
          />
        )}
      </ListToolbar>

      {absences.isPending ? (
        <RowsSkeleton />
      ) : !data ? (
        <LoadError onRetry={() => void absences.refetch()} />
      ) : nothing ? (
        <EmptyState
          icon={<CalendarOff aria-hidden />}
          title={t("people:absences.emptyTitle", { month: monthText })}
          description={t("people:absences.emptyDescription")}
          action={
            <Button size="sm" variant="outline" onClick={() => setOpen("new")}>
              <Plus aria-hidden />
              {t("people:absences.add")}
            </Button>
          }
        />
      ) : view === "calendar" ? (
        <AbsenceCalendar
          from={month}
          to={to}
          today={today}
          absences={data.absences}
          overtime={data.overtime}
          onOpen={setOpen}
        />
      ) : (
        <AbsenceListView data={data} onOpen={setOpen} />
      )}

      {open && (
        <AbsenceDialog
          workspaceId={workspaceId}
          absence={open === "new" ? null : open}
          plannable={plannable}
          onClose={() => setOpen(null)}
        />
      )}
      {extra && (
        <OvertimeDialog
          workspaceId={workspaceId}
          onClose={() => setExtra(false)}
        />
      )}
    </>
  );
}

export function AbsenceRow({
  absence,
  onOpen,
  hideName = false,
}: {
  absence: Absence;
  onOpen: (absence: Absence) => void;
  hideName?: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const kinds = useAbsenceKindLabels();
  const when =
    absence.startsOn === absence.endsOn
      ? day(absence.startsOn)
      : t("people:absences.range", {
          from: day(absence.startsOn),
          to: day(absence.endsOn),
        });
  return (
    <ListRowStatic
      title={hideName ? when : <PersonLine person={absence.person} />}
      meta={
        <MetaLine
          parts={[
            !hideName && when,
            absence.hours !== null &&
              t("people:absences.hoursADay", { count: absence.hours }),
            absence.kind && kinds[absence.kind],
            absence.note && (
              <span
                key="note"
                className="max-w-64 truncate"
                title={absence.note}
              >
                {absence.note}
              </span>
            ),
          ]}
        />
      }
      actions={
        absence.editable ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("people:absences.editTitle", {
              name: absence.person.name,
            })}
            onClick={() => onOpen(absence)}
          >
            <Pencil aria-hidden />
          </Button>
        ) : undefined
      }
    />
  );
}

function AbsenceListView({
  data,
  onOpen,
}: {
  data: AbsenceList;
  onOpen: (absence: Absence) => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  return (
    <>
      {data.absences.length > 0 && (
        <ListRows label={t("people:tabs.absences")}>
          {data.absences.map((absence) => (
            <li key={absence.id}>
              <AbsenceRow absence={absence} onOpen={onOpen} />
            </li>
          ))}
        </ListRows>
      )}
      {data.overtime.length > 0 && (
        <section aria-labelledby="people-overtime">
          <h2
            id="people-overtime"
            className="px-3 pt-5 pb-2 font-semibold text-sm sm:px-4"
          >
            {t("people:absences.overtime.title")}
          </h2>
          <ListRows label={t("people:absences.overtime.title")}>
            {data.overtime.map((extra) => (
              <li key={extra.id}>
                <ListRowStatic
                  title={<PersonLine person={extra.person} />}
                  meta={
                    <MetaLine
                      parts={[
                        day(extra.day),
                        extra.hours !== null &&
                          t("people:absences.overtime.count", {
                            count: extra.hours,
                          }),
                        extra.workCenter.name,
                      ]}
                    />
                  }
                />
              </li>
            ))}
          </ListRows>
        </section>
      )}
    </>
  );
}
