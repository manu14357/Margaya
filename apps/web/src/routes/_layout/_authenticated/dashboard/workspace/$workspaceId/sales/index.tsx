import { createFileRoute } from "@tanstack/react-router";
import SalesPage from "@/components/sales/sales-page";
import { isSalesTab } from "@/components/sales/sales-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/sales/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isSalesTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <SalesPage workspaceId={workspaceId} tab={tab} search={search} />;
}
