import { createFileRoute } from "@tanstack/react-router";
import { ScanPage } from "@/components/inventory/scan-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inventory/scan",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  return <ScanPage workspaceId={workspaceId} search={search} />;
}
