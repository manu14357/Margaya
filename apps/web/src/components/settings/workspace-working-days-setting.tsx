import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import useUpdateWorkspaceSettings from "@/hooks/mutations/workspace/use-update-workspace-settings";
import useWorkspaceSettings from "@/hooks/queries/workspace/use-workspace-settings";
import { cn } from "@/lib/cn";
import { formatCalendarDate, weekdayNames } from "@/lib/recurrence";
import { toast } from "@/lib/toast";

/**
 * The workspace's working days and holidays: the days a repeating task
 * moves past when its rule skips non-working days. Each change saves at once.
 */
export default function WorkspaceWorkingDaysSetting({
  workspaceId,
  canEdit,
}: {
  workspaceId: string;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { data, isError } = useWorkspaceSettings(workspaceId);
  const { mutateAsync, isPending } = useUpdateWorkspaceSettings();
  const [newHoliday, setNewHoliday] = useState("");
  const workingDays = data?.workingDays ?? [];
  const holidays = data?.holidays ?? [];
  const disabled = !canEdit || isPending || !data;
  const days = weekdayNames(i18n.language);
  const longDays = weekdayNames(i18n.language, "long");

  const save = async (change: {
    workingDays?: number[];
    holidays?: string[];
  }) => {
    try {
      await mutateAsync({ workspaceId, ...change });
      toast.success(t("settings:workingDays.toastUpdated"));
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("settings:workingDays.toastError"),
      );
      return false;
    }
  };

  const toggleDay = (day: number) => {
    const works = workingDays.includes(day);
    // A week keeps at least one working day.
    if (works && workingDays.length === 1) return;
    void save({
      workingDays: works
        ? workingDays.filter((value) => value !== day)
        : [...workingDays, day].sort((a, b) => a - b),
    });
  };

  const addHoliday = async () => {
    if (!newHoliday || holidays.includes(newHoliday)) {
      setNewHoliday("");
      return;
    }
    if (await save({ holidays: [...holidays, newHoliday].sort() })) {
      setNewHoliday("");
    }
  };

  return (
    <>
      <SettingsRow
        label={t("settings:workingDays.label")}
        description={
          isError
            ? t("settings:workingDays.loadError")
            : t("settings:workingDays.hint")
        }
      >
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would break the settings row's grid. */}
        <div
          role="group"
          aria-label={t("settings:workingDays.label")}
          className="flex flex-wrap gap-1"
        >
          {days.map((name, day) => {
            const pressed = workingDays.includes(day);
            return (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: weekdays are fixed.
                key={day}
                type="button"
                aria-pressed={pressed}
                aria-label={longDays[day]}
                disabled={disabled}
                onClick={() => toggleDay(day)}
                className={cn(
                  "h-8 min-w-10 rounded-md border px-1.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                  pressed
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-background text-foreground hover:bg-accent",
                )}
              >
                {name}
              </button>
            );
          })}
        </div>
      </SettingsRow>
      <SettingsRow
        stacked
        label={t("settings:workingDays.holidaysLabel")}
        htmlFor="workspace-holiday-date"
        description={t("settings:workingDays.holidaysHint")}
      >
        <div className="flex flex-col gap-2">
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="workspace-holiday-date"
                type="date"
                aria-label={t("settings:workingDays.holidayDate")}
                value={newHoliday}
                disabled={disabled}
                onChange={(event) => setNewHoliday(event.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24 disabled:opacity-60"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || !newHoliday}
                onClick={() => void addHoliday()}
              >
                {t("settings:workingDays.addHoliday")}
              </Button>
            </div>
          )}
          {holidays.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              {data ? t("settings:workingDays.noHolidays") : null}
            </p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {holidays.map((holiday) => {
                const date = formatCalendarDate(holiday, i18n.language);
                return (
                  <li
                    key={holiday}
                    className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 ps-2 pe-0.5 text-xs"
                  >
                    {date}
                    {canEdit && (
                      <button
                        type="button"
                        aria-label={t("settings:workingDays.removeHoliday", {
                          date,
                        })}
                        disabled={disabled}
                        onClick={() =>
                          void save({
                            holidays: holidays.filter(
                              (value) => value !== holiday,
                            ),
                          })
                        }
                        className="rounded p-1 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SettingsRow>
    </>
  );
}
