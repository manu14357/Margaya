import { createFileRoute } from "@tanstack/react-router";
import type { PortalTab } from "@/components/supplier-portal/portal-frame";
import {
  PORTAL_TABS,
  PortalHomePage,
} from "@/components/supplier-portal/portal-home";

// The supplier portal: its own sign-in, apart from workspace accounts, and
// outside the signed-in layout.
export const Route = createFileRoute("/supplier-portal/")({
  validateSearch: (search: Record<string, unknown>): { tab?: PortalTab } =>
    PORTAL_TABS.includes(search.tab as PortalTab)
      ? { tab: search.tab as PortalTab }
      : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { tab } = Route.useSearch();
  return <PortalHomePage tab={tab ?? "orders"} />;
}
