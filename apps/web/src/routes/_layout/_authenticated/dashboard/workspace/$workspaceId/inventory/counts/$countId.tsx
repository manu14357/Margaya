import { createFileRoute } from "@tanstack/react-router";
import { CountPage } from "@/components/inventory/count-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inventory/counts/$countId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, countId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <CountPage workspaceId={workspaceId} countId={countId} search={search} />
  );
}
