import { type AppLocale, isSupportedLocale } from "@i18n/resources";

/**
 * A language tag as the AI routes that answer in a UI language take it.
 * Shared AI widgets hand over any tag; an unknown one is left out, so the
 * server answers in the caller's own language.
 */
export const toUiLocale = (tag: string | undefined): AppLocale | undefined =>
  tag && isSupportedLocale(tag) ? tag : undefined;
