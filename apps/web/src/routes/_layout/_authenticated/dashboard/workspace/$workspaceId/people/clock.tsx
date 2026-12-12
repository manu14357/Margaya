import { createFileRoute } from "@tanstack/react-router";
import { ClockPage } from "@/components/people/clock-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/people/clock",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  return <ClockPage workspaceId={workspaceId} search={search} />;
}
