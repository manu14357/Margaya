import { type AppLocale, isSupportedLocale } from "@i18n/resources";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "@/lib/i18n";
import {
  CAPTURE_PRIORITIES,
  type CapturePriority,
  type CaptureVocabulary,
} from "./capture-parser";
import { CAPTURE_WORDS } from "./capture-words";

// The quick add's words for the UI language: names from Intl, the app's own
// priority names, and the small word table. Built once per language.

const UTC = { timeZone: "UTC" } as const;

/** Names without a trailing dot ("oct."), numbers and empty strings dropped. */
function clean(names: Iterable<string | undefined>): string[] {
  const kept = new Set<string>();
  for (const name of names) {
    const value = (name ?? "").replace(/\.$/, "").trim();
    if (value && !/^\d+$/.test(value)) kept.add(value);
  }
  return [...kept];
}

/** Long weekday names, Sunday first (2026-10-18 is a Sunday). */
function weekdayNames(locale: string): string[][] {
  const format = new Intl.DateTimeFormat(locale, { weekday: "long", ...UTC });
  return Array.from({ length: 7 }, (_, day) =>
    clean([format.format(new Date(Date.UTC(2026, 9, 18 + day, 12)))]),
  );
}

/**
 * Month names as written alone and inside a date ("октябрь", "октября"),
 * long and short. A short name of one or two letters is too easy to mistake.
 */
function monthNames(locale: string): string[][] {
  const styles = ["long", "short"] as const;
  return Array.from({ length: 12 }, (_, month) => {
    const date = new Date(Date.UTC(2026, month, 15, 12));
    const names: Array<string | undefined> = [];
    for (const style of styles) {
      const alone = new Intl.DateTimeFormat(locale, { month: style, ...UTC });
      const dated = new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: style,
        ...UTC,
      });
      const found = [
        alone.format(date),
        dated.formatToParts(date).find((part) => part.type === "month")?.value,
      ];
      names.push(
        ...found.filter(
          (name) =>
            style === "long" || (name ?? "").replace(/\.$/, "").length > 2,
        ),
      );
    }
    return clean(names);
  });
}

function dateOrder(locale: string): CaptureVocabulary["dateOrder"] {
  const order = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  })
    .formatToParts(new Date(Date.UTC(2026, 9, 18, 12)))
    .map((part) => part.type)
    .filter((type) => type === "day" || type === "month" || type === "year");
  if (order[0] === "year") return "ymd";
  return order[0] === "month" ? "mdy" : "dmy";
}

export type PriorityNames = Partial<Record<CapturePriority, string>>;

/**
 * The words of one shipped language, or undefined for English (the parser's
 * own). `priorityNames` are the app's translated priority names.
 */
export function buildCaptureVocabulary(
  locale: string,
  priorityNames: PriorityNames = {},
): CaptureVocabulary | undefined {
  if (!isSupportedLocale(locale) || locale === "en-US") return undefined;
  const words = CAPTURE_WORDS[locale as Exclude<AppLocale, "en-US">];
  const shy = new Set(
    (words.shyWeekdays ?? []).flat().map((name) => name.toLowerCase()),
  );
  const weekdays = weekdayNames(locale).map((names, day) => [
    ...names.filter((name) => !shy.has(name.toLowerCase())),
    ...(words.weekdays?.[day] ?? []),
  ]);
  const priorities: Partial<Record<CapturePriority, string[]>> = {};
  for (const priority of CAPTURE_PRIORITIES) {
    const name = priorityNames[priority];
    if (name) priorities[priority] = [name];
  }
  return {
    ...words,
    weekdays,
    months: monthNames(locale),
    dateOrder: dateOrder(locale),
    priorities,
  };
}

const PRIORITY_KEYS = {
  urgent: "tasks:priority.urgent",
  high: "tasks:priority.high",
  medium: "tasks:priority.medium",
  low: "tasks:priority.low",
} as const;

/** The quick add's words in the UI language; undefined means English only. */
export function useCaptureVocabulary(): CaptureVocabulary | undefined {
  // `t` changes with the language, which re-reads the words.
  const { t } = useTranslation();
  const language = i18n.resolvedLanguage || i18n.language || "en-US";
  return useMemo(
    () =>
      buildCaptureVocabulary(language, {
        urgent: t(PRIORITY_KEYS.urgent),
        high: t(PRIORITY_KEYS.high),
        medium: t(PRIORITY_KEYS.medium),
        low: t(PRIORITY_KEYS.low),
      }),
    [language, t],
  );
}
