import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ActiveSessionsSection } from "@/components/account/active-sessions-section";
import { ChangePasswordSection } from "@/components/account/change-password-section";
import { ConnectedAppsSection } from "@/components/account/connected-apps-section";
import {
  EmailVerificationPrompt,
  useNeedsEmailVerification,
} from "@/components/account/email-verification-prompt";
import { PasskeysSection } from "@/components/account/passkeys-section";
import { TwoFactorSection } from "@/components/account/two-factor-section";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { SharedDevicePinSection } from "@/components/shared-device/shared-device-pin-section";
import { Badge } from "@/components/ui/badge";
import useAccountSecurity from "@/hooks/queries/user/use-account-security";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/account/security",
)({
  component: SecurityPage,
});

function SecurityPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const needsVerification = useNeedsEmailVerification();
  const { data, isLoading, isError } = useAccountSecurity();
  const isGuest = Boolean(
    (user as { isAnonymous?: boolean | null } | null)?.isAnonymous,
  );

  return (
    <SettingsPage
      title={t("settings:securityPage.title")}
      width="wide"
      documentTitle={t("settings:securityPage.pageTitle")}
      description={t("settings:securityPage.subtitle")}
    >
      {user?.emailVerified || needsVerification ? (
        <SettingsSection
          title={t("settings:securityPage.emailTitle")}
          description={t("settings:securityPage.emailSubtitle")}
        >
          {needsVerification ? (
            <EmailVerificationPrompt variant="settings" />
          ) : (
            <SettingsGroup>
              <SettingsRow
                label={user?.email ?? ""}
                badge={
                  <Badge variant="success" size="sm">
                    {t("auth:emailVerification.verifiedBadge")}
                  </Badge>
                }
              />
            </SettingsGroup>
          )}
        </SettingsSection>
      ) : null}

      {data?.hasPassword ? <ChangePasswordSection /> : null}

      {/* Two-factor guards password sign-in, so it needs a password. */}
      {data?.hasPassword ? (
        <TwoFactorSection enabled={data.twoFactorEnabled} />
      ) : null}

      {/* Sign in without a password; guests have no account to add one to. */}
      {user && !isGuest ? <PasskeysSection /> : null}

      <SharedDevicePinSection />

      <ActiveSessionsSection
        sessions={data?.sessions}
        isLoading={isLoading}
        isError={isError}
      />

      <ConnectedAppsSection
        connections={data?.connections}
        isLoading={isLoading}
        isError={isError}
      />
    </SettingsPage>
  );
}
