import { createFileRoute } from "@tanstack/react-router";
import { ServiceFloorPage } from "@/components/service/floor-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/floor/",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  return <ServiceFloorPage workspaceId={workspaceId} search={search} />;
}
