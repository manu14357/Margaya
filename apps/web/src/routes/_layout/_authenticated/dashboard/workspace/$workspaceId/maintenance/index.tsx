import { createFileRoute } from "@tanstack/react-router";
import MaintenancePage, {
  isMaintenanceTab,
  type MaintenanceTab,
} from "@/components/maintenance/maintenance-page";

type MaintenanceSearch = { tab?: MaintenanceTab };

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/maintenance/",
)({
  validateSearch: (search: Record<string, unknown>): MaintenanceSearch =>
    isMaintenanceTab(search.tab) ? { tab: search.tab } : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab } = Route.useSearch();
  return <MaintenancePage workspaceId={workspaceId} tab={tab ?? "orders"} />;
}
