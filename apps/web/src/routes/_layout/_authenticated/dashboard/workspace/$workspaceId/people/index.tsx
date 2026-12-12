import { createFileRoute } from "@tanstack/react-router";
import PeoplePage from "@/components/people/people-page";
import { isPeopleTab } from "@/components/people/people-sections";
import { readModuleSearch } from "@/lib/module-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/people/",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...readModuleSearch(search),
    tab: isPeopleTab(search.tab) ? search.tab : undefined,
  }),
  component: RouteComponent,
});

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const { tab, ...search } = Route.useSearch();
  return <PeoplePage workspaceId={workspaceId} tab={tab} search={search} />;
}
