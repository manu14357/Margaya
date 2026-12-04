import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { usePreferencesSync } from "@/hooks/use-preferences-sync";
import { routeSession } from "@/lib/route-session";
import {
  isSharedDeviceBrowser,
  isSharedDeviceSession,
  SHARED_DEVICE_PATH,
  setSharedDeviceMode,
  sharedDeviceLandingPath,
  sharedDevicePathAllowed,
} from "@/lib/shared-device";
import { needsTwoFactorSetup } from "@/lib/two-factor-required";

// protects all child routes, must be logged in
export const Route = createFileRoute("/_layout/_authenticated")({
  beforeLoad: async ({ location, context }) => {
    let session = null;
    let sessionError = false;
    try {
      // The session the auth store holds, else one request: this runs on
      // every navigation and hover preload.
      session = await routeSession();
    } catch (error) {
      sessionError = true;
      if (import.meta.env.DEV) console.warn("getSession failed", error);
      // getSession() rejected (e.g. network error) — session state is
      // unknown. Don't conflate with "no session" (unauthenticated): let
      // children decide whether to skip active-organization mutations.
    }
    if (!session && !sessionError) {
      // A shared device with no one unlocked shows its lock screen.
      if (isSharedDeviceBrowser()) throw redirect({ to: SHARED_DEVICE_PATH });
      throw redirect({
        to: "/auth/sign-in",
        search: {
          // location.href is pathname + search + hash without the origin.
          // location.search is a null-prototype parsed object, so string
          // concatenation on it throws "Cannot convert object to primitive value".
          redirect: location.href,
        },
      });
    }
    const onDevice = isSharedDeviceSession(session);
    if (!sessionError) setSharedDeviceMode(onDevice);
    // A shared device shows task work in its workspace only; anything else
    // (home, inbox, settings, pages, other workspaces) would only fail.
    const deviceWorkspaceId = session?.session.activeOrganizationId ?? "";
    if (
      onDevice &&
      deviceWorkspaceId &&
      !sharedDevicePathAllowed(location.pathname, deviceWorkspaceId)
    ) {
      throw redirect({
        href: sharedDeviceLandingPath({
          workspaceId: deviceWorkspaceId,
          projectId: null,
        }),
        replace: true,
      });
    }
    if (
      session &&
      // Unlocking already refused accounts that must set up two-factor.
      !onDevice &&
      !session.user.twoFactorEnabled &&
      (await needsTwoFactorSetup(context.queryClient))
    ) {
      throw redirect({
        to: "/two-factor-setup",
        search: { redirect: location.href },
      });
    }
    return { session, sessionError };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { session } = Route.useRouteContext();
  // A device's preferences stay on the device; the API refuses the sync.
  usePreferencesSync(Boolean(session) && !isSharedDeviceSession(session));
  return <Outlet />;
}
