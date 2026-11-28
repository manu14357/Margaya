import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronLeft, ChevronRight, PenLine } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { usePageTags } from "@/hooks/queries/page/use-page-tags";
import {
  calendarDayToDate,
  formatCalendarDay,
  formatCalendarDayLong,
  toCalendarDay,
} from "@/lib/pages/date-chip";
import {
  journalEntriesByDay,
  shiftJournalDay,
  todayJournalDay,
} from "@/lib/pages/journal";
import type { PageSummary } from "@/types/page";
import PageLogo from "../page-logo";
import PageTagChip, { resolvePageTags } from "../page-tags/page-tag-chip";
import { useJournalNavigation } from "./use-journal-navigation";

type JournalViewProps = {
  workspaceId: string;
  projectId: string;
  userId: string | undefined;
  pages: readonly PageSummary[];
  /** The selected day (YYYY-MM-DD); today when omitted. */
  day?: string;
  onDayChange: (day: string) => void;
  canCreate: boolean;
};

const RECENT_LIMIT = 30;

/**
 * The project's Journal tab: the reader's own daily entries. A calendar
 * marks the days that have one; the selected day opens its entry or starts
 * it, and the latest entries are listed below.
 */
export default function JournalView({
  workspaceId,
  projectId,
  userId,
  pages,
  day: dayProp,
  onDayChange,
  canCreate,
}: JournalViewProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const today = todayJournalDay();
  const day = dayProp ?? today;
  const selected = calendarDayToDate(day) ?? undefined;
  // The shown month follows the selected day, and the arrows browse freely.
  const [month, setMonth] = useState<Date | undefined>(selected);
  useEffect(() => {
    const next = calendarDayToDate(day);
    if (next) setMonth(next);
  }, [day]);
  const { data: tags } = usePageTags(workspaceId);
  const journal = useJournalNavigation(workspaceId, projectId);

  const byDay = useMemo(
    () =>
      journalEntriesByDay(
        pages.filter((page) => !page.archivedAt),
        userId,
      ),
    [pages, userId],
  );
  const entryDates = useMemo(
    () =>
      [...byDay.keys()]
        .map((value) => calendarDayToDate(value))
        .filter((date): date is Date => date !== null),
    [byDay],
  );
  const recent = useMemo(
    () =>
      [...byDay.entries()]
        .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
        .slice(0, RECENT_LIMIT),
    [byDay],
  );
  const entry = byDay.get(day);
  const untitled = t("pages:list.untitled");
  const step = (days: number) => {
    const next = shiftJournalDay(day, days);
    if (next) onDayChange(next);
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:flex-row md:items-start md:p-6">
      <div className="shrink-0 self-center rounded-lg border p-2 md:self-start">
        <Calendar
          mode="single"
          selected={selected}
          month={month}
          onMonthChange={setMonth}
          onSelect={(date) => date && onDayChange(toCalendarDay(date))}
          modifiers={{ hasEntry: entryDates }}
          modifiersClassNames={{ hasEntry: "margaya-journal-has-entry" }}
          labels={{
            labelDayButton: (date, modifiers) => {
              const label = formatCalendarDayLong(toCalendarDay(date), locale);
              return modifiers.hasEntry
                ? t("pages:journal.dayWithEntry", { date: label })
                : label;
            },
          }}
          className="[&_.margaya-journal-has-entry_button]:font-semibold [&_.margaya-journal-has-entry_button]:underline [&_.margaya-journal-has-entry_button]:decoration-2 [&_.margaya-journal-has-entry_button]:underline-offset-4"
        />
        <div className="flex justify-center border-t pt-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={day === today}
            onClick={() => onDayChange(today)}
          >
            {t("pages:journal.goToToday")}
          </Button>
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-6">
        <section aria-labelledby="journal-day-heading" className="space-y-3">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("pages:journal.previousDay")}
              title={t("pages:journal.previousDay")}
              onClick={() => step(-1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("pages:journal.nextDay")}
              title={t("pages:journal.nextDay")}
              onClick={() => step(1)}
            >
              <ChevronRight className="size-4" />
            </Button>
            <h2
              id="journal-day-heading"
              className="ms-1 truncate font-semibold text-base"
            >
              {formatCalendarDayLong(day, locale)}
            </h2>
            {day === today && (
              <span className="ms-2 shrink-0 rounded-full border px-2 py-0.5 text-muted-foreground text-xs">
                {t("pages:journal.today")}
              </span>
            )}
          </div>

          {entry ? (
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId"
              params={{ workspaceId, projectId, pageId: entry.id }}
              className="flex items-center gap-3 rounded-lg border p-4 outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PageLogo
                logoKind={entry.logoKind}
                logoValue={entry.logoValue}
                className="size-5"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-sm">
                  {entry.title.trim() || untitled}
                </span>
                <span className="mt-1 flex flex-wrap gap-1">
                  {resolvePageTags(entry.tagIds, tags).map((tag) => (
                    <PageTagChip key={tag.id} tag={tag} size="sm" />
                  ))}
                </span>
              </span>
              <span className="shrink-0 text-muted-foreground text-xs">
                {t("pages:journal.openEntry")}
              </span>
            </Link>
          ) : (
            <Empty className="rounded-lg border border-dashed py-10">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BookOpen />
                </EmptyMedia>
                <EmptyTitle>{t("pages:journal.noEntry")}</EmptyTitle>
                <EmptyDescription>
                  {canCreate
                    ? t("pages:journal.noEntryDescription")
                    : t("pages:journal.noEntryReadOnly")}
                </EmptyDescription>
              </EmptyHeader>
              {canCreate && (
                <EmptyContent>
                  <Button
                    size="sm"
                    loading={journal.isOpening}
                    onClick={() => journal.open(day)}
                  >
                    <PenLine className="size-3.5" />
                    {day === today
                      ? t("pages:journal.startToday")
                      : t("pages:journal.startDay")}
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          )}
        </section>

        <section aria-labelledby="journal-recent-heading">
          <h3
            id="journal-recent-heading"
            className="mb-2 font-semibold text-[11px] text-muted-foreground uppercase tracking-wide"
          >
            {t("pages:journal.recent")}
          </h3>
          {recent.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("pages:journal.emptyRecent")}
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {recent.map(([date, page]) => (
                <li key={page.id}>
                  <Link
                    to="/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId"
                    params={{ workspaceId, projectId, pageId: page.id }}
                    className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <time
                      dateTime={date}
                      className="w-28 shrink-0 text-muted-foreground text-xs tabular-nums"
                    >
                      {formatCalendarDay(date, locale)}
                    </time>
                    <span className="min-w-0 flex-1 truncate">
                      {page.title.trim() || untitled}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
