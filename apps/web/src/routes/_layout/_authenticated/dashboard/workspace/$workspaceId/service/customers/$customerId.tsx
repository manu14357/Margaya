import { createFileRoute } from "@tanstack/react-router";
import { CustomerPage } from "@/components/customers/customer-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/customers/$customerId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, customerId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <CustomerPage
      workspaceId={workspaceId}
      customerId={customerId}
      app="service"
      search={search}
    />
  );
}
