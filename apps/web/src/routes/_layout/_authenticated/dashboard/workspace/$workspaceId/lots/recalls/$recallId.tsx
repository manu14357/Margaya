import { createFileRoute } from "@tanstack/react-router";
import { RecallPage } from "@/components/lots/recall-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/lots/recalls/$recallId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, recallId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <RecallPage workspaceId={workspaceId} recallId={recallId} search={search} />
  );
}
