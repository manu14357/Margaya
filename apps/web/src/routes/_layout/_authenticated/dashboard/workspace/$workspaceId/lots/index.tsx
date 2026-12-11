import { createFileRoute } from "@tanstack/react-router";
import LotsPage from "@/components/lots/lots-page";
import { isLotsTab } from "@/components/lots/lots-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/lots/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isLotsTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <LotsPage workspaceId={workspaceId} tab={tab} search={search} />;
}
