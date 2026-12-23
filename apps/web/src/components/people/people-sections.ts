import {
  CalendarCheck,
  CalendarOff,
  Clock,
  GraduationCap,
  HardHat,
  Lightbulb,
  type LucideIcon,
  Settings2,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const PEOPLE_TABS = [
  "people",
  "skills",
  "absences",
  "attendance",
  "weeks",
  "contractors",
  "suggestions",
  "settings",
] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number];

export function isPeopleTab(value: unknown): value is PeopleTab {
  return (
    typeof value === "string" &&
    (PEOPLE_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<PeopleTab, LucideIcon> = {
  people: Users,
  skills: GraduationCap,
  absences: CalendarOff,
  attendance: Clock,
  weeks: CalendarCheck,
  contractors: HardHat,
  suggestions: Lightbulb,
  settings: Settings2,
};

/** Pages outside the tab row that the panel links to. */
export const PEOPLE_PAGE_ROUTES = {
  clock: "/dashboard/workspace/$workspaceId/people/clock",
} as const;
export type PeopleExtraPage = keyof typeof PEOPLE_PAGE_ROUTES;

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function usePeopleSections() {
  const { t } = useTranslation();
  const {
    canReadPeople,
    canReadSkills,
    canReadSuggestions,
    canUpdatePeople,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();

  const allowed: Record<PeopleTab, boolean> = {
    people: canReadPeople(),
    skills: canReadSkills(),
    absences: canReadPeople(),
    attendance: canReadPeople(),
    weeks: canReadPeople(),
    contractors: canReadPeople(),
    suggestions: canReadSuggestions(),
    settings: canUpdatePeople(),
  };
  const labels: Record<PeopleTab, string> = {
    people: t("people:tabs.people"),
    skills: t("people:tabs.skills"),
    absences: t("people:tabs.absences"),
    attendance: t("people:tabs.attendance"),
    weeks: t("people:tabs.weeks"),
    contractors: t("people:tabs.contractors"),
    suggestions: t("people:tabs.suggestions"),
    settings: t("people:tabs.settings"),
  };
  // A shared device has the floor pages only; the API refuses the rest there.
  const sections = PEOPLE_TABS.filter((key) => allowed[key] && !onDevice).map(
    (key) => ({ key, label: labels[key], icon: TAB_ICONS[key] }),
  );
  const pages: { key: PeopleExtraPage; label: string; icon: LucideIcon }[] =
    canReadPeople()
      ? [{ key: "clock", label: t("people:pages.clock"), icon: Clock }]
      : [];
  return { sections, pages, isLoading: isCheckingPermissions };
}
