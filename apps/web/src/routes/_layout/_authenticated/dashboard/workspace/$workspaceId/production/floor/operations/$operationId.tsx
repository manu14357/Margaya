import { createFileRoute } from "@tanstack/react-router";
import {
  OperationPage,
  type OperationSearch,
} from "@/components/production/operation-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/production/floor/operations/$operationId",
)({
  // `view` is the open section of the page, `unit` the piece in hand.
  validateSearch: (search): OperationSearch => ({
    ...readModuleSearch(search),
    ...(typeof search.unit === "string" && { unit: search.unit.slice(0, 200) }),
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, operationId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <OperationPage
      workspaceId={workspaceId}
      operationId={operationId}
      search={search}
    />
  );
}
