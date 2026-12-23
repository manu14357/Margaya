import { createFileRoute } from "@tanstack/react-router";
import { ServiceUnitPage } from "@/components/service/unit-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/service/units/$unitId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, unitId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <ServiceUnitPage
      workspaceId={workspaceId}
      unitId={unitId}
      search={search}
    />
  );
}
