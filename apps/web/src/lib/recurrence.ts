import { i18n } from "./i18n";

// Repeating tasks: the rule shape the API returns, plus the human summary
// ("Every 2 weeks on Mon, Wed") used by the picker, the property row and the
// activity feed. Weekday and month names come from Intl in the UI language.

export const RECURRENCE_FREQUENCIES = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];
export type RecurrenceTrigger = "completion" | "schedule";

/** Which of a month's weekdays: the 1st to 4th, or -1 for the last. */
export const RECURRENCE_MONTH_WEEKS = [1, 2, 3, 4, -1] as const;
export type RecurrenceMonthWeek = (typeof RECURRENCE_MONTH_WEEKS)[number];

export function isRecurrenceMonthWeek(
  value: unknown,
): value is RecurrenceMonthWeek {
  return RECURRENCE_MONTH_WEEKS.some((week) => week === value);
}

export type RecurrenceRuleLike = {
  frequency: RecurrenceFrequency | string;
  interval: number;
  weekdays?: number[] | null;
  monthDay?: number | null;
  /** With monthWeekday: the 1st to 4th (1 to 4) or last (-1) such weekday. */
  monthWeek?: number | null;
  monthWeekday?: number | null;
  /** The current instance's date (YYYY-MM-DD); yearly repeats use its month. */
  anchorDate?: string | null;
  endDate?: string | null;
  maxOccurrences?: number | null;
};

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function isRecurrenceFrequency(
  value: unknown,
): value is RecurrenceFrequency {
  return RECURRENCE_FREQUENCIES.some((frequency) => frequency === value);
}

function uiLanguage(language?: string): string {
  return language || i18n.resolvedLanguage || i18n.language || "en-US";
}

/** A calendar date ("YYYY-MM-DD") as a UTC-noon Date, safe for formatting. */
function calendarDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12),
  );
}

/** Short weekday names, Sunday first (2026-10-18 is a Sunday). */
export function weekdayNames(
  language?: string,
  style: "short" | "long" = "short",
): string[] {
  const format = new Intl.DateTimeFormat(uiLanguage(language), {
    weekday: style,
    timeZone: "UTC",
  });
  return Array.from({ length: 7 }, (_, day) =>
    format.format(new Date(Date.UTC(2026, 9, 18 + day, 12))),
  );
}

/** "Oct 21, 2026" in the UI language, for a calendar date. */
export function formatCalendarDate(value: string, language?: string): string {
  const date = calendarDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat(uiLanguage(language), {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

const WEEK_KEYS: Record<number, string> = {
  1: "first",
  2: "second",
  3: "third",
  4: "fourth",
  [-1]: "last",
};

// Where "2nd" and "last" agree with the weekday's grammatical gender: each
// weekday's gender, Sunday first (m, f or n). Other languages use one form.
const WEEKDAY_GENDERS: Record<string, string> = {
  "el-GR": "ffffffn",
  "it-IT": "fmmmmmm",
  "mk-MK": "fmmfmmf",
  "pl-PL": "fmmfmmf",
  "pt-BR": "mfffffm",
  "ru-RU": "nmmfmff",
  "uk-UA": "fmmfmff",
};
const GENDER_KEYS: Record<string, string> = {
  f: "feminine",
  m: "masculine",
  n: "neuter",
};

/** "2nd Tuesday" or "last Friday" in the UI language. */
export function nthWeekdayLabel(
  week: number,
  weekday: number,
  t: Translate,
  language?: string,
): string {
  const locale = uiLanguage(language);
  const gender = GENDER_KEYS[WEEKDAY_GENDERS[locale]?.[weekday] ?? "m"];
  return t(`tasks:recurrence.nth.${WEEK_KEYS[week] ?? "first"}.${gender}`, {
    weekday: weekdayNames(locale, "long")[weekday] ?? "",
  });
}

/**
 * A month's name as it reads after a day ("of October"); languages that
 * write the month as a number there get its standalone name.
 */
function monthName(month: number, language: string): string {
  const date = new Date(Date.UTC(2000, month, 15, 12));
  const inDate = new Intl.DateTimeFormat(language, {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  })
    .formatToParts(date)
    .find((part) => part.type === "month")?.value;
  if (inDate && !/^\d+$/.test(inDate)) return inDate;
  return new Intl.DateTimeFormat(language, {
    month: "long",
    timeZone: "UTC",
  }).format(date);
}

function list(items: string[], language: string): string {
  try {
    return new Intl.ListFormat(language, {
      style: "narrow",
      type: "conjunction",
    }).format(items);
  } catch {
    return items.join(", ");
  }
}

/** The pattern part: "Every day", "Every 2 weeks on Mon, Wed", … */
function patternSummary(
  rule: RecurrenceRuleLike,
  t: Translate,
  language: string,
): string {
  const count = Math.max(1, rule.interval || 1);
  const anchor = rule.anchorDate ? calendarDate(rule.anchorDate) : null;
  const nth =
    rule.monthWeek != null && rule.monthWeekday != null
      ? nthWeekdayLabel(rule.monthWeek, rule.monthWeekday, t, language)
      : null;
  switch (rule.frequency) {
    case "weekly": {
      const names = weekdayNames(language);
      const chosen =
        rule.weekdays && rule.weekdays.length > 0
          ? rule.weekdays
          : anchor
            ? [anchor.getUTCDay()]
            : [];
      // A template's weekly rule without days repeats on the weekday the
      // project is created, which a preview can't name yet.
      if (chosen.length === 0) {
        return t("tasks:recurrence.summary.weeklyAnyDay", { count });
      }
      const days = list(
        [...chosen].sort((a, b) => a - b).map((day) => names[day] ?? ""),
        language,
      );
      return t("tasks:recurrence.summary.weekly", { count, days });
    }
    case "monthly": {
      if (nth) {
        return t("tasks:recurrence.summary.monthlyNth", { count, day: nth });
      }
      const day = rule.monthDay ?? anchor?.getUTCDate() ?? 1;
      return t("tasks:recurrence.summary.monthly", { count, day });
    }
    case "yearly": {
      const month = anchor ? anchor.getUTCMonth() : 0;
      if (nth) {
        return t("tasks:recurrence.summary.yearlyNth", {
          count,
          day: nth,
          month: monthName(month, language),
        });
      }
      const day = rule.monthDay ?? anchor?.getUTCDate() ?? 1;
      const date = new Intl.DateTimeFormat(language, {
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      }).format(new Date(Date.UTC(2000, month, day, 12)));
      return t("tasks:recurrence.summary.yearly", { count, date });
    }
    default:
      return t("tasks:recurrence.summary.daily", { count });
  }
}

/** The whole rule in one line, with its end when it has one. */
export function recurrenceSummary(
  rule: RecurrenceRuleLike,
  t: Translate,
  language?: string,
): string {
  const summary = patternSummary(rule, t, uiLanguage(language));
  if (rule.endDate) {
    return t("tasks:recurrence.summary.until", {
      summary,
      date: formatCalendarDate(rule.endDate, language),
    });
  }
  if (rule.maxOccurrences) {
    return t("tasks:recurrence.summary.times", {
      summary,
      count: rule.maxOccurrences,
    });
  }
  return summary;
}
