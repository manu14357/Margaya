import { createFileRoute } from "@tanstack/react-router";
import { UnitPage } from "@/components/production/unit-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/production/floor/units/$lotId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, lotId } = Route.useParams();
  const search = Route.useSearch();
  return <UnitPage workspaceId={workspaceId} lotId={lotId} search={search} />;
}
