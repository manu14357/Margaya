import { createFileRoute } from "@tanstack/react-router";
import { HandlingUnitPage } from "@/components/inventory/handling-unit-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inventory/units/$unitId",
)({
  // `view` is the open tab of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, unitId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <HandlingUnitPage
      workspaceId={workspaceId}
      unitId={unitId}
      search={search}
    />
  );
}
