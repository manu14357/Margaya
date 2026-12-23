import { createFileRoute } from "@tanstack/react-router";
import { LotPage } from "@/components/lots/lot-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/lots/lot/$lotId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, lotId } = Route.useParams();
  const search = Route.useSearch();
  return <LotPage workspaceId={workspaceId} lotId={lotId} search={search} />;
}
