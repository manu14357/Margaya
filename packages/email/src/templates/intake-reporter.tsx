import { Link, Section, Text } from "@react-email/components";
import React from "react";
import { fill } from "./copy";
import { type IntakeReporterState, reporterCopy } from "./intake-reporter-copy";
import { type EmailLocale, resolveEmailLocale } from "./resolve-locale";
import { EmailShell, styles } from "./shell";

void React;

export type IntakeReporterEmailProps = {
  state: IntakeReporterState;
  /** When the report was sent. */
  submittedAt: Date;
  /** The team's public note, if any. */
  note?: string | null;
  statusUrl: string;
  locale?: string | null;
};

function formatDate(date: Date, locale: EmailLocale) {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

const IntakeReporterEmail = ({
  state,
  submittedAt,
  note,
  statusUrl,
  locale,
}: IntakeReporterEmailProps) => {
  const resolved = resolveEmailLocale(locale);
  const copy = reporterCopy(resolved);
  const title = copy.subjects[state];

  return (
    <EmailShell preview={copy.preview} title={title}>
      <Section>
        <Text style={styles.paragraph}>
          {fill(copy.bodies[state], {
            date: formatDate(submittedAt, resolved),
          })}
        </Text>
        {note ? (
          <>
            <Text style={styles.muted}>{copy.noteLabel}</Text>
            <Text style={styles.paragraph}>{note}</Text>
          </>
        ) : null}
        <Link style={styles.button} href={statusUrl}>
          {copy.cta}
        </Link>
        <Section style={styles.divider} />
        <Text style={styles.footer}>{copy.footer}</Text>
      </Section>
    </EmailShell>
  );
};

IntakeReporterEmail.PreviewProps = {
  state: "done",
  submittedAt: new Date("2026-12-01T09:00:00Z"),
  note: "The guard on press 4 was replaced.",
  statusUrl: "https://margaya.example/request-status/abc",
  locale: "en",
} as IntakeReporterEmailProps;

export default IntakeReporterEmail;
