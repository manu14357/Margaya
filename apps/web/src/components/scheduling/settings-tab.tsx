import { useId } from "react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useCalendarMutations } from "@/hooks/mutations/scheduling/use-calendar-mutations";
import {
  useCalendars,
  useScheduleSettings,
} from "@/hooks/queries/scheduling/use-calendars";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { CalendarHolidays } from "./calendar-holidays";
import {
  SiteHours,
  WorkCenterHoursList,
  WorkspaceHours,
} from "./calendar-hours";
import { useSaved } from "./calendar-parts";

/** When people and machines work, the days off, and what a plan respects. */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const calendars = useCalendars(workspaceId);
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      <PlanRules workspaceId={workspaceId} />
      {calendars.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("scheduling:settings.loading")}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      ) : !calendars.data ? (
        <LoadError onRetry={() => void calendars.refetch()} />
      ) : (
        <>
          <WorkspaceHours
            workspaceId={workspaceId}
            calendars={calendars.data}
          />
          <SiteHours workspaceId={workspaceId} calendars={calendars.data} />
          <CalendarHolidays
            workspaceId={workspaceId}
            sites={calendars.data.sites}
            timeZone={calendars.data.workspace.timeZone}
          />
          <WorkCenterHoursList calendars={calendars.data} />
        </>
      )}
    </div>
  );
}

/** What the plan has to respect. Admins change it; planners see it. */
function PlanRules({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const base = useId();
  const rules = useScheduleSettings(workspaceId);
  const { settings: saving } = useCalendarMutations(workspaceId);
  const saved = useSaved();
  const mayChange = useWorkspacePermission().canManageWorkspace();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const switches = [
    {
      key: "autoPlan",
      label: t("scheduling:settings.plan.auto"),
      description: t("scheduling:settings.plan.autoHint"),
    },
    {
      key: "staffingRequired",
      label: t("scheduling:settings.plan.staffing"),
      description: t("scheduling:settings.plan.staffingHint"),
    },
    // Skills are kept in People, stock in Inventory.
    ...(isEnabled("people")
      ? [
          {
            key: "skillsRequired",
            label: t("scheduling:settings.plan.skills"),
            description: t("scheduling:settings.plan.skillsHint"),
          } as const,
        ]
      : []),
    ...(isEnabled("inventory")
      ? [
          {
            key: "waitForMaterial",
            label: t("scheduling:settings.plan.material"),
            description: t("scheduling:settings.plan.materialHint"),
          } as const,
        ]
      : []),
  ] as const;
  return (
    <SettingsSection
      title={t("scheduling:settings.plan.title")}
      description={
        mayChange
          ? t("scheduling:settings.plan.description")
          : t("scheduling:settings.plan.readOnly")
      }
    >
      {rules.isPending ? (
        <Skeleton className="h-40 w-full rounded-lg" />
      ) : !rules.data ? (
        <LoadError onRetry={() => void rules.refetch()} />
      ) : (
        <SettingsGroup>
          {switches.map((one) => (
            <SettingsRow
              key={one.key}
              label={one.label}
              htmlFor={`${base}-${one.key}`}
              description={one.description}
            >
              <Switch
                id={`${base}-${one.key}`}
                checked={rules.data[one.key]}
                disabled={!mayChange || saving.isPending}
                onCheckedChange={(next) =>
                  saving.mutate({ [one.key]: next === true }, saved)
                }
              />
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
