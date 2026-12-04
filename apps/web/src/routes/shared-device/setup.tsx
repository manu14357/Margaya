import { createFileRoute } from "@tanstack/react-router";
import { MonitorSmartphone } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AuthLayout } from "@/components/auth/layout";
import PageTitle from "@/components/page-title";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { redeemSharedDeviceLink } from "@/fetchers/shared-device/shared-devices";
import {
  markSharedDeviceBrowser,
  SHARED_DEVICE_PATH,
} from "@/lib/shared-device";

export const Route = createFileRoute("/shared-device/setup")({
  component: SharedDeviceSetupPage,
});

/** The setup code from `#code=…`, taken out of the address bar at once. */
function takeSetupCode(): string {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const code = params.get("code") ?? "";
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
  }
  return code;
}

/**
 * Opened from an admin's setup link on the device itself: turns this browser
 * into that shared device. Whoever was signed in here is signed out.
 */
function SharedDeviceSetupPage() {
  const { t } = useTranslation();
  const [code] = useState(takeSetupCode);
  const [state, setState] = useState<"ready" | "working" | "failed">(
    code ? "ready" : "failed",
  );

  const setUp = async () => {
    setState("working");
    try {
      await redeemSharedDeviceLink(code);
      markSharedDeviceBrowser();
      // A reload: nothing from whoever was signed in stays in memory.
      window.location.replace(SHARED_DEVICE_PATH);
    } catch {
      setState("failed");
    }
  };

  return (
    <>
      <PageTitle title={t("settings:sharedDeviceSetup.title")} />
      <AuthLayout
        title={t("settings:sharedDeviceSetup.title")}
        subtitle={t("settings:sharedDeviceSetup.subtitle")}
      >
        <div className="space-y-4">
          {state === "failed" ? (
            <Alert variant="error">
              <AlertDescription>
                {t("settings:sharedDeviceSetup.invalid")}
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <div className="flex items-start gap-3 rounded-lg border bg-card p-4">
                <MonitorSmartphone
                  aria-hidden
                  className="mt-0.5 size-5 shrink-0 text-primary"
                />
                <p className="text-sm">
                  {t("settings:sharedDeviceSetup.explain")}
                </p>
              </div>
              <p className="text-muted-foreground text-xs">
                {t("settings:sharedDeviceSetup.signOutNote")}
              </p>
              <Button
                className="h-12 w-full text-base"
                loading={state === "working"}
                disabled={state === "working"}
                onClick={() => void setUp()}
              >
                {t("settings:sharedDeviceSetup.confirm")}
              </Button>
            </>
          )}
        </div>
      </AuthLayout>
    </>
  );
}
