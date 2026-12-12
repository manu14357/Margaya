import { CalendarX2, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Holiday, SiteCalendar } from "@/fetchers/scheduling/calendars";
import { useCalendarMutations } from "@/hooks/mutations/scheduling/use-calendar-mutations";
import { useHolidays } from "@/hooks/queries/scheduling/use-calendars";
import { useSaved } from "./calendar-parts";
import { useScheduleFormat } from "./schedule-words";

const keyOf = ({ day, site }: Holiday) => `${day}:${site?.id ?? ""}`;

/** Days off with their names, for everybody or for one site. */
export function CalendarHolidays({
  workspaceId,
  sites,
  timeZone,
}: {
  workspaceId: string;
  sites: readonly Pick<SiteCalendar, "id" | "name">[];
  timeZone: string;
}) {
  const { t } = useTranslation();
  const holidays = useHolidays(workspaceId);
  const { deleteHoliday } = useCalendarMutations(workspaceId);
  const saved = useSaved();
  const format = useScheduleFormat(timeZone);
  const [editing, setEditing] = useState<Holiday | "new" | null>(null);
  const [showPast, setShowPast] = useState(false);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(
    new Date(),
  );
  const all = holidays.data?.holidays ?? [];
  const past = all.filter(({ day }) => day < today);
  const shown = showPast ? all : all.filter(({ day }) => day >= today);
  const add = (
    <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
      <Plus aria-hidden />
      {t("scheduling:settings.holidays.add")}
    </Button>
  );
  return (
    <SettingsSection
      title={t("scheduling:settings.holidays.title")}
      description={t("scheduling:settings.holidays.description")}
      actions={all.length > 0 ? add : undefined}
    >
      {holidays.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : !holidays.data ? (
        <LoadError onRetry={() => void holidays.refetch()} />
      ) : all.length === 0 ? (
        <SettingsEmptyState
          icon={<CalendarX2 />}
          title={t("scheduling:settings.holidays.none")}
          action={add}
        />
      ) : (
        <>
          {shown.length > 0 && (
            <SettingsGroup>
              {shown.map((holiday) => {
                const date = format.weekday(holiday.day);
                const name =
                  holiday.name || t("scheduling:settings.holidays.unnamed");
                const label = `${name}, ${date}`;
                return (
                  <div
                    key={keyOf(holiday)}
                    className="flex min-h-12 items-center gap-x-3 px-4 py-2"
                    data-slot="holiday"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row sm:items-baseline">
                      <span className="w-40 shrink-0 text-muted-foreground text-xs tabular-nums">
                        {date}
                      </span>
                      <span className="min-w-0 break-words font-medium text-sm">
                        {name}
                      </span>
                    </div>
                    {holiday.site && (
                      <Badge variant="secondary" className="max-w-32 truncate">
                        {holiday.site.name}
                      </Badge>
                    )}
                    <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-3">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("scheduling:settings.holidays.rename", {
                          name: label,
                        })}
                        title={t("scheduling:settings.holidays.rename", {
                          name: label,
                        })}
                        onClick={() => setEditing(holiday)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("scheduling:settings.holidays.remove", {
                          name: label,
                        })}
                        title={t("scheduling:settings.holidays.remove", {
                          name: label,
                        })}
                        disabled={deleteHoliday.isPending}
                        onClick={() =>
                          deleteHoliday.mutate(
                            {
                              day: holiday.day,
                              siteId: holiday.site?.id ?? null,
                            },
                            saved,
                          )
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </SettingsGroup>
          )}
          {past.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="w-fit text-muted-foreground"
              aria-expanded={showPast}
              onClick={() => setShowPast(!showPast)}
            >
              {showPast
                ? t("scheduling:settings.holidays.hidePast")
                : t("scheduling:settings.holidays.showPast", {
                    count: past.length,
                  })}
            </Button>
          )}
        </>
      )}
      {editing && (
        <HolidayDialog
          workspaceId={workspaceId}
          sites={sites}
          holiday={editing === "new" ? null : editing}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsSection>
  );
}

function HolidayDialog({
  workspaceId,
  sites,
  holiday,
  today,
  onClose,
}: {
  workspaceId: string;
  sites: readonly Pick<SiteCalendar, "id" | "name">[];
  /** Null: a new one. */
  holiday: Holiday | null;
  today: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { putHoliday } = useCalendarMutations(workspaceId);
  const saved = useSaved();
  const [day, setDay] = useState(holiday?.day ?? today);
  const [name, setName] = useState(holiday?.name ?? "");
  const [siteId, setSiteId] = useState<string | null>(
    holiday?.site?.id ?? null,
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        holiday
          ? t("scheduling:settings.holidays.renameTitle")
          : t("scheduling:settings.holidays.add")
      }
      submitLabel={t("scheduling:settings.holidays.save")}
      submitDisabled={!day}
      pending={putHoliday.isPending}
      error={null}
      className="sm:max-w-md"
      onSubmit={() =>
        putHoliday.mutate(
          { day, name, siteId },
          {
            onSuccess: () => {
              saved.onSuccess();
              onClose();
            },
            onError: saved.onError,
          },
        )
      }
    >
      {!holiday && (
        <FormField
          id={`${base}-day`}
          label={t("scheduling:settings.holidays.day")}
        >
          <Input
            id={`${base}-day`}
            type="date"
            required
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </FormField>
      )}
      <FormField
        id={`${base}-name`}
        label={t("scheduling:settings.holidays.name")}
        hint={t("scheduling:settings.holidays.nameHint")}
      >
        <Input
          id={`${base}-name`}
          value={name}
          maxLength={120}
          placeholder={t("scheduling:settings.holidays.unnamed")}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      {!holiday && sites.length > 0 && (
        <FormField
          id={`${base}-site`}
          label={t("scheduling:settings.holidays.where")}
        >
          <OptionSelect
            id={`${base}-site`}
            value={siteId}
            noneLabel={t("scheduling:settings.holidays.everywhere")}
            options={sites.map((site) => ({
              value: site.id,
              label: site.name,
            }))}
            onChange={setSiteId}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
