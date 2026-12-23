import { createFileRoute } from "@tanstack/react-router";
import ProductionPage from "@/components/production/production-page";
import { isProductionTab } from "@/components/production/production-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/production/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isProductionTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <ProductionPage workspaceId={workspaceId} tab={tab} search={search} />;
}
