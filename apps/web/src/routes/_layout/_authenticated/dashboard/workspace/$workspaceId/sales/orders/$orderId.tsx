import { createFileRoute } from "@tanstack/react-router";
import { SalesOrderPage } from "@/components/sales/order-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/sales/orders/$orderId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, orderId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <SalesOrderPage
      workspaceId={workspaceId}
      orderId={orderId}
      search={search}
    />
  );
}
