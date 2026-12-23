import { createFileRoute } from "@tanstack/react-router";
import { RunPage } from "@/components/production/run-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/production/floor/runs/$runId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, runId } = Route.useParams();
  const search = Route.useSearch();
  return <RunPage workspaceId={workspaceId} runId={runId} search={search} />;
}
