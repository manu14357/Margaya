import { createFileRoute } from "@tanstack/react-router";
import { SupplierPage } from "@/components/purchasing/supplier-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/purchasing/suppliers/$supplierId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, supplierId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <SupplierPage
      workspaceId={workspaceId}
      supplierId={supplierId}
      search={search}
    />
  );
}
