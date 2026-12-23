import {
  ChartColumn,
  ChartGantt,
  Columns3,
  type LucideIcon,
  Settings2,
  UsersRound,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const SCHEDULING_TABS = [
  "timeline",
  "board",
  "staffing",
  "capacity",
  "settings",
] as const;
export type SchedulingTab = (typeof SCHEDULING_TABS)[number];

export function isSchedulingTab(value: unknown): value is SchedulingTab {
  return (
    typeof value === "string" &&
    (SCHEDULING_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<SchedulingTab, LucideIcon> = {
  timeline: ChartGantt,
  board: Columns3,
  staffing: UsersRound,
  capacity: ChartColumn,
  settings: Settings2,
};

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function useSchedulingSections() {
  const { t } = useTranslation();
  const { canReadSchedule, canManageCalendars, isCheckingPermissions } =
    useWorkspacePermission();
  const onDevice = useSharedDeviceMode();

  const allowed: Record<SchedulingTab, boolean> = {
    timeline: canReadSchedule(),
    board: canReadSchedule(),
    staffing: canReadSchedule(),
    capacity: canReadSchedule(),
    settings: canManageCalendars(),
  };
  const labels: Record<SchedulingTab, string> = {
    timeline: t("scheduling:tabs.timeline"),
    board: t("scheduling:tabs.board"),
    staffing: t("scheduling:tabs.staffing"),
    capacity: t("scheduling:tabs.capacity"),
    settings: t("scheduling:tabs.settings"),
  };
  // A shared device has none of them; the API refuses the rest there.
  const sections = SCHEDULING_TABS.filter(
    (key) => allowed[key] && !onDevice,
  ).map((key) => ({ key, label: labels[key], icon: TAB_ICONS[key] }));
  return { sections, isLoading: isCheckingPermissions };
}
