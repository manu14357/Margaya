import { createFileRoute } from "@tanstack/react-router";
import InventoryPage from "@/components/inventory/inventory-page";
import { isInventoryTab } from "@/components/inventory/inventory-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inventory/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isInventoryTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <InventoryPage workspaceId={workspaceId} tab={tab} search={search} />;
}
