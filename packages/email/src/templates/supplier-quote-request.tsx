import { Link, Section, Text } from "@react-email/components";
import React from "react";
import { emailCopy, fill } from "./copy";
import { type EmailLocale, resolveEmailLocale } from "./resolve-locale";
import { EmailShell, styles } from "./shell";

void React;

export type SupplierQuoteRequestEmailProps = {
  /** The buyer's company, as it signs its documents. */
  company: string;
  number: string;
  title: string;
  contactName?: string | null;
  /** YYYY-MM-DD */
  dueDate?: string | null;
  /** The buyer's note to the supplier, never the internal one. */
  note?: string | null;
  url: string;
  expiresAt: Date;
  locale?: string | null;
};

/** The copy, in English until a locale has it translated. */
function quoteRequestCopy(locale: EmailLocale) {
  return (
    (emailCopy(locale) as Partial<ReturnType<typeof emailCopy>>)
      .supplierQuoteRequest ?? emailCopy("en").supplierQuoteRequest
  );
}

export function supplierQuoteRequestSubject(
  locale: string | null | undefined,
  values: Pick<SupplierQuoteRequestEmailProps, "company" | "number">,
): string {
  return fill(quoteRequestCopy(resolveEmailLocale(locale)).subject, values);
}

function formatDate(date: Date, locale: EmailLocale) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(date);
}

const SupplierQuoteRequestEmail = ({
  company,
  number,
  title,
  contactName,
  dueDate,
  note,
  url,
  expiresAt,
  locale,
}: SupplierQuoteRequestEmailProps) => {
  const resolved = resolveEmailLocale(locale);
  const copy = quoteRequestCopy(resolved);
  return (
    <EmailShell preview={fill(copy.preview, { company })} title={title}>
      <Section>
        {contactName ? (
          <Text style={styles.paragraph}>
            {fill(copy.greeting, { name: contactName })}
          </Text>
        ) : null}
        <Text style={styles.paragraph}>
          {fill(copy.body, { company, title, number })}
        </Text>
        {dueDate ? (
          <Text style={styles.paragraph}>
            {fill(copy.due, {
              date: formatDate(new Date(`${dueDate}T00:00:00Z`), resolved),
            })}
          </Text>
        ) : null}
        {note ? (
          <>
            <Text style={styles.muted}>{copy.notesLabel}</Text>
            <Text style={{ ...styles.paragraph, whiteSpace: "pre-line" }}>
              {note}
            </Text>
          </>
        ) : null}
        <Link style={styles.button} href={url}>
          {copy.cta}
        </Link>
        <Text style={styles.muted}>{copy.howTo}</Text>
        <Section style={styles.divider} />
        <Text style={styles.footer}>
          {fill(copy.expires, { date: formatDate(expiresAt, resolved) })}
        </Text>
        <Text style={styles.footer}>{fill(copy.footer, { company })}</Text>
      </Section>
    </EmailShell>
  );
};

SupplierQuoteRequestEmail.PreviewProps = {
  company: "Northside Machining",
  number: "RFQ-00012",
  title: "Turned shafts, spring order",
  contactName: "Dana Reyes",
  dueDate: "2026-12-20",
  note: "Please quote 4140 steel.",
  url: "https://margaya.example/supplier-quote/abc",
  expiresAt: new Date("2027-01-09T09:00:00Z"),
  locale: "en",
} as SupplierQuoteRequestEmailProps;

export default SupplierQuoteRequestEmail;
