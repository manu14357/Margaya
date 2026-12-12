import { createFileRoute } from "@tanstack/react-router";
import { ServiceReturnPage } from "@/components/service/return-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/returns/$returnId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, returnId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <ServiceReturnPage
      workspaceId={workspaceId}
      returnId={returnId}
      search={search}
    />
  );
}
