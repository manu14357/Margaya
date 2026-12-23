import { createFileRoute } from "@tanstack/react-router";
import { ServiceContractPage } from "@/components/service/contract-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/contracts/$contractId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, contractId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <ServiceContractPage
      workspaceId={workspaceId}
      contractId={contractId}
      search={search}
    />
  );
}
