import { createFileRoute } from "@tanstack/react-router";
import { FloorPage } from "@/components/production/floor-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/production/floor/",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  return <FloorPage workspaceId={workspaceId} search={search} />;
}
