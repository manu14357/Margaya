import { createFileRoute, Outlet, useRouter } from "@tanstack/react-router";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { ErrorDisplay } from "@/components/ui/error-display";
import { authClient } from "@/lib/auth-client";

// The account pages' navigation lives in the settings frame (settings.tsx).
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/account",
)({
  component: AccountSettings,
});

function AccountSettings() {
  const { sessionError } = Route.useRouteContext();
  const { user, refetchUser } = useAuth();
  const router = useRouter();
  // The server didn't answer who this is: an empty profile would look like
  // lost data. Signing out also clears the user, without a session error.
  if (sessionError && !user) {
    return (
      <ErrorDisplay
        error={new TypeError("Failed to fetch")}
        onRetry={() => {
          void refetchUser();
          // The rail and the settings menu follow the workspace.
          authClient.$store.notify("$listOrg");
          authClient.$store.notify("$activeOrgSignal");
          void router.invalidate();
        }}
      />
    );
  }
  return <Outlet />;
}
