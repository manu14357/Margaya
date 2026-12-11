import { createFileRoute } from "@tanstack/react-router";
import { LocationPage } from "@/components/inventory/location-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inventory/locations/$binId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, binId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <LocationPage workspaceId={workspaceId} binId={binId} search={search} />
  );
}
