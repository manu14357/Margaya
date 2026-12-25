import { useId } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Switch } from "@/components/ui/switch";
import type {
  SiteCalendar,
  WorkingCalendars,
} from "@/fetchers/scheduling/calendars";
import { useCalendarMutations } from "@/hooks/mutations/scheduling/use-calendar-mutations";
import { shiftSpanText } from "@/lib/hours";
import { TimeRange, useSaved, WeekdayToggles } from "./calendar-parts";
import { asHours } from "./capacity-chart";
import { useHoursSourceLabels, useScheduleFormat } from "./schedule-words";

/** The working week everything follows that has no hours of its own. */
export function WorkspaceHours({
  workspaceId,
  calendars,
}: {
  workspaceId: string;
  calendars: WorkingCalendars;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { workspaceHours } = useCalendarMutations(workspaceId);
  const saved = useSaved();
  const { workspace } = calendars;
  return (
    <SettingsSection
      title={t("scheduling:settings.hours.title")}
      description={t("scheduling:settings.hours.description")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("scheduling:settings.hours.days")}
          description={t("scheduling:settings.hours.daysHint")}
        >
          <WeekdayToggles
            label={t("scheduling:settings.hours.days")}
            value={workspace.workingDays}
            disabled={workspaceHours.isPending}
            onChange={(workingDays) =>
              workspaceHours.mutate({ workingDays }, saved)
            }
          />
        </SettingsRow>
        <SettingsRow
          label={t("scheduling:settings.hours.times")}
          description={t("scheduling:settings.hours.timesHint", {
            zone: workspace.timeZone,
          })}
        >
          <TimeRange
            idBase={base}
            start={workspace.dayStart}
            end={workspace.dayEnd}
            disabled={workspaceHours.isPending}
            onChange={(change) => workspaceHours.mutate(change, saved)}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}

/** Sites that work at other times than the workspace. */
export function SiteHours({
  workspaceId,
  calendars,
}: {
  workspaceId: string;
  calendars: WorkingCalendars;
}) {
  const { t } = useTranslation();
  if (calendars.sites.length === 0) return null;
  return (
    <SettingsSection
      title={t("scheduling:settings.sites.title")}
      description={t("scheduling:settings.sites.description")}
    >
      <SettingsGroup>
        {calendars.sites.map((site) => (
          <SiteRow
            key={site.id}
            workspaceId={workspaceId}
            site={site}
            usual={calendars.workspace}
          />
        ))}
      </SettingsGroup>
    </SettingsSection>
  );
}

function SiteRow({
  workspaceId,
  site,
  usual,
}: {
  workspaceId: string;
  site: SiteCalendar;
  usual: WorkingCalendars["workspace"];
}) {
  const { t } = useTranslation();
  const base = useId();
  const { siteCalendar } = useCalendarMutations(workspaceId);
  const saved = useSaved();
  const own =
    site.workingDays !== null || site.dayStart !== null || site.dayEnd !== null;
  const save = (
    patch: Omit<Parameters<typeof siteCalendar.mutate>[0], "siteId">,
  ) => siteCalendar.mutate({ siteId: site.id, ...patch }, saved);
  const staffing = [
    { value: "yes", label: t("scheduling:settings.sites.staffed") },
    { value: "no", label: t("scheduling:settings.sites.notStaffed") },
  ];
  return (
    <SettingsRow
      stacked
      label={site.name}
      description={
        site.shifts.length > 0
          ? t("scheduling:settings.sites.byShifts", {
              shifts: site.shifts.map(({ name }) => name).join(", "),
            })
          : t("scheduling:settings.sites.zone", { zone: site.timeZone })
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {site.shifts.length === 0 && (
            <label
              htmlFor={`${base}-own`}
              className="flex items-center gap-2 text-sm"
            >
              <Switch
                id={`${base}-own`}
                checked={own}
                disabled={siteCalendar.isPending}
                onCheckedChange={(next) =>
                  save(
                    next
                      ? {
                          workingDays: usual.workingDays,
                          dayStart: usual.dayStart,
                          dayEnd: usual.dayEnd,
                        }
                      : { workingDays: null, dayStart: null, dayEnd: null },
                  )
                }
              />
              {t("scheduling:settings.sites.own")}
            </label>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-muted-foreground text-xs">
              {t("scheduling:settings.sites.staffing")}
            </span>
            <OptionSelect
              label={t("scheduling:settings.sites.staffingOf", {
                name: site.name,
              })}
              className="w-auto min-w-44 max-w-full"
              value={
                site.staffingRequired === null
                  ? null
                  : site.staffingRequired
                    ? "yes"
                    : "no"
              }
              noneLabel={t("scheduling:settings.sites.asWorkspace")}
              options={staffing}
              disabled={siteCalendar.isPending}
              onChange={(next) =>
                save({
                  staffingRequired: next === null ? null : next === "yes",
                })
              }
            />
          </div>
        </div>
        {own && site.shifts.length === 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <WeekdayToggles
              label={t("scheduling:settings.sites.daysOf", {
                name: site.name,
              })}
              value={site.workingDays ?? usual.workingDays}
              disabled={siteCalendar.isPending}
              onChange={(workingDays) => save({ workingDays })}
            />
            <TimeRange
              idBase={base}
              start={site.dayStart ?? usual.dayStart}
              end={site.dayEnd ?? usual.dayEnd}
              disabled={siteCalendar.isPending}
              onChange={save}
            />
          </div>
        )}
      </div>
    </SettingsRow>
  );
}

/** What each work center ends up with, and which rule gave it. */
export function WorkCenterHoursList({
  calendars,
}: {
  calendars: WorkingCalendars;
}) {
  const { t, i18n } = useTranslation();
  const sources = useHoursSourceLabels();
  const format = useScheduleFormat(calendars.workspace.timeZone);
  return (
    <SettingsSection
      title={t("scheduling:settings.centers.title")}
      description={t("scheduling:settings.centers.description")}
    >
      <SettingsGroup>
        {calendars.workCenters.length === 0 ? (
          <SettingsGroupMessage>
            {t("scheduling:settings.centers.none")}
          </SettingsGroupMessage>
        ) : (
          calendars.workCenters.map((center) => (
            <SettingsRow
              key={center.id}
              label={center.name}
              description={[center.site?.name, sources[center.hoursFrom]]
                .filter(Boolean)
                .join(" · ")}
            >
              <div className="text-sm sm:text-end">
                {center.hoursFrom !== "always_on" &&
                  center.hours.map((hours) => (
                    <p
                      key={`${hours.name}${hours.start}${hours.end}${hours.days.join()}`}
                      className="text-xs tabular-nums"
                    >
                      {[
                        hours.name,
                        format.weekdays(hours.days),
                        shiftSpanText(hours.start, hours.end),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ))}
                <p className="text-muted-foreground text-xs tabular-nums">
                  {t("scheduling:settings.centers.week", {
                    hours: asHours(center.weekMinutes, i18n.resolvedLanguage),
                  })}
                </p>
              </div>
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}
