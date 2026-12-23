import { Link, Section, Text } from "@react-email/components";
import React from "react";
import { EmailShell, styles } from "./shell";

void React;

/**
 * A purchase order sent to a supplier, with the PDF attached. The sender
 * writes the message and the API passes the other words already translated,
 * so the mail reads in the language the sender chose. No amounts: those are
 * in the PDF, for people the buyer chose to send it to.
 */
export type SupplierOrderEmailProps = {
  /** "Purchase order PO-00012 from Northside Machining" */
  title: string;
  /** What the sender wrote; line breaks are kept. */
  message: string;
  /** The private page where the supplier confirms the order. */
  link?: { url: string; label: string; note: string } | null;
  footer: string;
};

const SupplierOrderEmail = ({
  title,
  message,
  link,
  footer,
}: SupplierOrderEmailProps) => (
  <EmailShell preview={title} title={title}>
    <Section>
      <Text style={{ ...styles.paragraph, whiteSpace: "pre-line" }}>
        {message}
      </Text>
      {link ? (
        <>
          <Link style={styles.button} href={link.url}>
            {link.label}
          </Link>
          <Text style={styles.muted}>{link.note}</Text>
        </>
      ) : null}
      <Section style={styles.divider} />
      <Text style={styles.footer}>{footer}</Text>
    </Section>
  </EmailShell>
);

SupplierOrderEmail.PreviewProps = {
  title: "Purchase order PO-00012 from Northside Machining",
  message:
    "Hello Dana,\n\nPlease find our order attached. Let us know when it will arrive.\n\nSam Ortiz",
  link: {
    url: "https://margaya.example/order-confirmation/abc",
    label: "See and confirm the order",
    note: "This link is only for you.",
  },
  footer: "Sent by Northside Machining with Margaya",
} satisfies SupplierOrderEmailProps;

export default SupplierOrderEmail;
