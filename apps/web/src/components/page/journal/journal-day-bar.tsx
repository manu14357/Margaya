import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import { formatCalendarDayLong } from "@/lib/pages/date-chip";
import {
  journalEntriesByDay,
  shiftJournalDay,
  todayJournalDay,
} from "@/lib/pages/journal";
import { useJournalNavigation } from "./use-journal-navigation";

type JournalDayBarProps = {
  workspaceId: string;
  projectId: string;
  userId: string | undefined;
  day: string;
};

/**
 * Above a journal entry: the day, the previous and next day (their entry,
 * or the Journal tab on that day when there is none) and the calendar.
 */
export default function JournalDayBar({
  workspaceId,
  projectId,
  userId,
  day,
}: JournalDayBarProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const { data: pages } = useGetPages(projectId);
  const journal = useJournalNavigation(workspaceId, projectId);
  const byDay = useMemo(
    () => journalEntriesByDay(pages ?? [], userId),
    [pages, userId],
  );
  const today = todayJournalDay();

  const go = (days: number) => {
    const next = shiftJournalDay(day, days);
    if (!next) return;
    // An existing entry, or today's (created on demand); other empty days
    // open the calendar instead of making empty pages.
    if (byDay.has(next) || next === today) journal.open(next);
    else journal.showDay(next);
  };

  return (
    <div
      className="mb-1 flex items-center gap-1 text-muted-foreground text-xs print:hidden"
      data-slot="journal-day-bar"
    >
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("pages:journal.previousDay")}
        title={t("pages:journal.previousDay")}
        disabled={journal.isOpening}
        onClick={() => go(-1)}
      >
        <ChevronLeft className="size-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("pages:journal.nextDay")}
        title={t("pages:journal.nextDay")}
        disabled={journal.isOpening}
        onClick={() => go(1)}
      >
        <ChevronRight className="size-3.5" />
      </Button>
      <span className="ms-1 truncate">
        {t("pages:journal.entryFor", {
          date: formatCalendarDayLong(day, locale),
        })}
      </span>
      <Button
        variant="ghost"
        size="xs"
        className="ms-1 gap-1 text-muted-foreground"
        onClick={() => journal.showDay(day)}
      >
        <CalendarDays className="size-3.5" />
        {t("pages:journal.calendar")}
      </Button>
    </div>
  );
}
