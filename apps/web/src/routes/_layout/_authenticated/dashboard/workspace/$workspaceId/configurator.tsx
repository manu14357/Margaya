import { createFileRoute } from "@tanstack/react-router";
import ConfiguratorPage, {
  type ConfiguratorTab,
  isConfiguratorTab,
} from "@/components/configurator/configurator-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/configurator",
)({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: ConfiguratorTab } =>
    isConfiguratorTab(search.tab) ? { tab: search.tab } : {},
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab } = Route.useSearch();
  return <ConfiguratorPage workspaceId={workspaceId} tab={tab} />;
}
