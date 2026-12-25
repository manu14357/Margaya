// The draft preview on Settings → Numbering, before a change is saved. The
// server formats saved numbers (apps/api/src/numbering/format.ts) in the
// workspace time zone; this shows the same shape with today's local date.

export const NUMBER_TOKENS = [
  "{yyyy}",
  "{yy}",
  "{mm}",
  "{ww}",
  "{dd}",
  "{site}",
] as const;

export const MAX_TEMPLATE_LENGTH = 32;
export const MIN_PADDING = 1;
export const MAX_PADDING = 12;
export const MAX_COUNTER = 999_999_999_999;

const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN = /\{[^{}]*\}/g;

/** ISO week and its year (weeks start Monday; week 1 holds a Thursday). */
export function isoWeek(year: number, month: number, day: number) {
  const date = Date.UTC(year, month - 1, day);
  const mondayBased = (new Date(date).getUTCDay() + 6) % 7;
  const thursday = new Date(date + (3 - mondayBased) * DAY_MS);
  const weekYear = thursday.getUTCFullYear();
  const dayOfYear = Math.floor(
    (thursday.getTime() - Date.UTC(weekYear, 0, 1)) / DAY_MS,
  );
  return { week: Math.floor(dayOfYear / 7) + 1, year: weekYear };
}

/** Whether the template holds only known tokens and no stray braces. */
export function isValidTemplate(template: string): boolean {
  if (template.length > MAX_TEMPLATE_LENGTH) return false;
  const rest = template.replace(TOKEN, (token) =>
    (NUMBER_TOKENS as readonly string[]).includes(token) ? "" : token,
  );
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refuses them
  return !/[{}\u0000-\u001f\u007f]/.test(rest);
}

export function previewNumber(
  format: { prefix: string; suffix: string; padding: number },
  next: number,
  at: Date = new Date(),
  siteCode = "",
): string {
  const year = at.getFullYear();
  const month = at.getMonth() + 1;
  const day = at.getDate();
  const week = isoWeek(year, month, day);
  const whole = format.prefix + format.suffix;
  const followsWeek =
    whole.includes("{ww}") &&
    !whole.includes("{mm}") &&
    !whole.includes("{dd}");
  const tokenYear = followsWeek ? week.year : year;
  const two = (value: number) => String(value).padStart(2, "0");
  const fill = (template: string) =>
    template
      .replaceAll("{yyyy}", String(tokenYear))
      .replaceAll("{yy}", String(tokenYear).slice(-2))
      .replaceAll("{mm}", two(month))
      .replaceAll("{ww}", two(week.week))
      .replaceAll("{dd}", two(day))
      .replaceAll("{site}", siteCode);
  const padding = Math.min(Math.max(format.padding, MIN_PADDING), MAX_PADDING);
  return `${fill(format.prefix)}${String(next).padStart(padding, "0")}${fill(
    format.suffix,
  )}`;
}
