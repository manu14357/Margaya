import { Section, Text } from "@react-email/components";
import React from "react";
import { emailCopy } from "./copy";
import { EmailShell, styles } from "./shell";

void React;

export type PasskeyAddedEmailProps = {
  locale?: string | null;
};

const PasskeyAddedEmail = ({ locale }: PasskeyAddedEmailProps) => {
  const copy = emailCopy(locale).passkeyAdded;

  return (
    <EmailShell preview={copy.preview} title={copy.title}>
      <Section>
        <Text style={styles.paragraph}>{copy.body}</Text>
        <Text style={styles.muted}>{copy.warning}</Text>
        <Section style={styles.divider} />
        <Text style={styles.footer}>{copy.footer}</Text>
      </Section>
    </EmailShell>
  );
};

PasskeyAddedEmail.PreviewProps = {
  locale: "en-US",
} as PasskeyAddedEmailProps;

export default PasskeyAddedEmail;
