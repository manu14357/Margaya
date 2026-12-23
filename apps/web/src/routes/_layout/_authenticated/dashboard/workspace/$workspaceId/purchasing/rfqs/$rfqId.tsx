import { createFileRoute } from "@tanstack/react-router";
import { RfqPage } from "@/components/purchasing/rfq-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/purchasing/rfqs/$rfqId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, rfqId } = Route.useParams();
  const search = Route.useSearch();
  return <RfqPage workspaceId={workspaceId} rfqId={rfqId} search={search} />;
}
