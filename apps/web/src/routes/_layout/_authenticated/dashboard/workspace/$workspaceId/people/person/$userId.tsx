import { createFileRoute } from "@tanstack/react-router";
import { PersonPage } from "@/components/people/person-page";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/people/person/$userId",
)({
  // `view` is the open section of the page.
  validateSearch: readModuleSearch,
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId, userId } = Route.useParams();
  const search = Route.useSearch();
  return (
    <PersonPage workspaceId={workspaceId} userId={userId} search={search} />
  );
}
