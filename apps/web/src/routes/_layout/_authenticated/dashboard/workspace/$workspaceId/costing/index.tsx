import { createFileRoute } from "@tanstack/react-router";
import CostingPage, {
  COSTING_TABS,
  type CostingTab,
} from "@/components/costing/costing-page";

type CostingSearch = { tab?: CostingTab };

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/costing/",
)({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>): CostingSearch => ({
    tab: COSTING_TABS.includes(search.tab as CostingTab)
      ? (search.tab as CostingTab)
      : undefined,
  }),
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab } = Route.useSearch();
  return <CostingPage workspaceId={workspaceId} tab={tab} />;
}
