import { createFileRoute } from "@tanstack/react-router";
import SchedulingPage from "@/components/scheduling/scheduling-page";
import { isSchedulingTab } from "@/components/scheduling/scheduling-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/scheduling/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isSchedulingTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <SchedulingPage workspaceId={workspaceId} tab={tab} search={search} />;
}
