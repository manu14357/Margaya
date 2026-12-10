import { createFileRoute } from "@tanstack/react-router";
import { readItemListFilters } from "@/components/items/items-list-filters";
import ItemsPage, { isItemsTab } from "@/components/items/items-page";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/items/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    tab: isItemsTab(search.tab) ? search.tab : undefined,
    ...readItemListFilters(search),
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...filters } = Route.useSearch();
  return <ItemsPage workspaceId={workspaceId} tab={tab} filters={filters} />;
}
