import { Link } from "@tanstack/react-router";
import { Clock, Download, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListToolbar,
  MoreActions,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import {
  useAttendanceNow,
  useClock,
} from "@/hooks/queries/people/use-attendance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { mondayIn } from "@/lib/hours";
import type { ModuleTabProps } from "@/lib/module-search";
import { AttendanceDays } from "./attendance-days";
import { ExportHoursDialog, HoursDialog } from "./attendance-dialogs";
import { AttendanceNowView } from "./attendance-now";
import { AttendanceWeekView } from "./attendance-week";
import { DepartmentFilter, WeekNav } from "./hours-ui";

const VIEWS = ["now", "days", "week", "review"] as const;
type View = (typeof VIEWS)[number];

/** Who is in, who was when, and the hours of the week. */
export function AttendanceTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { canReadAttendance } = useWorkspacePermission();
  const clock = useClock(workspaceId);
  // Also whom one may see: everyone, one's team, or oneself.
  const now = useAttendanceNow(workspaceId);
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const people = now.data?.people ?? [];
  const others = canReadAttendance() || people.length > 1;
  const views = VIEWS.filter((view) => others || view === "days");
  const view: View =
    views.find((known) => known === search.view) ?? (others ? "now" : "days");
  const weekStart = mondayIn(search.from);
  const labels: Record<View, string> = {
    now: t("people:attendance.views.now"),
    days: t("people:attendance.views.days"),
    week: t("people:attendance.views.week"),
    review: t("people:attendance.views.review"),
  };
  const filters = {
    ...(search.userId ? { userId: search.userId } : {}),
    ...(search.departmentId ? { departmentId: search.departmentId } : {}),
  };

  if (clock.data && !clock.data.enabled) {
    return (
      <EmptyState
        icon={<Clock aria-hidden />}
        title={t("people:clock.off.title")}
        description={t("people:clock.off.description")}
      />
    );
  }

  return (
    <>
      <PageActions>
        <HeaderAction
          icon={Clock}
          label={t("people:pages.clock")}
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/people/clock"
              params={{ workspaceId }}
            />
          }
        />
        <MoreActions
          actions={[
            {
              id: "add",
              label: t("people:attendance.actions.add"),
              icon: Plus,
              onSelect: () => setAdding(true),
            },
            {
              id: "export",
              label: t("people:attendance.actions.export"),
              icon: Download,
              onSelect: () => setExporting(true),
            },
          ]}
        />
      </PageActions>
      <ListToolbar
        trailing={
          (view === "days" || view === "week") && (
            <WeekNav
              weekStart={weekStart}
              onChange={(from) => onSearchChange({ from })}
            />
          )
        }
      >
        {views.length > 1 && (
          <ToggleGroup
            size="sm"
            variant="outline"
            aria-label={t("people:attendance.views.label")}
            value={[view]}
            onValueChange={([next]) => {
              if (next) onSearchChange({ view: String(next) });
            }}
          >
            {views.map((option) => (
              <Toggle key={option} value={option} className="px-2 text-xs">
                {labels[option]}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
        {others && (
          <DepartmentFilter
            workspaceId={workspaceId}
            value={search.departmentId}
            onChange={(departmentId) => onSearchChange({ departmentId })}
          />
        )}
        {others && (view === "days" || view === "review") && (
          <OptionSelect
            label={t("people:hours.person")}
            value={search.userId ?? null}
            onChange={(userId) => onSearchChange({ userId: userId ?? "" })}
            noneLabel={t("people:hours.everyone")}
            options={people.map(({ person }) => ({
              value: person.id,
              label: person.name,
            }))}
            className={FILTER_SELECT}
            size="sm"
          />
        )}
      </ListToolbar>
      {view === "now" ? (
        <AttendanceNowView
          workspaceId={workspaceId}
          departmentId={search.departmentId}
        />
      ) : view === "week" ? (
        <AttendanceWeekView
          workspaceId={workspaceId}
          weekStart={weekStart}
          departmentId={search.departmentId}
          onOpen={(userId) => onSearchChange({ view: "days", userId })}
        />
      ) : (
        <AttendanceDays
          workspaceId={workspaceId}
          userId={user?.id}
          weekStart={weekStart}
          review={view === "review"}
          filters={filters}
        />
      )}
      <HoursDialog
        workspaceId={workspaceId}
        userId={user?.id}
        target={adding ? "new" : null}
        onClose={() => setAdding(false)}
      />
      <ExportHoursDialog
        workspaceId={workspaceId}
        open={exporting}
        weekStart={weekStart}
        filters={filters}
        onClose={() => setExporting(false)}
      />
    </>
  );
}
