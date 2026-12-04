import { emailCopy } from "./copy";
import { type EmailLocale, resolveEmailLocale } from "./resolve-locale";

export type IntakeReporterState =
  | "accepted"
  | "done"
  | "closed"
  | "declined"
  | "duplicate";

/** The reporter copy, in English until a locale has it translated. */
export function reporterCopy(locale: EmailLocale) {
  return (
    (emailCopy(locale) as Partial<ReturnType<typeof emailCopy>>)
      .intakeReporter ?? emailCopy("en").intakeReporter
  );
}

export function intakeReporterSubject(
  locale: string | null | undefined,
  state: IntakeReporterState,
): string {
  return reporterCopy(resolveEmailLocale(locale)).subjects[state];
}
