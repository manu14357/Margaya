import { createFileRoute } from "@tanstack/react-router";
import { SupplierReturnPage } from "@/components/purchasing/return-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/purchasing/returns/$returnId",
)({
  // `view` is the open tab of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, returnId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <SupplierReturnPage
      workspaceId={workspaceId}
      returnId={returnId}
      search={search}
    />
  );
}
