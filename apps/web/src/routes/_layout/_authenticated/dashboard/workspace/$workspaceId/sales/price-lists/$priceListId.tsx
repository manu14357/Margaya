import { createFileRoute } from "@tanstack/react-router";
import { PriceListPage } from "@/components/sales/price-list-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/sales/price-lists/$priceListId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, priceListId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <PriceListPage
      workspaceId={workspaceId}
      priceListId={priceListId}
      search={search}
    />
  );
}
