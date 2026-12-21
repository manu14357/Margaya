import { createFileRoute } from "@tanstack/react-router";
import PlanningPage from "@/components/material-planning/planning-page";
import { isPlanningTab } from "@/components/material-planning/planning-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/planning/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isPlanningTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <PlanningPage workspaceId={workspaceId} tab={tab} search={search} />;
}
