import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOpenJournalDay } from "@/hooks/mutations/page/use-open-journal-day";
import { formatCalendarDayLong } from "@/lib/pages/date-chip";
import { todayJournalDay } from "@/lib/pages/journal";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";

/**
 * Opens a day's journal entry in the project (creating it when there is
 * none), then shows it. `openToday` is "Today's journal".
 */
export function useJournalNavigation(workspaceId: string, projectId: string) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const openDay = useOpenJournalDay();
  const locale = i18n?.resolvedLanguage ?? i18n?.language;

  const open = (date: string) => {
    if (openDay.isPending || !projectId) return;
    openDay.mutate(
      { projectId, date, title: formatCalendarDayLong(date, locale) },
      {
        onSuccess: ({ page }) =>
          navigate({
            to: "/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId",
            params: { workspaceId, projectId, pageId: page.id },
          }),
        onError: (error) =>
          toast.error(pageErrorMessage(error) ?? t("pages:journal.openError")),
      },
    );
  };

  /** Shows the project's Journal tab on `date` (no entry is created). */
  const showDay = (date: string) =>
    navigate({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/pages",
      params: { workspaceId, projectId },
      search: { tab: "journal", date },
    });

  return {
    open,
    openToday: () => open(todayJournalDay()),
    showDay,
    isOpening: openDay.isPending,
    openingDate: openDay.isPending ? openDay.variables?.date : undefined,
  };
}
