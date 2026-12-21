import { Link, Section, Text } from "@react-email/components";
import React from "react";
import { emailCopy, fill } from "./copy";
import { type EmailLocale, resolveEmailLocale } from "./resolve-locale";
import { EmailShell, styles } from "./shell";

void React;

export type SupplierPortalInviteEmailProps = {
  /** The buyer's company, as it signs its documents. */
  company: string;
  contactName?: string | null;
  /** The address the contact signs in with. */
  email: string;
  url: string;
  expiresAt: Date;
  locale?: string | null;
};

/** The copy, in English until a locale has it translated. */
function inviteCopy(locale: EmailLocale) {
  return (
    (emailCopy(locale) as Partial<ReturnType<typeof emailCopy>>)
      .supplierPortalInvite ?? emailCopy("en").supplierPortalInvite
  );
}

export function supplierPortalInviteSubject(
  locale: string | null | undefined,
  values: Pick<SupplierPortalInviteEmailProps, "company">,
): string {
  return fill(inviteCopy(resolveEmailLocale(locale)).subject, values);
}

function formatDate(date: Date, locale: EmailLocale) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(date);
}

const SupplierPortalInviteEmail = ({
  company,
  contactName,
  email,
  url,
  expiresAt,
  locale,
}: SupplierPortalInviteEmailProps) => {
  const resolved = resolveEmailLocale(locale);
  const copy = inviteCopy(resolved);
  return (
    <EmailShell
      preview={fill(copy.preview, { company })}
      title={fill(copy.title, { company })}
    >
      <Section>
        {contactName ? (
          <Text style={styles.paragraph}>
            {fill(copy.greeting, { name: contactName })}
          </Text>
        ) : null}
        <Text style={styles.paragraph}>{fill(copy.body, { company })}</Text>
        <Text style={styles.paragraph}>{fill(copy.signInAs, { email })}</Text>
        <Link style={styles.button} href={url}>
          {copy.cta}
        </Link>
        <Section style={styles.divider} />
        <Text style={styles.footer}>
          {fill(copy.expires, { date: formatDate(expiresAt, resolved) })}
        </Text>
        <Text style={styles.footer}>{fill(copy.footer, { company })}</Text>
      </Section>
    </EmailShell>
  );
};

SupplierPortalInviteEmail.PreviewProps = {
  company: "Northside Machining",
  contactName: "Dana Reyes",
  email: "dana@supplier.example",
  url: "https://margaya.example/supplier-portal/accept#abc",
  expiresAt: new Date("2027-01-09T09:00:00Z"),
  locale: "en",
} as SupplierPortalInviteEmailProps;

export default SupplierPortalInviteEmail;
