import { calendarDay } from "@margaya/editor-schema";
import { calendarDayToDate, toCalendarDay } from "./date-chip";

// Daily journals: one entry per person, day and project. An entry is a page
// whose `journalDate` is the owner's calendar day (YYYY-MM-DD, no time zone).

export type JournalPage = {
  id: string;
  ownerId: string | null;
  journalDate?: string | null;
  archivedAt?: string | Date | null;
};

/** Today as the reader's local calendar day. */
export function todayJournalDay(now: Date = new Date()): string {
  return toCalendarDay(now);
}

/** `day` moved by `days` (negative for earlier), or null when invalid. */
export function shiftJournalDay(day: string, days: number): string | null {
  const date = calendarDayToDate(day);
  if (!date) return null;
  date.setDate(date.getDate() + days);
  return toCalendarDay(date);
}

/** A valid `YYYY-MM-DD` day, or undefined (for search params). */
export function parseJournalDay(value: unknown): string | undefined {
  return calendarDay(value) || undefined;
}

/** Whether the page is `userId`'s journal entry. */
export function isOwnJournalEntry(
  page: JournalPage,
  userId: string | undefined,
): boolean {
  return Boolean(page.journalDate && userId && page.ownerId === userId);
}

/**
 * `userId`'s journal entries by day. When an older install or a move left
 * two entries on one day, the first one listed wins.
 */
export function journalEntriesByDay<T extends JournalPage>(
  pages: readonly T[],
  userId: string | undefined,
): Map<string, T> {
  const byDay = new Map<string, T>();
  for (const page of pages) {
    if (!isOwnJournalEntry(page, userId) || !page.journalDate) continue;
    if (!byDay.has(page.journalDate)) byDay.set(page.journalDate, page);
  }
  return byDay;
}

/**
 * The pages without top-level journal entries and their sub-pages, for the
 * page tree (the Journal tab lists entries). An entry someone moved under
 * another page stays where they put it.
 */
export function withoutJournalBranches<
  T extends {
    id: string;
    parentId: string | null;
    journalDate?: string | null;
  },
>(pages: readonly T[]): T[] {
  const hidden = new Set(
    pages
      .filter((page) => page.journalDate && page.parentId === null)
      .map((page) => page.id),
  );
  if (hidden.size === 0) return [...pages];
  const parentOf = new Map(pages.map((page) => [page.id, page.parentId]));
  const isHidden = (id: string) => {
    const seen = new Set<string>();
    let current: string | null | undefined = id;
    while (current && !seen.has(current)) {
      if (hidden.has(current)) return true;
      seen.add(current);
      current = parentOf.get(current);
    }
    return false;
  };
  return pages.filter((page) => !isHidden(page.id));
}
